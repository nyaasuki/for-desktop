//! 安装内容：要装的文件夹里每个文件，放进一个 zstd 流。
//!
//! 流里一条接一条：
//!
//! ```text
//! u8  种类      1 = 文件和它的字节，2 = 和前面某个文件一模一样，0 = 结束
//! u16 长度      路径的长度，然后是路径（UTF-8，用 "/" 分隔，相对安装文件夹）
//! 种类 1：u64 大小，然后是字节
//! 种类 2：u16 长度和前面那个文件的路径
//! ```
//!
//! 数字都是小端。不记文件夹，读的时候按路径建。打包（`write`）只在打包工具里，用 zstd 的 C 库；
//! 解包（`extract`）用纯 Rust 的 ruzstd，读完核对流里的校验和。

use std::collections::HashSet;
use std::fs::File;
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

const END: u8 = 0;
const FILE: u8 = 1;
const SAME: u8 = 2;

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.into())
}

/// Windows 上不限长度的路径（`\\?\C:\...`）；相对路径按当前文件夹算
pub fn long(path: &Path) -> PathBuf {
    let absolute = std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf());
    let text = absolute.to_string_lossy();
    if cfg!(windows) && !text.starts_with(r"\\") {
        PathBuf::from(format!(r"\\?\{}", text.replace('/', r"\")))
    } else {
        absolute
    }
}

/// 是不是重解析点（符号链接、目录联接）：跟着它走就出了该在的文件夹
pub fn is_reparse(path: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(path) else { return false };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

/// 新建一个文件写，已经有同名的（包括链接）就失败，不会写到别处去
fn create_new(path: &Path) -> io::Result<File> {
    std::fs::OpenOptions::new().write(true).create_new(true).open(path)
}

/// `root` 下的每个文件，用 "/" 分隔的相对路径，先按扩展名再按路径排
pub fn list(root: &Path) -> io::Result<Vec<String>> {
    fn walk(dir: &Path, prefix: &str, files: &mut Vec<String>) -> io::Result<()> {
        for entry in std::fs::read_dir(dir)? {
            let entry = entry?;
            let name = entry.file_name().into_string().map_err(|name| invalid(format!("文件名不是 Unicode：{name:?}")))?;
            let relative = if prefix.is_empty() { name } else { format!("{prefix}/{name}") };
            let kind = entry.file_type()?;
            if kind.is_dir() {
                walk(&entry.path(), &relative, files)?;
            } else if kind.is_file() {
                files.push(relative);
            } else {
                return Err(invalid(format!("既不是文件也不是文件夹：{}", entry.path().display())));
            }
        }
        Ok(())
    }
    let mut files = Vec::new();
    walk(&long(root), "", &mut files)?;
    let extension = |path: &str| Path::new(path).extension().map(|ext| ext.to_string_lossy().to_lowercase()).unwrap_or_default();
    files.sort_by(|a, b| extension(a).cmp(&extension(b)).then_with(|| a.cmp(b)));
    Ok(files)
}

#[cfg(feature = "pack")]
fn write_path(out: &mut impl Write, path: &str) -> io::Result<()> {
    let length = u16::try_from(path.len()).map_err(|_| invalid(format!("路径太长：{path}")))?;
    out.write_all(&length.to_le_bytes())?;
    out.write_all(path.as_bytes())
}

/// [`write`] 打包了什么
#[derive(Debug)]
pub struct Packed {
    /// 每个文件，按流里的顺序：也就是安装清单
    pub files: Vec<String>,
    /// 装好以后占多少字节
    pub bytes: u64,
    /// 压缩前流里存了多少字节（重复的文件只算一次）
    pub stored: u64,
}

/// 把 `root` 下的文件打成安装内容。
/// * `level` - zstd 的压缩档位，1 到 19（ruzstd 读得了的窗口大小以内）
/// * `progress` - 处理了多少字节、一共多少
#[cfg(feature = "pack")]
pub fn write(root: &Path, out: impl Write, level: i32, mut progress: impl FnMut(u64, u64)) -> io::Result<Packed> {
    use sha2::{Digest, Sha256};
    use std::collections::HashMap;

    let digest = |path: &Path| -> io::Result<Vec<u8>> {
        let mut hash = Sha256::new();
        let mut file = BufReader::new(File::open(path)?);
        let mut buffer = vec![0u8; 1 << 16];
        loop {
            let read = file.read(&mut buffer)?;
            if read == 0 {
                break;
            }
            hash.update(&buffer[..read]);
        }
        Ok(hash.finalize().to_vec())
    };

    let root = long(root);
    let files = list(&root)?;
    let at = |file: &str| root.join(file.replace('/', std::path::MAIN_SEPARATOR_STR));
    let sizes = files.iter().map(|file| Ok((file.as_str(), std::fs::metadata(at(file))?.len()))).collect::<io::Result<HashMap<_, _>>>()?;
    let bytes: u64 = sizes.values().sum();

    // 大小一样的文件才可能相同，只给这些算哈希
    let mut by_size: HashMap<u64, usize> = HashMap::new();
    for size in sizes.values() {
        *by_size.entry(*size).or_default() += 1;
    }
    let mut first: HashMap<(u64, Vec<u8>), &str> = HashMap::new();
    let mut same_as: HashMap<&str, &str> = HashMap::new();
    for file in &files {
        let size = sizes[file.as_str()];
        if size == 0 || by_size[&size] < 2 {
            continue;
        }
        match first.entry((size, digest(&at(file))?)) {
            std::collections::hash_map::Entry::Occupied(seen) => { same_as.insert(file, seen.get()); }
            std::collections::hash_map::Entry::Vacant(slot) => { slot.insert(file); }
        }
    }

    let mut encoder = zstd::stream::Encoder::new(out, level.clamp(1, 19))?;
    // 64 MB 的窗口：整个客户端都在里面，又在 ruzstd 允许的 100 MB 以内
    encoder.window_log(26)?;
    encoder.include_checksum(true)?;
    encoder.multithread(std::thread::available_parallelism().map_or(1, |n| n.get() as u32))?;
    let mut done = 0u64;
    let mut stored = 0u64;
    for file in &files {
        let size = sizes[file.as_str()];
        if let Some(earlier) = same_as.get(file.as_str()) {
            encoder.write_all(&[SAME])?;
            write_path(&mut encoder, file)?;
            write_path(&mut encoder, earlier)?;
        } else {
            encoder.write_all(&[FILE])?;
            write_path(&mut encoder, file)?;
            encoder.write_all(&size.to_le_bytes())?;
            let copied = io::copy(&mut File::open(at(file))?, &mut encoder)?;
            if copied != size {
                return Err(invalid(format!("{file} 在打包时变了")));
            }
            stored += size;
        }
        done += size;
        progress(done, bytes);
    }
    encoder.write_all(&[END])?;
    encoder.finish()?.flush()?;
    Ok(Packed { files, bytes, stored })
}

fn read_exact<const N: usize>(input: &mut impl Read) -> io::Result<[u8; N]> {
    let mut bytes = [0u8; N];
    input.read_exact(&mut bytes)?;
    Ok(bytes)
}

/// 流里的路径：只能是安装文件夹里面的相对路径
fn read_path(input: &mut impl Read) -> io::Result<String> {
    let length = u16::from_le_bytes(read_exact(input)?) as usize;
    let mut bytes = vec![0u8; length];
    input.read_exact(&mut bytes)?;
    let path = String::from_utf8(bytes).map_err(|_| invalid("路径不是 UTF-8"))?;
    let safe = !path.is_empty() && path.split('/').all(|name| !name.is_empty() && name != "." && name != ".." && !name.contains(['\\', ':']));
    if safe { Ok(path) } else { Err(invalid(format!("路径跑出了安装文件夹：{path}"))) }
}

/// 把安装内容解到 `dest`（没有就建）。
/// * `progress` - 写了多少字节
pub fn extract(input: impl Read, dest: &Path, mut progress: impl FnMut(u64)) -> io::Result<()> {
    let dest = long(dest);
    std::fs::create_dir_all(&dest)?;
    if is_reparse(&dest) {
        return Err(invalid("解压的位置是个链接"));
    }
    let at = |file: &str| dest.join(file.replace('/', std::path::MAIN_SEPARATOR_STR));
    let decoder = ruzstd::decoding::StreamingDecoder::new(input).map_err(|error| invalid(format!("安装内容坏了：{error}")))?;
    let mut input = BufReader::with_capacity(1 << 20, decoder);
    let mut folders: HashSet<PathBuf> = HashSet::new();
    let mut written = 0u64;
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        let [kind] = read_exact(&mut input)?;
        if kind == END {
            break;
        }
        let path = read_path(&mut input)?;
        let target = at(&path);
        if let Some(folder) = target.parent() {
            if folders.insert(folder.to_path_buf()) {
                // 一级一级建，路上不能有链接（解到一半有人在里面放个目录联接，就写到别处去了）
                let mut at = dest.clone();
                for part in Path::new(&path.replace('/', std::path::MAIN_SEPARATOR_STR)).parent().into_iter().flat_map(Path::components) {
                    at.push(part);
                    match std::fs::create_dir(&at) {
                        Ok(()) => {}
                        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                        Err(error) => return Err(error),
                    }
                    if is_reparse(&at) || !at.is_dir() {
                        return Err(invalid(format!("解压的位置被换成了别的东西：{}", at.display())));
                    }
                }
            }
        }
        match kind {
            FILE => {
                let size = u64::from_le_bytes(read_exact(&mut input)?);
                let mut file = BufWriter::with_capacity(1 << 20, create_new(&target)?);
                let mut left = size;
                while left > 0 {
                    let want = left.min(buffer.len() as u64) as usize;
                    input.read_exact(&mut buffer[..want])?;
                    file.write_all(&buffer[..want])?;
                    left -= want as u64;
                    written += want as u64;
                    progress(written);
                }
                file.flush()?;
            }
            SAME => {
                let earlier = read_path(&mut input)?;
                written += io::copy(&mut File::open(at(&earlier))?, &mut create_new(&target)?)?;
                progress(written);
            }
            other => return Err(invalid(format!("不认识的记录种类：{other}"))),
        }
    }
    // 结束记录后面不该再有东西；读到流的末尾，再核对校验和
    let mut rest = [0u8; 1];
    if input.read(&mut rest)? != 0 {
        return Err(invalid("安装内容结尾后面还有数据"));
    }
    let frame = input.into_inner().into_frame_decoder();
    match (frame.get_checksum_from_data(), frame.get_calculated_checksum()) {
        (Some(stored), Some(computed)) if stored == computed => Ok(()),
        _ => Err(invalid("安装内容的校验和不对（安装程序可能没下载完整）")),
    }
}

#[cfg(all(test, feature = "pack"))]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("stoat-setup-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_folder_comes_back_as_it_was() {
        let (source, dest) = (scratch("source"), scratch("dest"));
        std::fs::create_dir_all(source.join("a/b")).unwrap();
        // 不好压的字节，像程序文件
        let program: Vec<u8> = (0..3_000_000u32).map(|n| (n.wrapping_mul(2_654_435_761) >> 13) as u8).collect();
        std::fs::write(source.join("Stoat.exe"), &program).unwrap();
        std::fs::write(source.join("a/one.js"), "export const one = 1;\n").unwrap();
        std::fs::write(source.join("a/b/two.js"), "export const one = 1;\n").unwrap();
        std::fs::write(source.join("a/b/empty.txt"), "").unwrap();
        std::fs::write(source.join("a/名字.md"), "中文\n").unwrap();

        let mut packed = Vec::new();
        let result = write(&source, &mut packed, 3, |_, _| {}).unwrap();
        assert_eq!(result.files, ["Stoat.exe", "a/b/two.js", "a/one.js", "a/名字.md", "a/b/empty.txt"]);
        assert_eq!(result.bytes, 3_000_000 + 22 + 22 + 7);
        assert_eq!(result.stored, 3_000_000 + 22 + 7, "一样的文件只存一次");

        let mut seen = 0;
        extract(packed.as_slice(), &dest, |written| seen = written).unwrap();
        assert_eq!(seen, result.bytes);
        for file in &result.files {
            assert_eq!(std::fs::read(source.join(file)).unwrap(), std::fs::read(dest.join(file)).unwrap(), "{file}");
        }
        std::fs::remove_dir_all(source).unwrap();
        std::fs::remove_dir_all(dest).unwrap();
    }

    #[test]
    fn a_path_that_leaves_the_folder_is_refused() {
        for path in ["../evil.txt", "a/../../evil.txt", "C:/evil.txt", "/evil.txt", "a\\b.txt", "a//b.txt"] {
            let mut stream = zstd::stream::Encoder::new(Vec::new(), 1).unwrap();
            stream.include_checksum(true).unwrap();
            stream.write_all(&[FILE]).unwrap();
            write_path(&mut stream, path).unwrap();
            stream.write_all(&0u64.to_le_bytes()).unwrap();
            stream.write_all(&[END]).unwrap();
            let packed = stream.finish().unwrap();
            let dest = scratch("refused");
            assert!(extract(packed.as_slice(), &dest, |_| {}).is_err(), "{path}");
            std::fs::remove_dir_all(dest).unwrap();
        }
    }

    #[test]
    fn a_damaged_payload_is_an_error() {
        let source = scratch("damaged-source");
        std::fs::write(source.join("data.bin"), (0..200_000u32).flat_map(|n| n.to_le_bytes()).collect::<Vec<u8>>()).unwrap();
        let mut packed = Vec::new();
        write(&source, &mut packed, 3, |_, _| {}).unwrap();
        let dest = scratch("damaged-dest");
        let _ = std::fs::remove_dir_all(&dest);
        // 中间改一个字节（压缩数据或者校验和对不上）
        let middle = packed.len() / 2;
        packed[middle] ^= 0xff;
        assert!(extract(packed.as_slice(), &dest, |_| {}).is_err());
        packed[middle] ^= 0xff;
        // 最后的校验和改一个字节
        let last = packed.len() - 1;
        packed[last] ^= 0xff;
        assert!(extract(packed.as_slice(), &dest, |_| {}).is_err());
        packed[last] ^= 0xff;
        // 截短
        assert!(extract(&packed[..packed.len() - 20], &dest, |_| {}).is_err());
        // 解到的文件夹每次都是新的（已经有的文件不覆盖）
        assert!(extract(packed.as_slice(), &dest, |_| {}).is_err(), "不覆盖已有的文件");
        std::fs::remove_dir_all(&dest).unwrap();
        assert!(extract(packed.as_slice(), &dest, |_| {}).is_ok());
        std::fs::remove_dir_all(source).unwrap();
        std::fs::remove_dir_all(dest).unwrap();
    }
}
