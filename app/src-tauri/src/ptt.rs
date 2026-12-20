//! 按键说话：后台线程每 15 毫秒查一次那个键是不是按着，变了就通知界面。
//! 用 GetAsyncKeyState 轮询而不是注册全局热键，所以这个键在别的程序里照常能用
//! （比如游戏里按住说话键同时也是游戏的按键）。也支持鼠标侧键。

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use tauri::ipc::Channel;

/// 每次开始监听加一，旧线程发现编号变了就退出
static GENERATION: AtomicU64 = AtomicU64::new(0);

#[cfg(windows)]
fn is_down(vk: i32) -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
    // 最高位是 1 表示现在按着
    unsafe { (GetAsyncKeyState(vk) as u16 & 0x8000) != 0 }
}

#[cfg(target_os = "macos")]
mod mac {
    //! Mac：用 CGEventSourceKeyState / ButtonState 查键盘和鼠标按键现在的状态（同样是轮询，不拦按键）。
    //! 界面那边存的是 Windows 的虚拟键码，这里换成 Mac 的键码（Carbon 的 kVK_*）。
    //! 窗口不在前面时要「输入监控」权限：没有时系统一律报没按下，所以先问，没给就退回只在窗口里监听

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn CGEventSourceKeyState(state: i32, key: u16) -> bool;
        fn CGEventSourceButtonState(state: i32, button: u32) -> bool;
        fn CGEventSourceFlagsState(state: i32) -> u64;
        fn CGPreflightListenEventAccess() -> bool;
        fn CGRequestListenEventAccess() -> bool;
    }

    /// kCGEventSourceStateHIDSystemState：硬件那一层的状态，不管哪个程序在前面
    const HID: i32 = 1;

    pub enum Key {
        Key(u16),
        Mouse(u32),
        /// Shift、Control、Option、Command：键码查不到（实测按住右 Option 时 KeyState 是 0），
        /// 看修饰键标志里分左右的那一位（NX_DEVICE*KEYMASK）
        Modifier(u16, u64),
    }

    /// Windows 虚拟键码 → Mac 键码。Mac 键盘上没有的（Pause、ScrollLock、F21 以上）就是 None
    pub fn map(vk: i32) -> Option<Key> {
        const LETTERS: [u16; 26] = [
            0x00, 0x0B, 0x08, 0x02, 0x0E, 0x03, 0x05, 0x04, 0x22, 0x26, 0x28, 0x25, 0x2E, // A–M
            0x2D, 0x1F, 0x23, 0x0C, 0x0F, 0x01, 0x11, 0x20, 0x09, 0x0D, 0x07, 0x10, 0x06, // N–Z
        ];
        const DIGITS: [u16; 10] = [0x1D, 0x12, 0x13, 0x14, 0x15, 0x17, 0x16, 0x1A, 0x1C, 0x19];
        const PAD: [u16; 10] = [0x52, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5B, 0x5C];
        const F: [u16; 20] = [
            0x7A, 0x78, 0x63, 0x76, 0x60, 0x61, 0x62, 0x64, 0x65, 0x6D, 0x67, 0x6F, // F1–F12
            0x69, 0x6B, 0x71, 0x6A, 0x40, 0x4F, 0x50, 0x5A, // F13–F20
        ];
        let k = match vk {
            0x41..=0x5A => LETTERS[(vk - 0x41) as usize],
            0x30..=0x39 => DIGITS[(vk - 0x30) as usize],
            0x60..=0x69 => PAD[(vk - 0x60) as usize],
            0x70..=0x83 => F[(vk - 0x70) as usize],
            0x04 => return Some(Key::Mouse(2)),
            0x05 => return Some(Key::Mouse(3)),
            0x06 => return Some(Key::Mouse(4)),
            0xC0 => 0x32, // `
            0x20 => 0x31, // 空格
            0x09 => 0x30, // Tab
            0x14 => 0x39, // 大写锁定
            0x0D => 0x24, // 回车
            0x08 => 0x33, // 退格（Mac 上叫 delete）
            0x1B => 0x35, // Esc
            0xA0 => return Some(Key::Modifier(0x38, 0x02)), // 左 Shift
            0xA1 => return Some(Key::Modifier(0x3C, 0x04)), // 右 Shift
            0xA2 => return Some(Key::Modifier(0x3B, 0x01)), // 左 Control
            0xA3 => return Some(Key::Modifier(0x3E, 0x2000)), // 右 Control
            0xA4 => return Some(Key::Modifier(0x3A, 0x20)), // 左 Option
            0xA5 => return Some(Key::Modifier(0x3D, 0x40)), // 右 Option
            0x5B => return Some(Key::Modifier(0x37, 0x08)), // 左 Command
            0x5C => return Some(Key::Modifier(0x36, 0x10)), // 右 Command
            0xBD => 0x1B, // -
            0xBB => 0x18, // =
            0xDB => 0x21, // [
            0xDD => 0x1E, // ]
            0xDC => 0x2A, // \
            0xBA => 0x29, // ;
            0xDE => 0x27, // '
            0xBC => 0x2B, // ,
            0xBE => 0x2F, // .
            0xBF => 0x2C, // /
            0x2D => 0x72, // Insert（Mac 上是 Help）
            0x2E => 0x75, // Delete（Mac 上是 fn+delete）
            0x24 => 0x73, // Home
            0x23 => 0x77, // End
            0x21 => 0x74, // PageUp
            0x22 => 0x79, // PageDown
            0x26 => 0x7E, // ↑
            0x28 => 0x7D, // ↓
            0x25 => 0x7B, // ←
            0x27 => 0x7C, // →
            0x6A => 0x43, // 小键盘 *
            0x6B => 0x45, // 小键盘 +
            0x6D => 0x4E, // 小键盘 -
            0x6E => 0x41, // 小键盘 .
            0x6F => 0x4B, // 小键盘 /
            _ => return None,
        };
        Some(Key::Key(k))
    }

    pub fn is_down(k: &Key) -> bool {
        // SAFETY: 只读查询，参数都是普通整数
        unsafe {
            match *k {
                Key::Key(c) => CGEventSourceKeyState(HID, c),
                Key::Mouse(b) => CGEventSourceButtonState(HID, b),
                Key::Modifier(c, mask) => CGEventSourceKeyState(HID, c) || CGEventSourceFlagsState(HID) & mask != 0,
            }
        }
    }

    /// 有没有「输入监控」权限；没有就请系统问一次（只在第一次弹，之后要用户自己去设置里开）
    pub fn allowed() -> bool {
        // SAFETY: 无参数的系统查询
        unsafe {
            if CGPreflightListenEventAccess() {
                return true;
            }
            CGRequestListenEventAccess()
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
fn is_down(_vk: i32) -> bool {
    false
}

/// vk：Windows 虚拟键码（Mac 上换成 Mac 的键码）。返回这次监听的编号（停的时候用）；
/// `None` 表示这个系统不支持（或 Mac 上没给「输入监控」权限），界面就只在窗口里监听。
#[tauri::command]
pub fn ptt_watch(vk: i32, on_change: Channel<bool>) -> Option<u64> {
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    if !(1..=0xFE).contains(&vk) {
        return None;
    }
    #[cfg(target_os = "macos")]
    let key = {
        let key = mac::map(vk)?;
        if !mac::allowed() {
            eprintln!("[ptt] 没有「输入监控」权限，只在窗口里监听");
            return None;
        }
        key
    };
    #[cfg(not(any(windows, target_os = "macos")))]
    return None;
    #[allow(unreachable_code)]
    std::thread::spawn(move || {
        #[cfg(target_os = "macos")]
        let is_down = |_| mac::is_down(&key);
        let mut down = false;
        while GENERATION.load(Ordering::SeqCst) == generation {
            let now = is_down(vk);
            if now != down {
                down = now;
                // 界面关了（通道失效）就停
                if on_change.send(now).is_err() {
                    break;
                }
            }
            std::thread::sleep(Duration::from_millis(15));
        }
    });
    Some(generation)
}

/// 停掉编号为 `id` 的监听；它已经被新的监听换掉了就什么都不做（迟到的停止不会停掉新的）
#[tauri::command]
pub fn ptt_stop(id: Option<u64>) {
    match id {
        Some(id) => {
            let _ = GENERATION.compare_exchange(id, id + 1, Ordering::SeqCst, Ordering::SeqCst);
        }
        None => {
            GENERATION.fetch_add(1, Ordering::SeqCst);
        }
    }
}
