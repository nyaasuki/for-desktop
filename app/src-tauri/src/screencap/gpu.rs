//! 用 D3D11 缩放后再读回。缩略图读回 BGRA；屏幕共享在显卡上直接转成 NV12（亮度一张 + 半尺寸色度一张），
//! 两套读回纹理轮换，读的是上一帧，不用每帧干等显卡。

use std::{cell::OnceCell, slice};
use windows::{
    core::{s, Error, Interface, Result, PCSTR},
    Graphics::DirectX::Direct3D11::IDirect3DDevice,
    Win32::{
        Foundation::{E_FAIL, HMODULE},
        Graphics::{
            Direct3D::{
                Fxc::D3DCompile, ID3DBlob, D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP,
                D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST,
            },
            Direct3D11::*,
            Dxgi::{
                Common::{
                    DXGI_FORMAT, DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_FORMAT_R8G8_UNORM, DXGI_FORMAT_R8_UNORM,
                    DXGI_SAMPLE_DESC,
                },
                IDXGIDevice,
            },
        },
        System::WinRT::{
            Direct3D11::CreateDirect3D11DeviceFromDXGIDevice, RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED,
        },
    },
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Size {
    pub(super) width: u32,
    pub(super) height: u32,
}

impl Size {
    pub(super) fn fit(self, max_w: u32, max_h: u32, even: bool) -> Self {
        let (w, h) = (u64::from(self.width), u64::from(self.height));
        let (limit_w, limit_h) = (u64::from(max_w).min(w), u64::from(max_h).min(h));
        let (w, h) = if limit_w * h <= limit_h * w {
            (limit_w, h * limit_w / w)
        } else {
            (w * limit_h / h, limit_h)
        };
        let fit = |n: u64| {
            let n = n as u32;
            if even {
                (n & !1).max(2)
            } else {
                n.max(1)
            }
        };
        Self {
            width: fit(w),
            height: fit(h),
        }
    }

    /// 再等比缩到像素总量不超过 max（0 = 不限）；先 fit 再调这个
    pub(super) fn cap_pixels(self, max: u64, even: bool) -> Self {
        let (w, h) = (u64::from(self.width), u64::from(self.height));
        if max == 0 || w * h <= max {
            return self;
        }
        let scale = (max as f64 / (w * h) as f64).sqrt();
        let step = if even { 2 } else { 1 };
        let round = |n: u64| {
            let n = (n as f64 * scale).floor() as u64;
            if even {
                (n & !1).max(2)
            } else {
                n.max(1)
            }
        };
        let (mut w, mut h) = (round(w), round(h));
        // 浮点误差兜底：还超就把长的那边再减一点
        while w * h > max && w > step && h > step {
            if w >= h {
                w -= step;
            } else {
                h -= step;
            }
        }
        Self {
            width: w as u32,
            height: h as u32,
        }
    }

    pub(super) fn stride(self) -> usize {
        self.width as usize * 4
    }

    #[cfg(test)]
    pub(super) fn bytes(self) -> usize {
        self.stride() * self.height as usize
    }

    /// NV12 一帧的字节数：亮度 width×height，后面紧跟交错的色度（宽高各一半，每像素 2 字节）。宽高须为偶数
    pub(super) fn nv12_bytes(self) -> usize {
        self.width as usize * self.height as usize * 3 / 2
    }

    fn half(self) -> Self {
        Self {
            width: (self.width / 2).max(1),
            height: (self.height / 2).max(1),
        }
    }
}

struct Apartment;

impl Apartment {
    fn enter() -> Result<Self> {
        // SAFETY: 初始化当前工作线程的 WinRT MTA，由同一线程上的 Drop 配对。
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Ok(Self)
    }
}

impl Drop for Apartment {
    fn drop(&mut self) {
        // SAFETY: 只在成功初始化的线程上调用；其他 WinRT 对象已经释放。
        unsafe { RoUninitialize() };
    }
}

pub(super) struct Graphics {
    pub(super) winrt: IDirect3DDevice,
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    // 第一次实际用到时才编译着色器，之后同一个设备可以重复用。
    pipeline: OnceCell<Pipeline>,
    _apartment: Apartment,
}

impl Graphics {
    pub(super) fn new() -> Result<Self> {
        let apartment = Apartment::enter()?;
        let mut device = None;
        let mut context = None;
        // SAFETY: 传入 D3D11 支持的驱动类型，输出槽均可写；不指定适配器和特性级别。
        unsafe {
            for driver in [D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP] {
                let result = D3D11CreateDevice(
                    None,
                    driver,
                    HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    None,
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut context),
                );
                if driver == D3D_DRIVER_TYPE_WARP {
                    result?;
                } else if result.is_ok() {
                    break;
                }
            }
        }
        let device = output(device)?;
        let context = output(context)?;
        let multithread: ID3D11Multithread = context.cast()?;
        // SAFETY: 启用同一设备的上下文保护，让 WGC 的内部线程可与本线程共用设备。
        let _ = unsafe { multithread.SetMultithreadProtected(true) };
        let dxgi: IDXGIDevice = device.cast()?;
        // SAFETY: dxgi 是仍然有效的 D3D11 设备接口，当前线程已初始化 WinRT。
        let winrt = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi)? }.cast()?;
        Ok(Self {
            device,
            context,
            winrt,
            pipeline: OnceCell::new(),
            _apartment: apartment,
        })
    }

    fn texture(&self, size: Size, usage: D3D11_USAGE, bind: u32, cpu: u32) -> Result<ID3D11Texture2D> {
        self.texture_of(size, DXGI_FORMAT_B8G8R8A8_UNORM, usage, bind, cpu)
    }

    fn texture_of(&self, size: Size, format: DXGI_FORMAT, usage: D3D11_USAGE, bind: u32, cpu: u32) -> Result<ID3D11Texture2D> {
        let desc = D3D11_TEXTURE2D_DESC {
            Width: size.width,
            Height: size.height,
            MipLevels: 1,
            ArraySize: 1,
            Format: format,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            Usage: usage,
            BindFlags: bind,
            CPUAccessFlags: cpu,
            ..Default::default()
        };
        let mut texture = None;
        // SAFETY: 描述符和输出槽有效，无需初始化像素，纹理由同一个设备创建。
        unsafe { self.device.CreateTexture2D(&desc, None, Some(&mut texture))? };
        output(texture)
    }

    /// 能当渲染目标的纹理和它的 RTV
    fn target(&self, size: Size, format: DXGI_FORMAT) -> Result<Target> {
        let texture = self.texture_of(size, format, D3D11_USAGE_DEFAULT, D3D11_BIND_RENDER_TARGET.0 as u32, 0)?;
        let mut rtv = None;
        // SAFETY: 纹理来自 self.device，创建时设置了渲染目标绑定标志。
        unsafe { self.device.CreateRenderTargetView(&texture, None, Some(&mut rtv))? };
        Ok(Target {
            texture,
            view: output(rtv)?,
            size,
        })
    }

    fn pipeline(&self) -> Result<&Pipeline> {
        if let Some(pipeline) = self.pipeline.get() {
            return Ok(pipeline);
        }
        let vertex = compile(s!("vertex"), s!("vs_4_0"))?;
        let shaders = [compile(s!("bgra"), s!("ps_4_0"))?, compile(s!("luma"), s!("ps_4_0"))?, compile(s!("chroma"), s!("ps_4_0"))?];
        let mut vs = None;
        let mut ps = [None, None, None];
        let mut sampler = None;
        let desc = D3D11_SAMPLER_DESC {
            Filter: D3D11_FILTER_MIN_MAG_LINEAR_MIP_POINT,
            AddressU: D3D11_TEXTURE_ADDRESS_CLAMP,
            AddressV: D3D11_TEXTURE_ADDRESS_CLAMP,
            AddressW: D3D11_TEXTURE_ADDRESS_CLAMP,
            ComparisonFunc: D3D11_COMPARISON_NEVER,
            MaxAnisotropy: 1,
            MaxLOD: f32::MAX,
            ..Default::default()
        };
        // SAFETY: 字节码由 D3DCompile 生成、blob 在调用后才释放。所有资源在同一个设备上创建。
        unsafe {
            self.device
                .CreateVertexShader(blob_bytes(&vertex), None, Some(&mut vs))?;
            for (blob, slot) in shaders.iter().zip(ps.iter_mut()) {
                self.device.CreatePixelShader(blob_bytes(blob), None, Some(slot))?;
            }
            self.device.CreateSamplerState(&desc, Some(&mut sampler))?;
        }
        let [bgra, luma, chroma] = ps;
        let _ = self.pipeline.set(Pipeline {
            vertex: output(vs)?,
            bgra: output(bgra)?,
            luma: output(luma)?,
            chroma: output(chroma)?,
            sampler: output(sampler)?,
        });
        self.pipeline.get().ok_or_else(|| Error::from_hresult(E_FAIL))
    }

    /// 用 shader 把 view 整幅画到 target 上（缩放 / 转色都在着色器里）
    fn draw(&self, shader: &ID3D11PixelShader, view: &ID3D11ShaderResourceView, target: &Target) -> Result<()> {
        let pipeline = self.pipeline()?;
        let context = &self.context;
        // SAFETY: 只在本设备所属的抓取线程上用 immediate context；着色器、采样器、SRV、RTV 都来自同一设备，
        // 画完立即解绑，不留对 view 的引用。
        unsafe {
            context.VSSetShader(&pipeline.vertex, None);
            context.PSSetShader(shader, None);
            context.PSSetSamplers(0, Some(&[Some(pipeline.sampler.clone())]));
            context.IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
            context.PSSetShaderResources(0, Some(&[Some(view.clone())]));
            context.OMSetRenderTargets(Some(&[Some(target.view.clone())]), None);
            context.RSSetViewports(Some(&[D3D11_VIEWPORT {
                Width: target.size.width as f32,
                Height: target.size.height as f32,
                MaxDepth: 1.0,
                ..Default::default()
            }]));
            context.Draw(3, 0);
            context.PSSetShaderResources(0, Some(&[None]));
            context.OMSetRenderTargets(None, None);
        }
        Ok(())
    }
}

