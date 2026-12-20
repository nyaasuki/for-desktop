//! Mac 上抓系统声音：Core Audio 的进程录音（process tap，macOS 14.2 起）。
//!
//! 和 Windows 的 WASAPI 进程回环对应：
//! - 共享整个屏幕（AllButSelf）：抓整台电脑的声音，排除 Stoat 自己。网页的声音是 WebKit 的 GPU 进程放的，
//!   它的「负责进程」是 Stoat，所以按负责进程排除；每 2 秒看一次有没有新起来的这类进程，有就更新排除名单。
//! - 只抓一个程序（Only）：那个进程和以它为负责进程的子进程（比如浏览器的音频进程）。
//!
//! 做法（和苹果的示例、AudioCap 一样）：建 CATapDescription → AudioHardwareCreateProcessTap →
//! 建一个私有的聚合设备（主设备是当前的默认输出，带上这个 tap）→ 在聚合设备上挂 IOProc 收声音。
//! IOProc 跑在实时音频线程上，只把数据拷出来丢进有界队列；抓取线程换成 48 kHz 立体声 f32 交错，
//! 每 20 ms 一块经 Tauri Channel 发给页面（格式和 Windows 一样，sysaudio.ts 不用分平台）。
//!
//! 最低支持 macOS 13：14.2 以前没有这些函数，所以用 dlsym 找，找不到就当不支持。
//! 第一次抓时系统会问「允许 Stoat 录制其他 App 的音频」（Info.plist 里的 NSAudioCaptureUsageDescription）。

use super::*;
use std::ffi::{c_void, CStr};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use objc2::rc::{autoreleasepool, Allocated, Retained};
use objc2::runtime::{AnyClass, AnyObject};
use objc2::{class, msg_send, sel};
use objc2_foundation::NSString;

/// 20 ms at 48 kHz
const CHUNK_FRAMES: usize = 960;
const OUT_RATE: f64 = 48_000.0;
/// 多久看一次要排除的进程、采样率有没有变
const REFRESH_EVERY: Duration = Duration::from_secs(2);

type OSStatus = i32;
type AudioObjectID = u32;

#[repr(C)]
struct PropertyAddress {
    selector: u32,
    scope: u32,
    element: u32,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct StreamDescription {
    sample_rate: f64,
    format_id: u32,
    format_flags: u32,
    bytes_per_packet: u32,
    frames_per_packet: u32,
    bytes_per_frame: u32,
    channels_per_frame: u32,
    bits_per_channel: u32,
    reserved: u32,
}

#[repr(C)]
struct AudioBuffer {
    channels: u32,
    byte_size: u32,
    data: *mut c_void,
}

#[repr(C)]
struct AudioBufferList {
    count: u32,
    buffers: [AudioBuffer; 1],
}

type IoProc = extern "C" fn(
    AudioObjectID,
    *const c_void,
    *const AudioBufferList,
    *const c_void,
    *mut AudioBufferList,
    *const c_void,
    *mut c_void,
) -> OSStatus;

#[link(name = "CoreAudio", kind = "framework")]
extern "C" {
    fn AudioObjectGetPropertyDataSize(id: AudioObjectID, addr: *const PropertyAddress, qsize: u32, qdata: *const c_void, size: *mut u32) -> OSStatus;
    fn AudioObjectGetPropertyData(id: AudioObjectID, addr: *const PropertyAddress, qsize: u32, qdata: *const c_void, size: *mut u32, data: *mut c_void) -> OSStatus;
    fn AudioObjectSetPropertyData(id: AudioObjectID, addr: *const PropertyAddress, qsize: u32, qdata: *const c_void, size: u32, data: *const c_void) -> OSStatus;
    fn AudioHardwareCreateAggregateDevice(desc: *const c_void, out: *mut AudioObjectID) -> OSStatus;
    fn AudioHardwareDestroyAggregateDevice(id: AudioObjectID) -> OSStatus;
    fn AudioDeviceCreateIOProcID(dev: AudioObjectID, proc_: IoProc, client: *mut c_void, out: *mut *mut c_void) -> OSStatus;
    fn AudioDeviceDestroyIOProcID(dev: AudioObjectID, proc_id: *mut c_void) -> OSStatus;
    fn AudioDeviceStart(dev: AudioObjectID, proc_id: *mut c_void) -> OSStatus;
    fn AudioDeviceStop(dev: AudioObjectID, proc_id: *mut c_void) -> OSStatus;
}

const fn fourcc(s: &[u8; 4]) -> u32 {
    u32::from_be_bytes(*s)
}

const SYSTEM_OBJECT: AudioObjectID = 1;
const SCOPE_GLOBAL: u32 = fourcc(b"glob");
const PROCESS_LIST: u32 = fourcc(b"prs#");
const PROCESS_PID: u32 = fourcc(b"ppid");
const DEFAULT_OUTPUT: u32 = fourcc(b"dOut");
const DEVICE_UID: u32 = fourcc(b"uid ");
const TAP_FORMAT: u32 = fourcc(b"tfmt");
const AGGREGATE_TAPS: u32 = fourcc(b"tap#");
const NOMINAL_RATE: u32 = fourcc(b"nsrt");
const FORMAT_FLOAT: u32 = 1;
const FORMAT_NON_INTERLEAVED: u32 = 1 << 5;

fn addr(selector: u32) -> PropertyAddress {
    PropertyAddress { selector, scope: SCOPE_GLOBAL, element: 0 }
}

/// OSStatus 多半是四个字母（'!obj' 之类），能读就按字母显示
fn status(code: OSStatus) -> String {
    let b = code.to_be_bytes();
    if b.iter().all(|c| c.is_ascii_graphic() || *c == b' ') {
        format!("'{}'", String::from_utf8_lossy(&b))
    } else {
        code.to_string()
    }
}

fn check(what: &str, code: OSStatus) -> Result<(), String> {
    if code == 0 {
        Ok(())
    } else {
        Err(format!("{what}失败（{}）", status(code)))
    }
}

/// 按名字找系统库里的函数（14.2 以前没有的那几个）
fn symbol(name: &CStr) -> Option<*mut c_void> {
    // SAFETY: name 以 0 结尾；RTLD_DEFAULT 在已经加载的库里找
    let p = unsafe { libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()) };
    (!p.is_null()).then_some(p)
}

