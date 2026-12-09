//! 安装程序的图标（客户端自己的）和 Windows 清单：以启动它的用户身份运行（只有卸旧的 MSI 版那一步要管理员），
//! 按屏幕缩放清晰显示，允许长路径。资源只在 Windows 上编（别的系统上只检查代码能不能编译）。

const MANIFEST: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
    </application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>
      <longPathAware xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">true</longPathAware>
    </windowsSettings>
  </application>
  <dependency>
    <dependentAssembly>
      <assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/>
    </dependentAssembly>
  </dependency>
</assembly>
"#;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    // WebView2 常青引导程序：scripts/build.mjs 下载好、验过签名后用这个环境变量指过来，编进安装程序（main.rs 的 BOOTSTRAPPER）
    println!("cargo:rustc-check-cfg=cfg(webview2_bootstrapper)");
    println!("cargo:rerun-if-env-changed=STOAT_WEBVIEW2_BOOTSTRAPPER");
    if let Some(path) = std::env::var_os("STOAT_WEBVIEW2_BOOTSTRAPPER").filter(|path| !path.is_empty()) {
        let path = std::path::PathBuf::from(path);
        if !path.is_file() {
            panic!("STOAT_WEBVIEW2_BOOTSTRAPPER 指的 {} 不存在", path.display());
        }
        println!("cargo:rerun-if-changed={}", path.display());
        println!("cargo:rustc-cfg=webview2_bootstrapper");
        println!("cargo:rustc-env=STOAT_WEBVIEW2_BOOTSTRAPPER={}", path.display());
    }
    println!("cargo:rerun-if-changed=../src-tauri/icons/icon.ico");
    let target_windows = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows");
    if target_windows && cfg!(windows) {
        let mut resource = winresource::WindowsResource::new();
        resource.set_icon("../src-tauri/icons/icon.ico");
        resource.set_manifest(MANIFEST);
        resource.set("ProductName", "Stoat");
        resource.set("FileDescription", "Stoat 安装程序");
        resource.set("CompanyName", "nyaasuki");
        resource.compile().expect("安装程序的资源");
    }
}
