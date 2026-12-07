//! 窗口按 Z 序，显示器按主屏优先、桌面位置排序。跨线程只传句柄的数值，使用时再核对。

use super::{
    chain::{Alive, Top, Win},
    Source,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{codecs::png::PngEncoder, ExtendedColorType, ImageEncoder};
use std::{collections::HashMap, ffi::c_void, mem::size_of, path::Path, ptr};
use windows::{
    core::{w, BOOL, PCWSTR},
    Win32::{
        Foundation::{HWND, LPARAM, RECT},
        Graphics::{
            Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS},
            Gdi::*,
        },
        Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW},
        UI::{HiDpi::*, WindowsAndMessaging::*},
    },
};

#[derive(Clone, Copy)]
pub(super) enum Target {
    Window { handle: isize, pid: u32 },
    Screen { handle: isize, device: [u16; 32] },
}

#[derive(PartialEq, Eq)]
pub(super) enum Status {
    Ready,
    Minimized,
    Closed,
}

impl Target {
    pub(super) fn status(self) -> Status {
        match self {
            Self::Window { handle, pid } => {
                let hwnd = HWND(handle as *mut c_void);
                // SAFETY: 窗口句柄只作为 Win32 参数传入，失效时查询会失败。
                unsafe {
                    if !IsWindow(Some(hwnd)).as_bool() || window_pid(hwnd) != pid {
                        Status::Closed
                    } else if IsIconic(hwnd).as_bool() {
                        Status::Minimized
                    } else {
                        Status::Ready
                    }
                }
            }
            Self::Screen { handle, device } => {
                if monitor_info(HMONITOR(handle as *mut c_void)).is_some_and(|info| info.szDevice == device) {
                    Status::Ready
                } else {
                    Status::Closed
                }
            }
        }
    }
}

pub(super) fn resolve(id: &str) -> Option<Target> {
    let (kind, value) = id.split_once(':')?;
    match kind {
        "window" => {
            let handle = value.parse::<isize>().ok()?;
            let (_, pid, _) = window_info(HWND(handle as *mut c_void))?;
            Some(Target::Window { handle, pid })
        }
        "screen" => {
            let (handle, info) = *monitors().get(value.parse::<usize>().ok()?)?;
            Some(Target::Screen {
                handle: handle.0 as isize,
                device: info.szDevice,
            })
        }
        _ => None,
    }
}

struct PhysicalPixels {
    previous: DPI_AWARENESS_CONTEXT,
}

impl PhysicalPixels {
    fn enter() -> Self {
        // SAFETY: 只改当前枚举线程的 DPI 上下文，退出时恢复。
        let previous = unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        Self { previous }
    }
}

impl Drop for PhysicalPixels {
    fn drop(&mut self) {
        if !self.previous.0.is_null() {
            // SAFETY: 使用同一线程上进入时返回的有效上下文。
            unsafe { SetThreadDpiAwarenessContext(self.previous) };
        }
    }
}

pub(super) fn list() -> Vec<Source> {
    let _dpi = PhysicalPixels::enter();
    let mut windows = Vec::<HWND>::new();
    // SAFETY: EnumWindows 同步调用回调，期间 windows 保持可写。
    let _ = unsafe { EnumWindows(Some(collect_window), LPARAM((&mut windows as *mut Vec<HWND>) as isize)) };
    let mut apps = HashMap::new();
    let mut sources = Vec::new();
    for hwnd in windows {
        let Some((title, pid, cls)) = window_info(hwnd) else {
            continue;
        };
        let Some(rect) = window_rect(hwnd) else { continue };
        let (width, height) = dimensions(rect);
        if width == 0 || height == 0 {
            continue;
        }
        let (app, icon, exe) = apps.entry(pid).or_insert_with(|| app_info(pid));
        sources.push(Source {
            id: format!("window:{}", hwnd.0 as isize),
            kind: "window",
            title,
            app: app.clone(),
            pid: Some(pid),
            icon: icon.clone(),
            exe: exe.clone(),
            cls: Some(cls),
            width,
            height,
            x: rect.left,
            y: rect.top,
            primary: false,
        });
    }
    for (index, (_, info)) in monitors().into_iter().enumerate() {
        let rect = info.monitorInfo.rcMonitor;
        let (width, height) = dimensions(rect);
        sources.push(Source {
            id: format!("screen:{index}"),
            kind: "screen",
            title: format!("屏幕 {}", index + 1),
            app: None,
            pid: None,
            icon: None,
            exe: None,
            cls: None,
            width,
            height,
            x: rect.left,
            y: rect.top,
            primary: primary(&info),
        });
    }
    sources
}

fn dimensions(rect: RECT) -> (u32, u32) {
    (
        rect.right.saturating_sub(rect.left).max(0) as u32,
        rect.bottom.saturating_sub(rect.top).max(0) as u32,
    )
}