type CreateTap = unsafe extern "C" fn(*const c_void, *mut AudioObjectID) -> OSStatus;
type DestroyTap = unsafe extern "C" fn(AudioObjectID) -> OSStatus;
type Responsible = unsafe extern "C" fn(libc::pid_t) -> libc::pid_t;

struct TapApi {
    create: CreateTap,
    destroy: DestroyTap,
    class: &'static AnyClass,
}

fn tap_api() -> Option<TapApi> {
    let create = symbol(c"AudioHardwareCreateProcessTap")?;
    let destroy = symbol(c"AudioHardwareDestroyProcessTap")?;
    let class = AnyClass::get(c"CATapDescription")?;
    // SAFETY: 这两个符号就是 Core Audio 里这个签名的函数
    Some(TapApi {
        create: unsafe { std::mem::transmute::<*mut c_void, CreateTap>(create) },
        destroy: unsafe { std::mem::transmute::<*mut c_void, DestroyTap>(destroy) },
        class,
    })
}

pub fn supported() -> bool {
    tap_api().is_some()
}

/// 谁「负责」这个进程：WebKit 的网页、GPU 进程算在开它的程序头上，浏览器的音频进程算在浏览器头上。查不到就是它自己
fn responsible(pid: i32) -> i32 {
    static FN: std::sync::OnceLock<Option<Responsible>> = std::sync::OnceLock::new();
    let f = FN.get_or_init(|| {
        // SAFETY: libsystem 里这个函数就是这个签名（没公开头文件，但很多工具都在用）
        symbol(c"responsibility_get_pid_responsible_for_pid").map(|p| unsafe { std::mem::transmute::<*mut c_void, Responsible>(p) })
    });
    match f {
        // SAFETY: 只读查询
        Some(f) => match unsafe { f(pid) } {
            r if r > 0 => r,
            _ => pid,
        },
        None => pid,
    }
}

/// Core Audio 认识的所有进程：(进程对象, 进程号)
fn audio_processes() -> Vec<(AudioObjectID, i32)> {
    let a = addr(PROCESS_LIST);
    let mut size = 0u32;
    // SAFETY: 出参都可写，大小按系统给的分配
    unsafe {
        if AudioObjectGetPropertyDataSize(SYSTEM_OBJECT, &a, 0, std::ptr::null(), &mut size) != 0 || size == 0 {
            return Vec::new();
        }
        let mut ids = vec![0 as AudioObjectID; size as usize / std::mem::size_of::<AudioObjectID>()];
        if AudioObjectGetPropertyData(SYSTEM_OBJECT, &a, 0, std::ptr::null(), &mut size, ids.as_mut_ptr().cast()) != 0 {
            return Vec::new();
        }
        ids.truncate(size as usize / std::mem::size_of::<AudioObjectID>());
        ids.into_iter()
            .filter_map(|id| {
                let mut pid: i32 = 0;
                let mut s = std::mem::size_of::<i32>() as u32;
                (AudioObjectGetPropertyData(id, &addr(PROCESS_PID), 0, std::ptr::null(), &mut s, (&mut pid as *mut i32).cast()) == 0).then_some((id, pid))
            })
            .collect()
    }
}