struct Pipeline {
    vertex: ID3D11VertexShader,
    bgra: ID3D11PixelShader,
    luma: ID3D11PixelShader,
    chroma: ID3D11PixelShader,
    sampler: ID3D11SamplerState,
}

struct Target {
    texture: ID3D11Texture2D,
    view: ID3D11RenderTargetView,
    size: Size,
}

fn output<T>(slot: Option<T>) -> Result<T> {
    slot.ok_or_else(|| Error::from_hresult(E_FAIL))
}

/*
  缩放：目标像素中心的四周各取一次双线性样本，偏移 = (每个目标像素覆盖的源像素数 − 1) / 2 个源像素。
  不缩放时偏移为 0（逐像素原样，不糊）；刚好缩小一半时四个采样点落在 2×2 源像素中心；缩小四倍时每个样本取 2×2 的平均，合起来是 4×4。
  转 NV12 用 BT.601 有限范围（和浏览器把 BGRA 转 I420 时用的 libyuv ARGBToI420 系数一致，观众看到的颜色不变）。
  色度是半尺寸的目标，同一套偏移公式自动取 2×2 个输出像素范围内的平均。
*/
const SHADER: &[u8] = br#"
Texture2D<float4> source : register(t0);
SamplerState linearClamp : register(s0);
struct Varying {
    float4 position : SV_POSITION;
    float2 uv : TEXCOORD0;
};
Varying vertex(uint index : SV_VertexID) {
    Varying outVertex;
    outVertex.uv = float2((index << 1) & 2, index & 2);
    outVertex.position = float4(outVertex.uv * float2(2, -2) + float2(-1, 1), 0, 1);
    return outVertex;
}
float4 box(Varying p) {
    float width, height;
    source.GetDimensions(width, height);
    float2 texel = float2(1.0 / width, 1.0 / height);
    float2 span = float2(ddx(p.uv.x), ddy(p.uv.y));
    float2 offset = max(span - texel, 0) * 0.5;
    return (source.Sample(linearClamp, p.uv + offset) +
            source.Sample(linearClamp, p.uv - offset) +
            source.Sample(linearClamp, p.uv + offset * float2(1, -1)) +
            source.Sample(linearClamp, p.uv + offset * float2(-1, 1))) * 0.25;
}
float4 bgra(Varying p) : SV_TARGET {
    return box(p);
}
float luma(Varying p) : SV_TARGET {
    return dot(box(p).rgb, float3(0.2568, 0.5041, 0.0979)) + 16.0 / 255.0;
}
float2 chroma(Varying p) : SV_TARGET {
    float3 c = box(p).rgb;
    return float2(dot(c, float3(-0.1482, -0.2910, 0.4392)), dot(c, float3(0.4392, -0.3678, -0.0714))) + 128.0 / 255.0;
}
"#;