unsafe extern "system" fn collect_window(hwnd: HWND, data: LPARAM) -> BOOL {
    // SAFETY: data 指向枚举调用方借出的 Vec，仅在同步回调期间使用。
    unsafe { &mut *(data.0 as *mut Vec<HWND>) }.push(hwnd);
    BOOL(1)
}

fn window_pid(hwnd: HWND) -> u32 {
    let mut pid = 0;
    // SAFETY: pid 是可写的输出，失效窗口会返回 0。
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    pid
}

/// 能共享的顶层窗口：标题、进程、窗口类名。不可见、有主人的（对话框）、工具窗口、在别的虚拟桌面上的、桌面和任务栏、Stoat 自己的都不算
fn window_info(hwnd: HWND) -> Option<(String, u32, String)> {
    // SAFETY: 查询只借用窗口句柄，输出写进本地变量和指定长度的缓冲区。
    unsafe {
        if !IsWindowVisible(hwnd).as_bool()
            || hwnd == GetShellWindow()
            || GetWindow(hwnd, GW_OWNER).is_ok()
            || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0
        {
            return None;
        }
        let pid = window_pid(hwnd);
        if pid == 0 || pid == std::process::id() {
            return None;
        }
        let mut cloaked = 0u32;
        let _ = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            ptr::from_mut(&mut cloaked).cast(),
            size_of::<u32>() as u32,
        );
        if cloaked != 0 {
            return None;
        }
        let mut class = [0u16; 256];
        let count = GetClassNameW(hwnd, &mut class).max(0) as usize;
        let cls = String::from_utf16_lossy(&class[..count]);
        if matches!(cls.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
            return None;
        }
        // InternalGetWindowText 直接读系统记着的标题，不给窗口发消息：
        // GetWindowTextLength / GetWindowText 会发 WM_GETTEXTLENGTH，别的程序卡死（未响应）时会跟着卡住，
        // 多窗口顺序切换每 500 ms 在抓取线程上扫一次，卡住就是直播画面跟着停
        let mut title = [0u16; 512];
        let count = InternalGetWindowText(hwnd, &mut title).max(0) as usize;
        let title = String::from_utf16_lossy(&title[..count.min(title.len())]);
        (!title.trim().is_empty()).then_some((title, pid, cls))
    }
}

/* ---------- 多窗口顺序切换：每 500 ms 扫一次（见 chain.rs） ---------- */

/// 程序完整路径，小写（认「同一个程序」用）
pub(super) fn exe_of(pid: u32) -> Option<String> {
    crate::procs::full_path(pid).map(|path| path.to_lowercase())
}

/// 所有顶层窗口（含不可见的，记「第一次可见」的时间用），和其中能共享的（Z 序从上到下）。
/// exes：进程 → 程序路径的缓存，扫完清掉已经没有窗口的进程
pub(super) fn scan(exes: &mut HashMap<u32, Option<String>>) -> (Vec<Top>, Vec<Win>) {
    let mut windows = Vec::<HWND>::new();
    // SAFETY: EnumWindows 同步调用回调，期间 windows 保持可写。
    let _ = unsafe { EnumWindows(Some(collect_window), LPARAM((&mut windows as *mut Vec<HWND>) as isize)) };
    // SAFETY: 句柄只作为 Win32 参数传入，失效时查询会失败。
    let all: Vec<Top> = windows
        .iter()
        .map(|&hwnd| (hwnd.0 as isize, window_pid(hwnd), unsafe { IsWindowVisible(hwnd) }.as_bool()))
        .collect();
    let mut wins = Vec::new();
    for &hwnd in &windows {
        let Some((title, pid, cls)) = window_info(hwnd) else { continue };
        if window_rect(hwnd).map_or(true, |rect| dimensions(rect).0 == 0 || dimensions(rect).1 == 0) {
            continue;
        }
        let exe = exes.entry(pid).or_insert_with(|| exe_of(pid)).clone();
        // SAFETY: 同上
        let minimized = unsafe { IsIconic(hwnd) }.as_bool();
        wins.push(Win { hwnd: hwnd.0 as isize, pid, exe, cls, title, minimized });
    }
    let pids: std::collections::HashSet<u32> = all.iter().map(|&(_, pid, _)| pid).collect();
    exes.retain(|pid, _| pids.contains(pid));
    (all, wins)
}