/// 进程对象对应的进程号（打日志用）
fn pids(ids: &[AudioObjectID]) -> Vec<i32> {
    let all = audio_processes();
    ids.iter().filter_map(|id| all.iter().find(|(o, _)| o == id).map(|&(_, p)| p)).collect()
}

/// 属于 owner 的进程对象（它自己，和以它为负责进程的）
fn owned_by(owner: i32) -> Vec<AudioObjectID> {
    let mut v: Vec<AudioObjectID> = audio_processes()
        .into_iter()
        .filter(|&(_, pid)| pid == owner || responsible(pid) == owner)
        .map(|(id, _)| id)
        .collect();
    v.sort_unstable();
    v
}

fn ns_number_array(ids: &[AudioObjectID]) -> Retained<AnyObject> {
    // SAFETY: 都是 Foundation 的标准方法
    unsafe {
        let arr: Retained<AnyObject> = msg_send![class!(NSMutableArray), array];
        for &id in ids {
            let n: Retained<AnyObject> = msg_send![class!(NSNumber), numberWithUnsignedInt: id];
            let _: () = msg_send![&*arr, addObject: &*n];
        }
        arr
    }
}

/// 建 tap 的说明。exclude = true：整台电脑除了 ids；false：只要 ids 的声音（混成立体声）
fn tap_description(api: &TapApi, ids: &[AudioObjectID], exclude: bool, uuid: &AnyObject) -> Result<Retained<AnyObject>, String> {
    let arr = ns_number_array(ids);
    // SAFETY: CATapDescription 的两个初始化方法都收一个 NSArray<NSNumber *>
    let desc: Option<Retained<AnyObject>> = unsafe {
        let a: Allocated<AnyObject> = msg_send![api.class, alloc];
        if exclude {
            msg_send![a, initStereoGlobalTapButExcludeProcesses: &*arr]
        } else {
            msg_send![a, initStereoMixdownOfProcesses: &*arr]
        }
    };
    let desc = desc.ok_or("建不了声音抓取的说明")?;
    // SAFETY: UUID 是 CATapDescription 的 NSUUID 属性，聚合设备靠它找到 tap；
    // 设成私有：只有建它的 Stoat 看得到（属性名 privateTap，setter 按系统版本找得到哪个用哪个）
    unsafe {
        let _: () = msg_send![&*desc, setUUID: uuid];
        let can: bool = msg_send![&*desc, respondsToSelector: sel!(setPrivateTap:)];
        if can {
            let _: () = msg_send![&*desc, setPrivateTap: true];
        } else {
            let can: bool = msg_send![&*desc, respondsToSelector: sel!(setPrivate:)];
            if can {
                let _: () = msg_send![&*desc, setPrivate: true];
            }
        }
    }
    Ok(desc)
}

fn default_output_uid() -> Result<Retained<AnyObject>, String> {
    let mut dev: AudioObjectID = 0;
    let mut size = std::mem::size_of::<AudioObjectID>() as u32;
    // SAFETY: 出参可写
    check("找默认输出设备", unsafe {
        AudioObjectGetPropertyData(SYSTEM_OBJECT, &addr(DEFAULT_OUTPUT), 0, std::ptr::null(), &mut size, (&mut dev as *mut AudioObjectID).cast())
    })?;
    let mut uid: *mut AnyObject = std::ptr::null_mut();
    let mut size = std::mem::size_of::<*mut AnyObject>() as u32;
    // SAFETY: 设备 UID 是 CFStringRef（拿到的是 +1，交给 Retained 释放）
    check("读输出设备 UID", unsafe {
        AudioObjectGetPropertyData(dev, &addr(DEVICE_UID), 0, std::ptr::null(), &mut size, (&mut uid as *mut *mut AnyObject).cast())
    })?;
    // SAFETY: 见上
    unsafe { Retained::from_raw(uid) }.ok_or_else(|| "输出设备没有 UID".to_string())
}

fn dict_set(dict: &AnyObject, key: &str, value: &AnyObject) {
    let key = NSString::from_str(key);
    // SAFETY: NSMutableDictionary 的标准方法
    unsafe {
        let _: () = msg_send![dict, setObject: value, forKey: &*key];
    }
}