fn blob_bytes(blob: &ID3DBlob) -> &[u8] {
    // SAFETY: blob 持有 D3DCompile 分配的字节，切片不超过 blob 的生命周期。
    unsafe { slice::from_raw_parts(blob.GetBufferPointer().cast(), blob.GetBufferSize()) }
}

fn compile(entry: PCSTR, model: PCSTR) -> Result<ID3DBlob> {
    let (mut code, mut diagnostic) = (None, None);
    // SAFETY: SHADER 提供指定长度的源码，入口和模型为 NUL 结尾的常量，输出槽在栈上。
    let result = unsafe {
        D3DCompile(
            SHADER.as_ptr().cast(),
            SHADER.len(),
            PCSTR::null(),
            None,
            None,
            entry,
            model,
            0,
            0,
            &mut code,
            Some(&mut diagnostic),
        )
    };
    if let Err(error) = result {
        return Err(diagnostic.map_or(error.clone(), |message| {
            Error::new(
                error.code(),
                String::from_utf8_lossy(blob_bytes(&message)).trim_end_matches('\0'),
            )
        }));
    }
    output(code)
}

/// 帧池纹理 → 可采样的 SRV。能直接采样就直接用（省一次整幅拷贝），不能就拷进自己的纹理（按需建、缓存在 copy 里）。
/// 调用方要在帧归还系统之前把用到这个 SRV 的绘制提交（Flush）出去，见 Nv12::stage。
fn source_view(
    graphics: &Graphics,
    source: &ID3D11Texture2D,
    input: Size,
    copy: &mut Option<(ID3D11Texture2D, ID3D11ShaderResourceView)>,
) -> Result<ID3D11ShaderResourceView> {
    let mut desc = D3D11_TEXTURE2D_DESC::default();
    // SAFETY: source 是有效的纹理接口，desc 在栈上。
    unsafe { source.GetDesc(&mut desc) };
    if desc.Width < input.width || desc.Height < input.height {
        return Err(Error::new(E_FAIL, "捕获纹理小于画面"));
    }
    // 系统帧池的纹理一般能直接当着色器输入：直接采样，省掉一次原尺寸的整幅拷贝（4K 窗口每帧 33 MB）。
    // 纹理比画面大（画面尺寸刚变）或者建不了 SRV 时，退回先拷进自己的纹理再采样。
    if let Some(view) = direct_view(graphics, source, &desc, input) {
        return Ok(view);
    }
    let (texture, view) = match copy {
        Some(pair) => pair.clone(),
        None => {
            let texture = graphics.texture(input, D3D11_USAGE_DEFAULT, D3D11_BIND_SHADER_RESOURCE.0 as u32, 0)?;
            let mut srv = None;
            // SAFETY: 纹理来自 graphics.device，带着色器资源绑定标志。
            unsafe { graphics.device.CreateShaderResourceView(&texture, None, Some(&mut srv))? };
            copy.insert((texture, output(srv)?)).clone()
        }
    };
    let region = D3D11_BOX {
        right: input.width,
        bottom: input.height,
        back: 1,
        ..Default::default()
    };
    // SAFETY: 同一设备、同一 BGRA 格式，区域不超过 source（上面核对过）和 texture（按 input 建）。
    unsafe { graphics.context.CopySubresourceRegion(&texture, 0, 0, 0, 0, source, 0, Some(&region)) };
    Ok(view)
}

