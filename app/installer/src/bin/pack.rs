//! 打包工具：把准备好的安装文件夹压缩，接在安装程序后面。
//!
//!   stoat-pack --stub <stoat-setup.exe> --stage <文件夹> --out <Stoat-Setup-x.y.z.exe> --version x.y.z [--level 19]
//!
//! 做完打印一行 JSON（文件数、大小）。`scripts/build.mjs` 调用它。

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufWriter, Seek, Write};
use std::path::PathBuf;

use stoat_setup::container::{Index, Section};
use stoat_setup::payload;

fn main() {
    if let Err(error) = run() {
        eprintln!("stoat-pack: {error}");
        std::process::exit(1);
    }
}

fn io(what: &'static str) -> impl Fn(std::io::Error) -> String {
    move |error| format!("{what}：{error}")
}

fn run() -> Result<(), String> {
    let mut args: HashMap<String, String> = HashMap::new();
    let mut input = std::env::args().skip(1);
    while let Some(name) = input.next() {
        let value = input.next().ok_or_else(|| format!("{name} 后面要有值"))?;
        args.insert(name.trim_start_matches("--").to_string(), value);
    }
    let need = |name: &str| args.get(name).cloned().ok_or_else(|| format!("缺少 --{name}"));
    let (stub, stage, out) = (PathBuf::from(need("stub")?), PathBuf::from(need("stage")?), PathBuf::from(need("out")?));
    let version = need("version")?;
    let level: i32 = args.get("level").map_or(Ok(19), |level| level.parse()).map_err(|_| "--level 不是数字")?;

    let stub_bytes = std::fs::read(&stub).map_err(io("读不了安装程序本体"))?;
    let mut file = BufWriter::with_capacity(1 << 20, File::create(&out).map_err(io("建不了输出文件"))?);
    file.write_all(&stub_bytes).map_err(io("写入失败"))?;
    let stub_length = stub_bytes.len() as u64;

    let mut last = 0;
    let packed = payload::write(&stage, &mut file, level, |done, total| {
        let percent = done * 100 / total.max(1);
        if percent >= last + 10 {
            last = percent;
            eprintln!("  打包 {percent}%");
        }
    })
    .map_err(io("打包失败"))?;
    let end = file.stream_position().map_err(io("写入失败"))?;
    let index = Index {
        version,
        stub: stub_length,
        bytes: packed.bytes,
        files: packed.files,
        sections: vec![Section { name: "app".into(), offset: stub_length, length: end - stub_length }],
    };
    index.write(&mut file).map_err(io("写入失败"))?;
    file.flush().map_err(io("写入失败"))?;
    let size = file.get_ref().metadata().map_err(io("读不回来"))?.len();
    println!("{}", serde_json::json!({ "files": index.files.len(), "bytes": index.bytes, "stored": packed.stored, "app": index.sections[0].length, "stub": stub_length, "installer": size }));
    Ok(())
}
