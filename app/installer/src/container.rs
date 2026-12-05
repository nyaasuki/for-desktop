//! 安装内容怎么附在安装程序后面：
//!
//! ```text
//! 程序本身               `stub` 字节：单独运行就是卸载程序
//! "app" 段               安装内容（payload.rs）
//! 索引                   JSON
//! u64 索引的长度
//! MAGIC
//! ```
//!
//! Windows 运行程序时不看文件末尾多出来的字节。

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom, Write};

use serde::{Deserialize, Serialize};

/// 带着安装内容的安装程序，最后 8 个字节是这个。
pub const MAGIC: &[u8; 8] = b"STOATSU\x01";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Section {
    pub name: String,
    pub offset: u64,
    pub length: u64,
}

/// 安装程序带着什么。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Index {
    /// 客户端的版本
    pub version: String,
    /// 第一段之前的程序长度
    pub stub: u64,
    /// 装好以后占多少字节
    pub bytes: u64,
    /// 装进去的每个文件，相对安装文件夹
    pub files: Vec<String>,
    pub sections: Vec<Section>,
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

impl Index {
    /// 写索引和结尾（各段已经写好了）
    pub fn write(&self, out: &mut impl Write) -> io::Result<()> {
        let bytes = serde_json::to_vec(self).map_err(io::Error::other)?;
        out.write_all(&bytes)?;
        out.write_all(&(bytes.len() as u64).to_le_bytes())?;
        out.write_all(MAGIC)
    }

    /// 读一个程序文件的索引；什么都没带（卸载程序）就是 `None`
    pub fn read(file: &mut File) -> io::Result<Option<Self>> {
        let size = file.metadata()?.len();
        if size < 16 {
            return Ok(None);
        }
        let mut tail = [0u8; 16];
        file.seek(SeekFrom::Start(size - 16))?;
        file.read_exact(&mut tail)?;
        if &tail[8..] != MAGIC {
            return Ok(None);
        }
        let damaged = || invalid("安装程序的索引坏了");
        let length = u64::from_le_bytes(tail[..8].try_into().unwrap());
        if length > 64 << 20 {
            return Err(damaged());
        }
        let start = (size - 16).checked_sub(length).ok_or_else(damaged)?;
        file.seek(SeekFrom::Start(start))?;
        let mut bytes = vec![0u8; length as usize];
        file.read_exact(&mut bytes)?;
        let index: Index = serde_json::from_slice(&bytes).map_err(|_| damaged())?;
        if index.stub > start || index.sections.iter().any(|section| section.offset < index.stub || section.offset.checked_add(section.length).is_none_or(|end| end > start)) {
            return Err(damaged());
        }
        Ok(Some(index))
    }

    /// 读某一段的字节
    pub fn open(&self, file: &File, name: &str) -> io::Result<Option<io::Take<File>>> {
        let Some(section) = self.sections.iter().find(|section| section.name == name) else { return Ok(None) };
        let mut file = file.try_clone()?;
        file.seek(SeekFrom::Start(section.offset))?;
        Ok(Some(file.take(section.length)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sections_are_found_again_and_a_plain_program_carries_nothing() {
        let path = std::env::temp_dir().join(format!("stoat-setup-container-{}.bin", std::process::id()));
        std::fs::write(&path, b"a plain program").unwrap();
        assert_eq!(Index::read(&mut File::open(&path).unwrap()).unwrap(), None);

        let mut file = File::create(&path).unwrap();
        file.write_all(b"STUB").unwrap();
        file.write_all(b"app bytes").unwrap();
        let index = Index { version: "0.2.0".into(), stub: 4, bytes: 9, files: vec!["Stoat.exe".into()], sections: vec![Section { name: "app".into(), offset: 4, length: 9 }] };
        index.write(&mut file).unwrap();
        drop(file);

        let mut file = File::open(&path).unwrap();
        let read = Index::read(&mut file).unwrap().unwrap();
        assert_eq!(read, index);
        let mut text = String::new();
        read.open(&file, "app").unwrap().unwrap().read_to_string(&mut text).unwrap();
        assert_eq!(text, "app bytes");
        assert!(read.open(&file, "other").unwrap().is_none());
        std::fs::remove_file(path).unwrap();
    }
}