/// 缩略图用：缩放（需要时）后同步读回 BGRA
pub(super) struct Readback {
    input: Size,
    size: Size,
    staging: ID3D11Texture2D,
    resize: Option<Target>,
    copy: Option<(ID3D11Texture2D, ID3D11ShaderResourceView)>,
}

impl Readback {
    pub(super) fn new(graphics: &Graphics, input: Size, size: Size) -> Result<Self> {
        let staging = graphics.texture(size, D3D11_USAGE_STAGING, 0, D3D11_CPU_ACCESS_READ.0 as u32)?;
        let resize = if input == size {
            None
        } else {
            Some(graphics.target(size, DXGI_FORMAT_B8G8R8A8_UNORM)?)
        };
        Ok(Self {
            input,
            size,
            staging,
            resize,
            copy: None,
        })
    }

    pub(super) fn map<'a>(&'a mut self, graphics: &'a Graphics, source: &ID3D11Texture2D) -> Result<Mapped<'a>> {
        let context = &graphics.context;
        if let Some(resize) = &self.resize {
            let view = source_view(graphics, source, self.input, &mut self.copy)?;
            graphics.draw(&graphics.pipeline()?.bgra, &view, resize)?;
            // SAFETY: 两个纹理同设备、同尺寸、同格式。
            unsafe { context.CopyResource(&self.staging, &resize.texture) };
        } else {
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            // SAFETY: source 是有效纹理；拷贝区域不超过 source（先核对）和 staging（按 input 建）。
            unsafe {
                source.GetDesc(&mut desc);
                if desc.Width < self.input.width || desc.Height < self.input.height {
                    return Err(Error::new(E_FAIL, "捕获纹理小于画面"));
                }
                let region = D3D11_BOX {
                    right: self.input.width,
                    bottom: self.input.height,
                    back: 1,
                    ..Default::default()
                };
                context.CopySubresourceRegion(&self.staging, 0, 0, 0, 0, source, 0, Some(&region));
            }
        }
        map_plane(context, &self.staging, self.size, self.size.stride())
    }
}