fn number_bool(v: bool) -> Retained<AnyObject> {
    // SAFETY: NSNumber 的标准方法
    unsafe { msg_send![class!(NSNumber), numberWithBool: v] }
}

fn new_dict() -> Retained<AnyObject> {
    // SAFETY: NSMutableDictionary 的标准方法
    unsafe { msg_send![class!(NSMutableDictionary), dictionary] }
}

/// IOProc 收到的东西：在实时线程上只拷贝，交给抓取线程处理
struct ProcState {
    tx: mpsc::SyncSender<Vec<f32>>,
    non_interleaved: bool,
    channels: usize,
    drops: &'static AtomicU64,
}

extern "C" fn io_proc(
    _dev: AudioObjectID,
    _now: *const c_void,
    input: *const AudioBufferList,
    _input_time: *const c_void,
    _output: *mut AudioBufferList,
    _output_time: *const c_void,
    client: *mut c_void,
) -> OSStatus {
    // SAFETY: client 是 Capture 里活着的 ProcState（停掉 IOProc 之后才释放）；input 是 Core Audio 给的缓冲表
    let st = unsafe { &*(client as *const ProcState) };
    if input.is_null() {
        return 0;
    }
    // SAFETY: input 非空；缓冲表头后面紧跟着 count 个 AudioBuffer（从原始指针取，不经过长度为 1 的数组引用）
    let bufs = unsafe {
        let count = (*input).count as usize;
        std::slice::from_raw_parts(std::ptr::addr_of!((*input).buffers).cast::<AudioBuffer>(), count)
    };
    let count = bufs.len();
    if count == 0 {
        return 0;
    }
    let samples = |b: &AudioBuffer| -> &[f32] {
        if b.data.is_null() {
            return &[];
        }
        // SAFETY: 格式是 32 位浮点（open 里核对过），byte_size 是这块的字节数
        unsafe { std::slice::from_raw_parts(b.data as *const f32, b.byte_size as usize / 4) }
    };
    // 聚合设备的主设备（默认输出）要是自己也有输入（USB 耳机、带麦克风的声卡等），缓冲表里先是它的输入，
    // tap 的声音排在最后：所以从末尾取
    let mut out;
    if st.non_interleaved {
        let k = st.channels.clamp(1, 2).min(count);
        let first = count - k;
        let l = samples(&bufs[first]);
        let r = if k > 1 { samples(&bufs[first + 1]) } else { l };
        let n = l.len().min(r.len());
        out = Vec::with_capacity(n * 2);
        for i in 0..n {
            out.push(l[i]);
            out.push(r[i]);
        }
    } else {
        let b = &bufs[count - 1];
        let s = samples(b);
        let ch = (b.channels as usize).max(1);
        let n = s.len() / ch;
        out = Vec::with_capacity(n * 2);
        for f in 0..n {
            let l = s[f * ch];
            out.push(l);
            out.push(if ch > 1 { s[f * ch + 1] } else { l });
        }
    }
    if !out.is_empty() && st.tx.try_send(out).is_err() {
        // 抓取线程没来得及取：这一段丢掉
        st.drops.fetch_add(1, Ordering::Relaxed);
    }
    0
}

/// 建好、正在跑的一路抓取；drop 时按相反顺序拆掉
struct Capture {
    api: TapApi,
    tap: AudioObjectID,
    aggregate: AudioObjectID,
    proc_id: *mut c_void,
    state: *mut ProcState,
    uuid: Retained<AnyObject>,
    rate: f64,
}

impl Drop for Capture {
    fn drop(&mut self) {
        // SAFETY: 都是 open 里建的；AudioDeviceStop 返回时 IOProc 已经不会再被调，之后才释放 state
        unsafe {
            if !self.proc_id.is_null() {
                AudioDeviceStop(self.aggregate, self.proc_id);
                AudioDeviceDestroyIOProcID(self.aggregate, self.proc_id);
            }
            if self.aggregate != 0 {
                AudioHardwareDestroyAggregateDevice(self.aggregate);
            }
            if self.tap != 0 {
                (self.api.destroy)(self.tap);
            }
            if !self.state.is_null() {
                drop(Box::from_raw(self.state));
            }
        }
    }
}

