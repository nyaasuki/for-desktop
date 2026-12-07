//! 用 D3D11 缩放后再读回，CPU 只搬最终的 BGRA 行。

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
                Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC},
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

    pub(super) fn bytes(self) -> usize {
        self.stride() * self.height as usize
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
    // 第一次实际缩放时才编译着色器，之后同一个设备可以重复用。
    pipeline: OnceCell<()>,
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
        let desc = D3D11_TEXTURE2D_DESC {
            Width: size.width,
            Height: size.height,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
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

    fn init_pipeline(&self) -> Result<()> {
        if self.pipeline.get().is_some() {
            return Ok(());
        }
        let vertex = compile(s!("vertex"), s!("vs_4_0"))?;
        let pixel = compile(s!("pixel"), s!("ps_4_0"))?;
        let mut vs = None;
        let mut ps = None;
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
        // SAFETY: 两段字节码由 D3DCompile 生成、blob 在调用后才释放。所有资源在同一个设备上使用。
        unsafe {
            self.device
                .CreateVertexShader(blob_bytes(&vertex), None, Some(&mut vs))?;
            self.device.CreatePixelShader(blob_bytes(&pixel), None, Some(&mut ps))?;
            self.device.CreateSamplerState(&desc, Some(&mut sampler))?;
            self.context.VSSetShader(&output(vs)?, None);
            self.context.PSSetShader(&output(ps)?, None);
            self.context.PSSetSamplers(0, Some(&[Some(output(sampler)?)]));
            self.context.IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        }
        let _ = self.pipeline.set(());
        Ok(())
    }
}

fn output<T>(slot: Option<T>) -> Result<T> {
    slot.ok_or_else(|| Error::from_hresult(E_FAIL))
}

// 目标像素中心的四周各取一次双线性样本。刚好缩小一半时，四个采样点落在 2×2 源像素中心。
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
float4 pixel(Varying p) : SV_TARGET {
    float2 offset = float2(ddx(p.uv.x), ddy(p.uv.y)) * 0.25;
    return (source.Sample(linearClamp, p.uv + offset) +
            source.Sample(linearClamp, p.uv - offset) +
            source.Sample(linearClamp, p.uv + offset * float2(1, -1)) +
            source.Sample(linearClamp, p.uv + offset * float2(-1, 1))) * 0.25;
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

struct Resize {
    /// 系统给的纹理不能直接采样时才建：先整幅拷进来再缩放
    copy: Option<(ID3D11Texture2D, ID3D11ShaderResourceView)>,
    output: ID3D11Texture2D,
    render_view: ID3D11RenderTargetView,
}

pub(super) struct Readback {
    input: Size,
    size: Size,
    staging: ID3D11Texture2D,
    resize: Option<Resize>,
}

impl Readback {
    pub(super) fn new(graphics: &Graphics, input: Size, size: Size) -> Result<Self> {
        let staging = graphics.texture(size, D3D11_USAGE_STAGING, 0, D3D11_CPU_ACCESS_READ.0 as u32)?;
        let resize = if input == size {
            None
        } else {
            graphics.init_pipeline()?;
            let target = graphics.texture(size, D3D11_USAGE_DEFAULT, D3D11_BIND_RENDER_TARGET.0 as u32, 0)?;
            let mut rtv = None;
            // SAFETY: 纹理来自 graphics.device，创建时设置了渲染目标绑定标志。
            unsafe { graphics.device.CreateRenderTargetView(&target, None, Some(&mut rtv))? };
            Some(Resize {
                copy: None,
                output: target,
                render_view: output(rtv)?,
            })
        };
        Ok(Self {
            input,
            size,
            staging,
            resize,
        })
    }

    pub(super) fn map<'a>(&'a mut self, graphics: &'a Graphics, source: &ID3D11Texture2D) -> Result<Mapped<'a>> {
        let context = &graphics.context;
        let region = D3D11_BOX {
            right: self.input.width,
            bottom: self.input.height,
            back: 1,
            ..Default::default()
        };
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        // SAFETY: 只在抓取线程使用 immediate context。所有纹理使用同一设备和 BGRA 格式；
        // 输入矩形会先核对大小，staging 只读映射，成功后由 Mapped 解除。
        unsafe {
            source.GetDesc(&mut desc);
            if desc.Width < self.input.width || desc.Height < self.input.height {
                return Err(Error::new(E_FAIL, "捕获纹理小于画面"));
            }
            if let Some(resize) = &mut self.resize {
                // 系统帧池的纹理一般能直接当着色器输入：直接采样，省掉一次原尺寸的整幅拷贝（4K 窗口每帧 33 MB）。
                // 纹理比画面大（画面尺寸刚变）或者建不了 SRV 时，退回先拷进自己的纹理再采样。
                let view = match direct_view(graphics, source, &desc, self.input) {
                    Some(view) => view,
                    None => {
                        let (copy, view) = match &resize.copy {
                            Some(copy) => copy.clone(),
                            None => {
                                let copy = graphics.texture(
                                    self.input,
                                    D3D11_USAGE_DEFAULT,
                                    D3D11_BIND_SHADER_RESOURCE.0 as u32,
                                    0,
                                )?;
                                let mut srv = None;
                                graphics.device.CreateShaderResourceView(&copy, None, Some(&mut srv))?;
                                let pair = (copy, output(srv)?);
                                resize.copy = Some(pair.clone());
                                pair
                            }
                        };
                        context.CopySubresourceRegion(&copy, 0, 0, 0, 0, source, 0, Some(&region));
                        view
                    }
                };
                context.PSSetShaderResources(0, Some(&[Some(view)]));
                context.OMSetRenderTargets(Some(&[Some(resize.render_view.clone())]), None);
                context.RSSetViewports(Some(&[D3D11_VIEWPORT {
                    Width: self.size.width as f32,
                    Height: self.size.height as f32,
                    MaxDepth: 1.0,
                    ..Default::default()
                }]));
                context.Draw(3, 0);
                context.PSSetShaderResources(0, Some(&[None]));
                context.OMSetRenderTargets(None, None);
                context.CopyResource(&self.staging, &resize.output);
            } else {
                context.CopySubresourceRegion(&self.staging, 0, 0, 0, 0, source, 0, Some(&region));
            }
            context.Map(&self.staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
        }
        let frame = Mapped {
            context,
            texture: &self.staging,
            mapped,
            size: self.size,
        };
        if frame.mapped.pData.is_null() || (frame.mapped.RowPitch as usize) < self.size.stride() {
            return Err(Error::new(E_FAIL, "无法读取捕获纹理"));
        }
        Ok(frame)
    }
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
}

impl Mapped<'_> {
    pub(super) fn rows(&self) -> impl Iterator<Item = &[u8]> {
        (0..self.size.height as usize).map(move |y| {
            // SAFETY: Map 保证每行至少 RowPitch 字节，width×4 已核对且 y 在纹理内部。
            unsafe {
                slice::from_raw_parts(
                    self.mapped.pData.cast::<u8>().add(y * self.mapped.RowPitch as usize),
                    self.size.stride(),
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