/*
  屏幕共享用：在显卡上缩放并转成 NV12，读回时是上一帧的结果。
  stage() 画好这一帧、拷进一套读回纹理、Flush 后就返回，不等显卡；read_oldest() 读最早没读的那一套。
  两套轮换：正常情况下读的是上一帧（显卡早就做完了，Map 不会等），延迟一帧。

  直接采样帧池纹理时，Flush 之后才归还帧：用到这张纹理的绘制在归还前已经交给显卡。系统在它自己的进程里往帧池纹理
  写新画面，跨进程的先后靠 WGC 自己的共享纹理同步（帧在我们手里时不会写它），我们这边能做的就是在归还前把读取提交出去。
  这一点没有文档写明；如果实机发现画面撕裂或串到别的帧，改成持有帧直到读回完成再归还（两套读回 + 帧池多留一帧）。
*/
pub(super) struct Nv12 {
    pub(super) input: Size,
    pub(super) size: Size,
    luma: Target,
    chroma: Target,
    copy: Option<(ID3D11Texture2D, ID3D11ShaderResourceView)>,
    staging: [(ID3D11Texture2D, ID3D11Texture2D); 2],
    /// 下一帧写进哪一套
    next: usize,
    /// 已拷进读回纹理、还没读的帧（套号，时间戳），最早的在前
    unread: Vec<(usize, u64)>,
}

impl Nv12 {
    pub(super) fn new(graphics: &Graphics, input: Size, size: Size) -> Result<Self> {
        let half = size.half();
        let staging = |size, format| {
            graphics.texture_of(size, format, D3D11_USAGE_STAGING, 0, D3D11_CPU_ACCESS_READ.0 as u32)
        };
        Ok(Self {
            input,
            size,
            luma: graphics.target(size, DXGI_FORMAT_R8_UNORM)?,
            chroma: graphics.target(half, DXGI_FORMAT_R8G8_UNORM)?,
            copy: None,
            staging: [
                (staging(size, DXGI_FORMAT_R8_UNORM)?, staging(half, DXGI_FORMAT_R8G8_UNORM)?),
                (staging(size, DXGI_FORMAT_R8_UNORM)?, staging(half, DXGI_FORMAT_R8G8_UNORM)?),
            ],
            next: 0,
            unread: Vec::with_capacity(2),
        })
    }

    pub(super) fn unread(&self) -> usize {
        self.unread.len()
    }

    /// 两套都满时先 read_oldest 一次再调
    pub(super) fn stage(&mut self, graphics: &Graphics, source: &ID3D11Texture2D, ts_us: u64) -> Result<()> {
        if self.unread.len() >= self.staging.len() {
            return Err(Error::new(E_FAIL, "读回纹理还没读完"));
        }
        let pipeline = graphics.pipeline()?;
        let view = source_view(graphics, source, self.input, &mut self.copy)?;
        graphics.draw(&pipeline.luma, &view, &self.luma)?;
        graphics.draw(&pipeline.chroma, &view, &self.chroma)?;
        let (y, uv) = &self.staging[self.next];
        // SAFETY: 读回纹理和渲染目标同设备、同尺寸、同格式；Flush 只是把命令交给显卡，不等它做完。
        unsafe {
            graphics.context.CopyResource(y, &self.luma.texture);
            graphics.context.CopyResource(uv, &self.chroma.texture);
            graphics.context.Flush();
        }
        self.unread.push((self.next, ts_us));
        self.next = (self.next + 1) % self.staging.len();
        Ok(())
    }