impl Capture {
    fn open(api: TapApi, ids: &[AudioObjectID], exclude: bool, tx: mpsc::SyncSender<Vec<f32>>, drops: &'static AtomicU64) -> Result<Self, String> {
        autoreleasepool(|_| {
            // SAFETY: NSUUID 的标准方法
            let uuid: Retained<AnyObject> = unsafe { msg_send![class!(NSUUID), UUID] };
            let desc = tap_description(&api, ids, exclude, &uuid)?;
            let mut cap = Capture { api, tap: 0, aggregate: 0, proc_id: std::ptr::null_mut(), state: std::ptr::null_mut(), uuid, rate: OUT_RATE };

            // SAFETY: desc 是 CATapDescription，出参可写
            check("建立声音抓取", unsafe { (cap.api.create)(Retained::as_ptr(&desc).cast(), &mut cap.tap) })?;

            let mut fmt = StreamDescription::default();
            let mut size = std::mem::size_of::<StreamDescription>() as u32;
            // SAFETY: 出参可写
            check("读声音格式", unsafe {
                AudioObjectGetPropertyData(cap.tap, &addr(TAP_FORMAT), 0, std::ptr::null(), &mut size, (&mut fmt as *mut StreamDescription).cast())
            })?;
            if fmt.format_flags & FORMAT_FLOAT == 0 || fmt.bits_per_channel != 32 || fmt.sample_rate <= 0.0 {
                return Err(format!("不认识的声音格式（{} Hz，{} 位，标志 {:#x}）", fmt.sample_rate, fmt.bits_per_channel, fmt.format_flags));
            }
            cap.rate = fmt.sample_rate;

            // 聚合设备：主设备是现在的默认输出（给它打拍子），里面挂上这个 tap；私有的，别的程序看不到
            // SAFETY: NSUUID 的标准方法
            let tap_uid: Retained<AnyObject> = unsafe { msg_send![&*cap.uuid, UUIDString] };
            let out_uid = default_output_uid()?;
            let dict = new_dict();
            dict_set(&dict, "name", &NSString::from_str("Stoat 共享声音"));
            dict_set(&dict, "uid", &NSString::from_str(&format!("com.nyaasuki.stoat.tap.{}.{}", std::process::id(), cap.tap)));
            dict_set(&dict, "master", &out_uid);
            dict_set(&dict, "private", &number_bool(true));
            dict_set(&dict, "stacked", &number_bool(false));
            dict_set(&dict, "tapautostart", &number_bool(true));
            let sub = new_dict();
            dict_set(&sub, "uid", &out_uid);
            // SAFETY: NSArray 的标准方法
            let subs: Retained<AnyObject> = unsafe { msg_send![class!(NSArray), arrayWithObject: &*sub] };
            dict_set(&dict, "subdevices", &subs);
            let tap = new_dict();
            dict_set(&tap, "uid", &tap_uid);
            dict_set(&tap, "drift", &number_bool(true));
            // SAFETY: 同上
            let taps: Retained<AnyObject> = unsafe { msg_send![class!(NSArray), arrayWithObject: &*tap] };
            dict_set(&dict, "taps", &taps);
            // SAFETY: NSDictionary 和 CFDictionary 免费桥接
            check("建立聚合设备", unsafe { AudioHardwareCreateAggregateDevice(Retained::as_ptr(&dict).cast(), &mut cap.aggregate) })?;

            cap.state = Box::into_raw(Box::new(ProcState {
                tx,
                non_interleaved: fmt.format_flags & FORMAT_NON_INTERLEAVED != 0,
                channels: fmt.channels_per_frame as usize,
                drops,
            }));
            // SAFETY: state 活到 drop 里停掉 IOProc 之后
            check("挂上声音回调", unsafe { AudioDeviceCreateIOProcID(cap.aggregate, io_proc, cap.state.cast(), &mut cap.proc_id) })?;
            // SAFETY: 同上
            check("开始抓声音", unsafe { AudioDeviceStart(cap.aggregate, cap.proc_id) })?;
            // 数据按聚合设备（跟着默认输出）的采样率来，不一定是 tap 格式里写的（接蓝牙耳机时常常是 44.1k / 24k）
            let rate = cap.device_rate();
            eprintln!("[sysaudio] tap 格式 {} Hz，聚合设备 {:?} Hz", fmt.sample_rate, rate);
            if let Some(rate) = rate {
                cap.rate = rate;
            }
            Ok(cap)
        })
    }

    /// 聚合设备现在的采样率（耳机切到通话模式等会中途变）
    fn device_rate(&self) -> Option<f64> {
        let mut rate = 0f64;
        let mut size = std::mem::size_of::<f64>() as u32;
        // SAFETY: 出参可写
        let ok = unsafe { AudioObjectGetPropertyData(self.aggregate, &addr(NOMINAL_RATE), 0, std::ptr::null(), &mut size, (&mut rate as *mut f64).cast()) };
        (ok == 0 && rate > 0.0).then_some(rate)
    }

