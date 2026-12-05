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

#[cfg(not(windows))]
fn is_down(_vk: i32) -> bool {
    false
}

/// vk：Windows 虚拟键码。返回这次监听的编号（停的时候用）；`None` 表示这个系统不支持，界面就只在窗口里监听。
#[tauri::command]
pub fn ptt_watch(vk: i32, on_change: Channel<bool>) -> Option<u64> {
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    if !cfg!(windows) || !(1..=0xFE).contains(&vk) {
        return None;
    }
    std::thread::spawn(move || {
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
