/// Windows「隐私和安全性 → 麦克风」里的开关。通话里开麦克风被拒绝（NotAllowedError）时，
/// 界面用它判断到底是不是 Windows 没给权限，不是的话就别叫用户去 Windows 设置里找了。
///
/// 三个开关任意一个是 Deny 都算被挡住：
/// - HKLM ...\ConsentStore\microphone：「麦克风访问权限」（整台电脑）
/// - HKCU ...\ConsentStore\microphone：「允许应用访问麦克风」
/// - HKCU ...\ConsentStore\microphone\NonPackaged：「允许桌面应用访问麦克风」
///
/// 返回 "deny" / "allow"；读不到（老系统、不是 Windows）是 "unknown"
#[tauri::command]
pub fn mic_privacy() -> &'static str {
    imp::mic_privacy()
}

#[cfg(windows)]
mod imp {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};

    const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }

    /// 读一个开关的 Value（"Allow" / "Deny"）；没有这个键或值就是 None
    fn read(root: HKEY, key: &str) -> Option<String> {
        let (key, value) = (wide(key), wide("Value"));
        let mut buf = [0u16; 32];
        let mut size = (buf.len() * 2) as u32;
        let ok = unsafe {
            RegGetValueW(root, key.as_ptr(), value.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size)
        };
        if ok != ERROR_SUCCESS {
            return None;
        }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..len]))
    }

    pub fn mic_privacy() -> &'static str {
        let nonpackaged = format!(r"{KEY}\NonPackaged");
        let values = [read(HKEY_LOCAL_MACHINE, KEY), read(HKEY_CURRENT_USER, KEY), read(HKEY_CURRENT_USER, &nonpackaged)];
        if values.iter().flatten().any(|v| v.eq_ignore_ascii_case("Deny")) {
            "deny"
        } else if values.iter().any(Option::is_some) {
            "allow"
        } else {
            "unknown"
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn mic_privacy() -> &'static str {
        "unknown"
    }
}