    /// 换排除名单（整台电脑那一路：Stoat 新起了 GPU / 网页进程）。
    /// 直接改 tap 的说明（'tdsc'）实测报 '!hog'，所以建一个新 tap，把聚合设备的 tap 列表换成它，再拆掉旧的；
    /// 聚合设备和 IOProc 不动，声音不断
    fn update(&mut self, ids: &[AudioObjectID]) -> Result<(), String> {
        autoreleasepool(|_| {
            // SAFETY: NSUUID 的标准方法
            let uuid: Retained<AnyObject> = unsafe { msg_send![class!(NSUUID), UUID] };
            let desc = tap_description(&self.api, ids, true, &uuid)?;
            let mut tap: AudioObjectID = 0;
            // SAFETY: desc 是 CATapDescription，出参可写
            check("建立新的声音抓取", unsafe { (self.api.create)(Retained::as_ptr(&desc).cast(), &mut tap) })?;
            // SAFETY: NSUUID / NSArray 的标准方法
            let list: Retained<AnyObject> = unsafe {
                let uid: Retained<AnyObject> = msg_send![&*uuid, UUIDString];
                msg_send![class!(NSArray), arrayWithObject: &*uid]
            };
            let ptr: *const AnyObject = Retained::as_ptr(&list);
            // SAFETY: 聚合设备的 tap 列表是 CFArray<CFString>（tap 的 UUID），值按指针传
            let set = check("换上新的声音抓取", unsafe {
                AudioObjectSetPropertyData(self.aggregate, &addr(AGGREGATE_TAPS), 0, std::ptr::null(), std::mem::size_of::<*const AnyObject>() as u32, (&ptr as *const *const AnyObject).cast())
            });
            if let Err(e) = set {
                // SAFETY: 刚建的，还没用上
                unsafe { (self.api.destroy)(tap) };
                return Err(e);
            }
            let old = std::mem::replace(&mut self.tap, tap);
            self.uuid = uuid;
            // SAFETY: 已经不在聚合设备里了
            unsafe { (self.api.destroy)(old) };
            Ok(())
        })
    }
}

/// 线性插值换采样率（系统多半已经是 48 kHz，那时直接放过）
struct Resampler {
    step: f64,
    pos: f64,
    last: [f32; 2],
}

impl Resampler {
    fn new(rate: f64) -> Self {
        Self { step: rate / OUT_RATE, pos: 0.0, last: [0.0; 2] }
    }

    fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        let n = input.len() / 2;
        if n == 0 {
            return;
        }
        if (self.step - 1.0).abs() < 1e-9 {
            out.extend_from_slice(&input[..n * 2]);
            return;
        }
        // pos 是相对 input 第 0 帧的位置；-1 是上一块的最后一帧
        let at = |i: isize, c: usize| if i < 0 { self.last[c] } else { input[i as usize * 2 + c] };
        // 只算 [pos, n-1) 里的点：落在最后一帧和下一块第一帧之间的，留到下一块（那时 i = -1，用 last 插值）
        while self.pos < (n - 1) as f64 {
            let i = self.pos.floor() as isize;
            let frac = (self.pos - i as f64) as f32;
            for c in 0..2 {
                let a = at(i, c);
                let b = at(i + 1, c);
                out.push(a + (b - a) * frac);
            }
            self.pos += self.step;
        }
        self.pos -= n as f64;
        self.last = [input[(n - 1) * 2], input[(n - 1) * 2 + 1]];
    }
}

pub fn spawn(channel: Channel<InvokeResponseBody>, running: Arc<AtomicBool>, target: Target, follow: Option<Follow>) -> Result<(), String> {
    // 背景音乐「跟着程序走」Mac 上还没做（第四批）
    drop(follow);
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    std::thread::Builder::new()
        .name("sysaudio".into())
        .spawn(move || {
            if let Err(e) = capture(&channel, &running, &ready_tx, target) {
                eprintln!("[sysaudio] {e}");
                let _ = ready_tx.send(Err(e));
            }
        })
        .map_err(|e| e.to_string())?;
    ready_rx.recv_timeout(Duration::from_secs(5)).unwrap_or_else(|_| Err("audio capture did not start".into()))
}