    /// 读最早一帧没读的：(亮度, 色度, 时间戳)。两个映射都 drop 之后才能再 stage
    pub(super) fn read_oldest<'a>(&'a mut self, graphics: &'a Graphics) -> Result<Option<(Mapped<'a>, Mapped<'a>, u64)>> {
        if self.unread.is_empty() {
            return Ok(None);
        }
        let (index, ts_us) = self.unread.remove(0);
        let (y, uv) = &self.staging[index];
        let luma = map_plane(&graphics.context, y, self.size, self.size.width as usize)?;
        let half = self.size.half();
        let chroma = map_plane(&graphics.context, uv, half, half.width as usize * 2)?;
        Ok(Some((luma, chroma, ts_us)))
    }
}

/// 同步映射一张读回纹理，核对每行至少有 row 字节
fn map_plane<'a>(context: &'a ID3D11DeviceContext, texture: &'a ID3D11Texture2D, size: Size, row: usize) -> Result<Mapped<'a>> {
    let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
    // SAFETY: 只在抓取线程使用 immediate context；staging 纹理只读映射，成功后由 Mapped 的 Drop 解除。
    unsafe { context.Map(texture, 0, D3D11_MAP_READ, 0, Some(&mut mapped))? };
    let frame = Mapped {
        context,
        texture,
        mapped,
        size,
        row,
    };
    if frame.mapped.pData.is_null() || (frame.mapped.RowPitch as usize) < row {
        return Err(Error::new(E_FAIL, "无法读取捕获纹理"));
    }
    Ok(frame)
}

/// 系统给的纹理能直接采样时返回它的 SRV：尺寸正好等于画面（不然 0..1 的纹理坐标会采到画面外）、
/// 带着色器资源绑定标志、不是多重采样。
fn direct_view(
    graphics: &Graphics,
    source: &ID3D11Texture2D,
    desc: &D3D11_TEXTURE2D_DESC,
    input: Size,
) -> Option<ID3D11ShaderResourceView> {
    if desc.Width != input.width
        || desc.Height != input.height
        || desc.SampleDesc.Count != 1
        || desc.BindFlags & D3D11_BIND_SHADER_RESOURCE.0 as u32 == 0
    {
        return None;
    }
    let mut srv = None;
    // SAFETY: source 和 graphics.device 是同一个设备（帧池用这个设备建的），带着色器资源绑定标志。
    // 每帧建一次：帧池会轮换纹理，SRV 很轻，不缓存就不用操心纹理被系统回收后的引用。
    unsafe { graphics.device.CreateShaderResourceView(source, None, Some(&mut srv)) }.ok()?;
    srv
}

pub(super) struct Mapped<'a> {
    context: &'a ID3D11DeviceContext,
    texture: &'a ID3D11Texture2D,
    mapped: D3D11_MAPPED_SUBRESOURCE,
    pub(super) size: Size,
    /// 每行有效字节数（BGRA = width×4，NV12 亮度 = width，色度 = 半宽×2）
    pub(super) row: usize,
}

impl Mapped<'_> {
    pub(super) fn rows(&self) -> impl Iterator<Item = &[u8]> {
        (0..self.size.height as usize).map(move |y| {
            // SAFETY: Map 保证每行至少 RowPitch 字节，row ≤ RowPitch 已核对且 y 在纹理内部。
            unsafe {
                slice::from_raw_parts(
                    self.mapped.pData.cast::<u8>().add(y * self.mapped.RowPitch as usize),
                    self.row,
                )
            }
        })
    }
}

impl Drop for Mapped<'_> {
    fn drop(&mut self) {
        // SAFETY: 此对象只在 Map 成功后创建，纹理和 context 都保持有效。
        unsafe { self.context.Unmap(self.texture, 0) };
    }
}

