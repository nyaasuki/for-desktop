//! 附件下载：直接存到「下载」文件夹，进度通过 Channel 推给界面。
//! 在 Rust 里下，不受网页跨域限制，也不会弹出浏览器。

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::io::AsyncWriteExt;

#[derive(Default)]
pub struct Downloads {
    /// 正在下的任务，值是取消标记
    running: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// 这次运行里下好的文件。只允许打开、定位这些，网页不能借这两个命令打开任意路径
    done: Mutex<HashSet<PathBuf>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    received: u64,
    total: Option<u64>,
}

/// 文件名里去掉 Windows 不允许的字符，空了就叫 download
fn safe_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() { '_' } else { c })
        .collect();
    let cleaned = cleaned.trim().trim_end_matches(['.', ' ']).to_string();
    let reserved = ["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "LPT1", "LPT2", "LPT3"];
    let stem = cleaned.split('.').next().unwrap_or("").to_ascii_uppercase();
    if cleaned.is_empty() || reserved.contains(&stem.as_str()) {
        format!("download{}", if cleaned.is_empty() { String::new() } else { format!("_{cleaned}") })
    } else {
        cleaned
    }
}

/// 重名时变成「名字 (1).扩展名」
fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    (1..)
        .map(|n| dir.join(format!("{stem} ({n}){ext}")))
        .find(|p| !p.exists())
        .expect("总能找到不重名的文件名")
}

#[tauri::command]
pub async fn download_start(
    app: AppHandle,
    state: State<'_, Downloads>,
    id: String,
    url: String,
    name: String,
    on_progress: Channel<Progress>,
) -> Result<String, String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("只能下载网络上的文件".into());
    }
    let dir = app.path().download_dir().map_err(|e| format!("找不到下载文件夹：{e}"))?;
    let cancel = Arc::new(AtomicBool::new(false));
    state.running.lock().unwrap().insert(id.clone(), cancel.clone());
    let result = fetch(&url, &dir, &safe_name(&name), &cancel, &on_progress).await;
    state.running.lock().unwrap().remove(&id);
    let path = result?;
    state.done.lock().unwrap().insert(path.clone());
    Ok(path.to_string_lossy().into_owned())
}

/// 等到被取消为止（每 150 毫秒看一眼标记），和网络等待一起 select，取消时不用等下一块数据
async fn cancelled(cancel: &AtomicBool) {
    while !cancel.load(Ordering::Relaxed) {
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    }
}

/// 下好的临时文件放到最终名字上，不盖掉已有的文件：硬链接遇到同名会失败，失败就换个名字再来
fn commit(part: &Path, dir: &Path, name: &str) -> Result<PathBuf, String> {
    for _ in 0..50 {
        let target = unique_path(dir, name);
        match std::fs::hard_link(part, &target) {
            Ok(()) => {
                let _ = std::fs::remove_file(part);
                return Ok(target);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            // 不支持硬链接的盘（FAT、网络盘）：退回改名，改名前刚挑过不重名的
            Err(_) => return std::fs::rename(part, &target).map(|_| target).map_err(|e| format!("保存失败：{e}")),
        }
    }
    Err("保存失败：同名文件太多".into())
}

async fn fetch(url: &str, dir: &Path, name: &str, cancel: &AtomicBool, progress: &Channel<Progress>) -> Result<PathBuf, String> {
    let mut res = tokio::select! {
        r = reqwest::get(url) => r.map_err(|e| format!("连不上服务器：{e}"))?,
        _ = cancelled(cancel) => return Err("已取消".into()),
    };
    if !res.status().is_success() {
        return Err(format!("服务器返回 {}", res.status().as_u16()));
    }
    let total = res.content_length();
    // 先写到一个这次独有的临时文件（新建，不覆盖任何已有文件），下完再放到最终名字上，下到一半的文件不会冒充完整文件
    let (part, mut file) = {
        let mut n = 0u32;
        loop {
            let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
            let p = dir.join(format!(".{}.{nonce:x}{n}.part", name.chars().take(40).collect::<String>()));
            match tokio::fs::OpenOptions::new().write(true).create_new(true).open(&p).await {
                Ok(f) => break (p, f),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && n < 20 => n += 1,
                Err(e) => return Err(format!("没法写入下载文件夹：{e}")),
            }
        }
    };
    let mut received: u64 = 0;
    let mut last_sent: u64 = 0;
    let _ = progress.send(Progress { received, total });
    let outcome: Result<(), String> = async {
        loop {
            let chunk = tokio::select! {
                r = res.chunk() => r.map_err(|e| format!("下载中断：{e}"))?,
                _ = cancelled(cancel) => return Err("已取消".into()),
            };
            let Some(chunk) = chunk else { break };
            file.write_all(&chunk).await.map_err(|e| format!("写文件失败：{e}"))?;
            received += chunk.len() as u64;
            // 大约每 256 KB 报一次进度，别把界面刷爆
            if received - last_sent >= 256 * 1024 {
                last_sent = received;
                let _ = progress.send(Progress { received, total });
            }
        }
        file.flush().await.map_err(|e| format!("写文件失败：{e}"))?;
        if cancel.load(Ordering::Relaxed) {
            return Err("已取消".into());
        }
        Ok(())
    }
    .await;
    drop(file);
    if let Err(e) = outcome {
        let _ = tokio::fs::remove_file(&part).await;
        return Err(e);
    }
    let target = commit(&part, dir, name).inspect_err(|_| {
        let _ = std::fs::remove_file(&part);
    })?;
    let _ = progress.send(Progress { received, total: Some(received) });
    Ok(target)
}

#[tauri::command]
pub fn download_cancel(state: State<'_, Downloads>, id: String) {
    if let Some(flag) = state.running.lock().unwrap().get(&id) {
        flag.store(true, Ordering::Relaxed);
    }
}

fn known(state: &Downloads, path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    if !state.done.lock().unwrap().contains(&p) {
        return Err("只能打开这次下载的文件".into());
    }
    if !p.exists() {
        return Err("文件已经被移走或删除了".into());
    }
    Ok(p)
}

#[tauri::command]
pub fn download_open(state: State<'_, Downloads>, path: String) -> Result<(), String> {
    let p = known(&state, &path)?;
    tauri_plugin_opener::open_path(p, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn download_reveal(state: State<'_, Downloads>, path: String) -> Result<(), String> {
    let p = known(&state, &path)?;
    tauri_plugin_opener::reveal_item_in_dir(p).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(safe_name("a/b:c?.txt"), "a_b_c_.txt");
        assert_eq!(safe_name("  "), "download");
        assert_eq!(safe_name("con.txt"), "download_con.txt");
        assert_eq!(safe_name("报告.pdf."), "报告.pdf");
    }

    #[test]
    fn dedupe() {
        let dir = std::env::temp_dir().join(format!("stoat-dl-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.txt"), "x").unwrap();
        std::fs::write(dir.join("a (1).txt"), "x").unwrap();
        assert_eq!(unique_path(&dir, "a.txt"), dir.join("a (2).txt"));
        assert_eq!(unique_path(&dir, "b"), dir.join("b"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