fn capture(channel: &Channel<InvokeResponseBody>, running: &AtomicBool, ready: &mpsc::Sender<Result<(), String>>, target: Target) -> Result<(), String> {
    let api = tap_api().ok_or("这个 macOS 版本不能抓系统声音（要 14.2 或更新）")?;
    let me = std::process::id() as i32;
    let (exclude, mut ids) = match target {
        Target::AllButSelf => (true, owned_by(me)),
        Target::Only(pid) => {
            let ids = owned_by(pid as i32);
            if ids.is_empty() {
                return Err("这个程序现在没有声音".into());
            }
            (false, ids)
        }
    };
    let drops = &DROPS[0];
    // 队列放得下约 1 秒（IOProc 一次多半 10 ms 左右）
    let (tx, rx) = mpsc::sync_channel::<Vec<f32>>(100);
    if !running.load(Ordering::SeqCst) {
        return Err("声音共享已停止".into());
    }
    let mut cap = Capture::open(api, &ids, exclude, tx, drops)?;
    let _ = ready.send(Ok(()));
    eprintln!("[sysaudio] 开始抓声音（{} Hz），{}：{:?}", cap.rate, if exclude { "排除" } else { "只要" }, pids(&ids));

    let mut resampler = Resampler::new(cap.rate);
    let mut pending: Vec<f32> = Vec::with_capacity(CHUNK_FRAMES * 2 * 4);
    let mut checked = Instant::now();
    while running.load(Ordering::SeqCst) {
        match rx.recv_timeout(Duration::from_millis(200)) {
            Ok(block) => {
                resampler.push(&block, &mut pending);
                while pending.len() >= CHUNK_FRAMES * 2 {
                    let bytes: Vec<u8> = pending.drain(..CHUNK_FRAMES * 2).flat_map(f32::to_le_bytes).collect();
                    if channel.send(InvokeResponseBody::Raw(bytes)).is_err() {
                        // 页面没了
                        running.store(false, Ordering::SeqCst);
                        break;
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
        if checked.elapsed() >= REFRESH_EVERY {
            checked = Instant::now();
            // 采样率中途变了（换了输出设备的格式）：按新的换算，不然声音变快变慢
            if let Some(rate) = cap.device_rate().filter(|r| (r - cap.rate).abs() > 0.5) {
                eprintln!("[sysaudio] 采样率 {} → {} Hz", cap.rate, rate);
                cap.rate = rate;
                resampler = Resampler::new(rate);
            }
            if exclude {
                let now = owned_by(me);
                if now != ids {
                    match cap.update(&now) {
                        Ok(()) => {
                            eprintln!("[sysaudio] 排除的进程变了：{:?}", pids(&now));
                            ids = now;
                        }
                        Err(e) => eprintln!("[sysaudio] {e}"),
                    }
                }
            }
        }
    }
    drop(cap);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resampler_keeps_48k_and_converts_44k1() {
        let mut r = Resampler::new(48_000.0);
        let mut out = Vec::new();
        r.push(&[0.5, -0.5, 0.25, -0.25], &mut out);
        assert_eq!(out, vec![0.5, -0.5, 0.25, -0.25]);

        // 44.1 kHz 的 1 秒换出来约 48000 帧，值在相邻两点之间
        let mut r = Resampler::new(44_100.0);
        let mut out = Vec::new();
        let input: Vec<f32> = (0..44_100).flat_map(|i| [i as f32, -(i as f32)]).collect();
        for block in input.chunks(441 * 2) {
            r.push(block, &mut out);
        }
        let frames = out.len() / 2;
        assert!((47_990..=48_000).contains(&frames), "{frames}");
        assert!(out.iter().all(|v| v.is_finite()));
        for f in 1..frames {
            assert!(out[f * 2] >= out[(f - 1) * 2], "单调递增");
            assert_eq!(out[f * 2], -out[f * 2 + 1]);
        }
    }

    /// 以前在这些组合上越界崩掉（24 kHz 第一块、96 kHz 奇数块）：各跑 10 秒，帧数对得上
    #[test]
    fn resampler_no_overrun() {
        for (rate, block) in [(24_000.0, 512usize), (24_000.0, 480), (24_000.0, 441), (96_000.0, 441), (96_000.0, 471), (16_000.0, 160), (44_100.0, 471), (88_200.0, 333)] {
            let mut r = Resampler::new(rate);
            let mut out = Vec::new();
            let total = rate as usize * 10;
            let mut fed = 0;
            while fed < total {
                let n = block.min(total - fed);
                let input: Vec<f32> = (0..n).flat_map(|i| { let v = ((fed + i) as f32 * 0.01).sin(); [v, v] }).collect();
                r.push(&input, &mut out);
                fed += n;
            }
            let frames = out.len() / 2;
            // 最后一帧之后的那几个点留给下一块（升采样时最多 48000/rate 个）
            let slack = (OUT_RATE / rate).ceil() as usize + 1;
            assert!(frames.abs_diff(480_000) <= slack, "{rate} Hz / {block}：{frames}");
        }
    }

    /// 真抓一次：afplay 放提示音，看抓到的声音是不是有响度。要在 Mac 上手动跑：
    /// cargo test --lib sysaudio::imp -- --ignored --nocapture（第一次系统会问终端能不能录其他 App 的音频）
    #[test]
    #[ignore]
    fn captures_other_apps() {
        let api = tap_api().expect("要 macOS 14.2+");
        let (tx, rx) = mpsc::sync_channel(200);
        let me = std::process::id() as i32;
        let cap = Capture::open(api, &owned_by(me), true, tx, &DROPS[0]).expect("建立抓取");
        println!("tap 采样率 {}", cap.rate);
        let mut child = std::process::Command::new("afplay").arg("/System/Library/Sounds/Glass.aiff").spawn().expect("afplay");
        let until = Instant::now() + Duration::from_secs(2);
        let (mut frames, mut peak) = (0usize, 0f32);
        while Instant::now() < until {
            if let Ok(b) = rx.recv_timeout(Duration::from_millis(100)) {
                frames += b.len() / 2;
                peak = b.iter().fold(peak, |m, v| m.max(v.abs()));
            }
        }
        let _ = child.wait();
        drop(cap);
        println!("2 秒收到 {frames} 帧，峰值 {peak}");
        assert!(frames > 0, "一帧都没收到");
        assert!(peak > 0.001, "全是静音（多半是没给录音权限）");
    }

    fn play_and_measure(cap_setup: impl FnOnce(u32) -> Option<(Capture, mpsc::Receiver<Vec<f32>>)>) -> (usize, f32) {
        let mut child = std::process::Command::new("afplay").args(["-v", "1", "/System/Library/Sounds/Submarine.aiff"]).spawn().expect("afplay");
        // 等 afplay 在 Core Audio 里登记成进程
        std::thread::sleep(Duration::from_millis(300));
        let Some((cap, rx)) = cap_setup(child.id()) else {
            let _ = child.wait();
            panic!("找不到 afplay 的进程对象");
        };
        let until = Instant::now() + Duration::from_millis(600);
        let (mut frames, mut peak) = (0usize, 0f32);
        while Instant::now() < until {
            if let Ok(b) = rx.recv_timeout(Duration::from_millis(50)) {
                frames += b.len() / 2;
                peak = b.iter().fold(peak, |m, v| m.max(v.abs()));
            }
        }
        drop(cap);
        let _ = child.wait();
        (frames, peak)
    }

    /// 只抓 afplay 有声音；整台电脑但排除 afplay 是静音（排除名单按负责进程算对了）
    #[test]
    #[ignore]
    fn include_and_exclude() {
        let (frames, peak) = play_and_measure(|pid| {
            let ids = owned_by(pid as i32);
            println!("afplay {pid} 的进程对象 {ids:?}");
            if ids.is_empty() {
                return None;
            }
            let (tx, rx) = mpsc::sync_channel(200);
            Some((Capture::open(tap_api().unwrap(), &ids, false, tx, &DROPS[0]).expect("建立抓取"), rx))
        });
        println!("只抓 afplay：{frames} 帧，峰值 {peak}");
        assert!(peak > 0.001, "只抓 afplay 却是静音");

        let (frames, peak) = play_and_measure(|pid| {
            let ids = owned_by(pid as i32);
            if ids.is_empty() {
                return None;
            }
            let (tx, rx) = mpsc::sync_channel(200);
            Some((Capture::open(tap_api().unwrap(), &ids, true, tx, &DROPS[0]).expect("建立抓取"), rx))
        });
        println!("排除 afplay：{frames} 帧，峰值 {peak}");
        assert!(peak < 0.001, "排除了 afplay 还能听到它");
    }

    /// 先排除自己开抓，afplay 出声后再把它加进排除名单（update），之后应该是静音
    #[test]
    #[ignore]
    fn update_exclusion() {
        let (frames, peak) = play_and_measure(|pid| {
            let me = std::process::id() as i32;
            let (tx, rx) = mpsc::sync_channel(200);
            let mut cap = Capture::open(tap_api().unwrap(), &owned_by(me), true, tx, &DROPS[0]).expect("建立抓取");
            let mut ids = owned_by(me);
            let theirs = owned_by(pid as i32);
            if theirs.is_empty() {
                return None;
            }
            ids.extend(theirs);
            cap.update(&ids).expect("更新排除名单");
            // 更新前已经抓到的丢掉
            std::thread::sleep(Duration::from_millis(100));
            while rx.try_recv().is_ok() {}
            Some((cap, rx))
        });
        println!("更新排除后：{frames} 帧，峰值 {peak}");
        assert!(peak < 0.001, "更新排除名单没生效");
    }
}