/// direct = true 时源纹理可采样，走直接采样；false 走「先拷再采样」
#[cfg(test)]
pub(super) fn probe_scale(graphics: &Graphics, direct: bool) -> Result<()> {
    let input = Size { width: 4, height: 4 };
    let output = input.fit(2, 2, true);
    let bind = if direct { D3D11_BIND_SHADER_RESOURCE.0 as u32 } else { 0 };
    let texture = graphics.texture(input, D3D11_USAGE_DEFAULT, bind, 0)?;
    let mut pixels = Vec::new();
    for y in 0..4u8 {
        for x in 0..4u8 {
            pixels.extend_from_slice(&[x * 10 + y * 40, y * 10, x * 10 + 100, 255]);
        }
    }
    // SAFETY: pixels 按 4×4 BGRA 填满了源纹理，UpdateSubresource 在返回前复制输入字节。
    unsafe {
        graphics
            .context
            .UpdateSubresource(&texture, 0, None, pixels.as_ptr().cast(), input.stride() as u32, 0)
    };
    let mut readback = Readback::new(graphics, input, output)?;
    let mapped = readback.map(graphics, &texture)?;
    let expected = [25, 5, 105, 255, 45, 5, 125, 255, 105, 25, 105, 255, 125, 25, 125, 255];
    if !mapped.rows().flatten().copied().eq(expected) {
        return Err(Error::new(E_FAIL, "GPU 缩放结果与 2×2 均值不符"));
    }
    Ok(())
}

/// NV12 转换自检：4×4 不缩放，亮度逐像素、色度按 2×2 平均，和 BT.601 有限范围公式比，允许差 1
#[cfg(test)]
pub(super) fn probe_nv12(graphics: &Graphics, direct: bool) -> Result<()> {
    let input = Size { width: 4, height: 4 };
    let bind = if direct { D3D11_BIND_SHADER_RESOURCE.0 as u32 } else { 0 };
    let texture = graphics.texture(input, D3D11_USAGE_DEFAULT, bind, 0)?;
    let mut pixels = Vec::new();
    for y in 0..4u8 {
        for x in 0..4u8 {
            pixels.extend_from_slice(&[x * 50 + 20, y * 60 + 10, 255 - x * 40 - y * 20, 255]);
        }
    }
    // SAFETY: pixels 按 4×4 BGRA 填满了源纹理，UpdateSubresource 在返回前复制输入字节。
    unsafe {
        graphics
            .context
            .UpdateSubresource(&texture, 0, None, pixels.as_ptr().cast(), input.stride() as u32, 0)
    };
    let px = |x: usize, y: usize| {
        let p = &pixels[(y * 4 + x) * 4..];
        (f64::from(p[2]), f64::from(p[1]), f64::from(p[0]))
    };
    let close = |got: u8, want: f64| (f64::from(got) - want).abs() <= 1.0;
    let mut nv12 = Nv12::new(graphics, input, input)?;
    nv12.stage(graphics, &texture, 7)?;
    let Some((luma, chroma, ts)) = nv12.read_oldest(graphics)? else {
        return Err(Error::new(E_FAIL, "NV12 没有读回"));
    };
    if ts != 7 {
        return Err(Error::new(E_FAIL, "NV12 时间戳不对"));
    }
    for (y, row) in luma.rows().enumerate() {
        for (x, &got) in row.iter().enumerate() {
            let (r, g, b) = px(x, y);
            if !close(got, 0.2568 * r + 0.5041 * g + 0.0979 * b + 16.0) {
                return Err(Error::new(E_FAIL, "NV12 亮度与公式不符"));
            }
        }
    }
    for (y, row) in chroma.rows().enumerate() {
        for (x, uv) in row.chunks_exact(2).enumerate() {
            let (mut r, mut g, mut b) = (0.0, 0.0, 0.0);
            for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                let p = px(x * 2 + dx, y * 2 + dy);
                (r, g, b) = (r + p.0 / 4.0, g + p.1 / 4.0, b + p.2 / 4.0);
            }
            let u = -0.1482 * r - 0.2910 * g + 0.4392 * b + 128.0;
            let v = 0.4392 * r - 0.3678 * g - 0.0714 * b + 128.0;
            if !close(uv[0], u) || !close(uv[1], v) {
                return Err(Error::new(E_FAIL, "NV12 色度与公式不符"));
            }
        }
    }
    Ok(())
}