/// 绑着的窗口还在不在：句柄失效或者换了进程 = 关了；不可见（藏到托盘）= Hidden；
/// 最小化、在别的虚拟桌面上（cloaked）都还算可见，和单窗口共享时一样定格不算关（最小化的另外标出来，不当换过去的目标）
pub(super) fn alive(handle: isize, pid: u32) -> Alive {
    let hwnd = HWND(handle as *mut c_void);
    // SAFETY: 窗口句柄只作为 Win32 参数传入，失效时查询会失败。
    unsafe {
        if !IsWindow(Some(hwnd)).as_bool() || window_pid(hwnd) != pid {
            Alive::Gone
        } else if !IsWindowVisible(hwnd).as_bool() {
            Alive::Hidden
        } else if IsIconic(hwnd).as_bool() {
            Alive::Minimized
        } else {
            Alive::Shown
        }
    }
}

fn window_rect(hwnd: HWND) -> Option<RECT> {
    let mut rect = RECT::default();
    // SAFETY: hwnd 只用于查询，输出结构有足够的大小并在调用期间保持可写。
    unsafe {
        if IsIconic(hwnd).as_bool() {
            // 最小化以后 GetWindowRect 会给出图标坐标，用恢复位置换算回桌面坐标。
            let mut placement = WINDOWPLACEMENT {
                length: size_of::<WINDOWPLACEMENT>() as u32,
                ..Default::default()
            };
            GetWindowPlacement(hwnd, &mut placement).ok()?;
            rect = placement.rcNormalPosition;
            let info = monitor_info(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST))?.monitorInfo;
            let dx = info.rcWork.left - info.rcMonitor.left;
            let dy = info.rcWork.top - info.rcMonitor.top;
            rect.left += dx;
            rect.right += dx;
            rect.top += dy;
            rect.bottom += dy;
        } else if DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            ptr::from_mut(&mut rect).cast(),
            size_of::<RECT>() as u32,
        )
        .is_err()
        {
            GetWindowRect(hwnd, &mut rect).ok()?;
        }
    }
    Some(rect)
}

fn monitor_info(handle: HMONITOR) -> Option<MONITORINFOEXW> {
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
    // SAFETY: cbSize 声明了可写的 MONITORINFOEXW，首字段是 MONITORINFO。
    unsafe { GetMonitorInfoW(handle, ptr::from_mut(&mut info).cast()) }
        .as_bool()
        .then_some(info)
}

fn primary(info: &MONITORINFOEXW) -> bool {
    info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0
}

fn monitors() -> Vec<(HMONITOR, MONITORINFOEXW)> {
    let mut monitors = Vec::<(HMONITOR, MONITORINFOEXW)>::new();
    // SAFETY: EnumDisplayMonitors 同步调用回调，期间 monitors 保持可写。
    let _ = unsafe {
        EnumDisplayMonitors(
            None,
            None,
            Some(collect_monitor),
            LPARAM((&mut monitors as *mut Vec<_>) as isize),
        )
    };
    monitors.sort_by_key(|(_, info)| {
        (
            !primary(info),
            info.monitorInfo.rcMonitor.left,
            info.monitorInfo.rcMonitor.top,
            info.szDevice,
        )
    });
    monitors
}

unsafe extern "system" fn collect_monitor(handle: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
    if let Some(info) = monitor_info(handle) {
        // SAFETY: data 指向枚举调用方借出的 Vec，仅在同步回调期间使用。
        unsafe { &mut *(data.0 as *mut Vec<(HMONITOR, MONITORINFOEXW)>) }.push((handle, info));
    }
    BOOL(1)
}

/// 程序名、图标、完整路径（小写）
fn app_info(pid: u32) -> (Option<String>, Option<String>, Option<String>) {
    let Some(path) = crate::procs::full_path(pid) else {
        return (None, None, None);
    };
    let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
    let name = file_description(PCWSTR(wide.as_ptr()))
        .or_else(|| Path::new(&path).file_stem().map(|s| s.to_string_lossy().into_owned()));
    (name, app_icon(&wide, 32), Some(path.to_lowercase()))
}

/// 程序的说明文字（版本信息里的 FileDescription，比如「Google Chrome」）。背景音乐来源列表也用
pub(crate) fn describe(path: &str) -> Option<String> {
    let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
    file_description(PCWSTR(wide.as_ptr())).map(|s| s.trim().to_owned())
}

/// 程序图标，size×size 的 PNG data URL。背景音乐来源列表也用
pub(crate) fn icon_of(path: &str, size: u32) -> Option<String> {
    let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
    app_icon(&wide, size)
}

fn file_description(path: PCWSTR) -> Option<String> {
    // SAFETY: path 指向调用方持有的以 NUL 结尾的路径。
    let size = unsafe { GetFileVersionInfoSizeW(path, None) };
    if size == 0 {
        return None;
    }
    let mut data = vec![0u8; size as usize];
    // SAFETY: data 提供了查询返回的全部可写空间，path 仍然有效。
    unsafe { GetFileVersionInfoW(path, None, size, data.as_mut_ptr().cast()) }.ok()?;
    let translations = version_value(&data, w!("\\VarFileInfo\\Translation"), 1).unwrap_or_default();
    let locales = translations
        .chunks_exact(4)
        .map(|p| (u16::from_le_bytes([p[0], p[1]]), u16::from_le_bytes([p[2], p[3]])));
    for (language, page) in locales.chain([(0x0409, 1200), (0x0409, 1252)]) {
        let key: Vec<u16> = format!("\\StringFileInfo\\{language:04x}{page:04x}\\FileDescription")
            .encode_utf16()
            .chain(Some(0))
            .collect();
        if let Some(value) = version_value(&data, PCWSTR(key.as_ptr()), 2) {
            let words: Vec<u16> = value
                .chunks_exact(2)
                .map(|p| u16::from_le_bytes([p[0], p[1]]))
                .take_while(|&c| c != 0)
                .collect();
            let text = String::from_utf16_lossy(&words);
            if !text.trim().is_empty() {
                return Some(text);
            }
        }
    }
    None
}

fn version_value(data: &[u8], key: PCWSTR, unit: usize) -> Option<&[u8]> {
    let (mut value, mut len) = (ptr::null_mut(), 0u32);
    // SAFETY: data 是 GetFileVersionInfoW 填充的版本块，key 以 NUL 结尾，两个输出均可写。
    if !unsafe { VerQueryValueW(data.as_ptr().cast(), key, &mut value, &mut len) }.as_bool() {
        return None;
    }
    let offset = (value as usize).checked_sub(data.as_ptr() as usize)?;
    data.get(offset..offset.checked_add((len as usize).checked_mul(unit)?)?)
}

fn app_icon(path: &[u16], size: u32) -> Option<String> {
    let mut filename = [0u16; 260];
    filename.get_mut(..path.len())?.copy_from_slice(path);
    let mut icons = [HICON::default()];
    // SAFETY: 路径以 NUL 结尾，提供了一个可写的图标槽位。
    unsafe { PrivateExtractIconsW(&filename, 0, size as i32, size as i32, Some(&mut icons), None, 0) };
    let icon = icons[0];
    if icon.is_invalid() {
        return None;
    }
    let rgba = icon_pixels(icon, size);
    // SAFETY: PrivateExtractIconsW 交给调用方销毁的图标，绘制已经结束。
    let _ = unsafe { DestroyIcon(icon) };
    let mut png = Vec::new();
    PngEncoder::new(&mut png)
        .write_image(&rgba?, size, size, ExtendedColorType::Rgba8)
        .ok()?;
    Some(format!("data:image/png;base64,{}", STANDARD.encode(png)))
}

fn icon_pixels(icon: HICON, size: u32) -> Option<Vec<u8>> {
    let bytes = (size * size * 4) as usize;
    let side = size as i32;
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: side,
            biHeight: -side,
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bits = ptr::null_mut();
    // SAFETY: 创建 size×size BGRA DIB，选入本地 DC。每次读像素前 GdiFlush 完成绘制，最后恢复 DC 再释放。
    unsafe {
        let dc = CreateCompatibleDC(None);
        if dc.is_invalid() {
            return None;
        }
        let pixels = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0)
            .ok()
            .and_then(|bmp| {
                let old = SelectObject(dc, bmp.into());
                let rgba = (!old.is_invalid() && !bits.is_null())
                    .then(|| {
                        let bits = bits.cast::<u8>();
                        // 黑、白底各画一次，旧式 AND 掩码图标也能还原透明度。
                        bits.write_bytes(0, bytes);
                        DrawIconEx(dc, 0, 0, icon, side, side, 0, None, DI_NORMAL).ok()?;
                        GdiFlush().ok().ok()?;
                        let black = std::slice::from_raw_parts(bits, bytes).to_vec();
                        bits.write_bytes(255, bytes);
                        DrawIconEx(dc, 0, 0, icon, side, side, 0, None, DI_NORMAL).ok()?;
                        GdiFlush().ok().ok()?;
                        let white = std::slice::from_raw_parts(bits, bytes);
                        let mut out = Vec::with_capacity(bytes);
                        for (b, w) in black.chunks_exact(4).zip(white.chunks_exact(4)) {
                            let alpha = 255 - w[1].saturating_sub(b[1]);
                            for channel in [b[2], b[1], b[0]] {
                                let straight = (u16::from(channel) * 255).checked_div(u16::from(alpha)).unwrap_or(0);
                                out.push(straight.min(255) as u8);
                            }
                            out.push(alpha);
                        }
                        Some(out)
                    })
                    .flatten();
                if !old.is_invalid() {
                    SelectObject(dc, old);
                }
                let _ = DeleteObject(bmp.into());
                rgba
            });
        let _ = DeleteDC(dc);
        pixels
    }
}
