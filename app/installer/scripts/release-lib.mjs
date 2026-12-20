/**
 * 发布一个版本和它的测试共用的东西：发布密钥、签过名的更新清单（正式版 latest.json，候选版 latest-dev.json）、
 * 更新说明里某个版本的那一节（Windows 版 CHANGELOG.md，Mac 版 CHANGELOG-mac.md）。不联网、不构建，那些是 publish.mjs 的事。（照搬 MDSHGA 的做法）
 *
 * 清单文件是一个信封：清单本身是一个 JSON 字符串，再加上对这个字符串 UTF-8 字节的 ed25519 签名。
 * 客户端先核对收到的字节，对了才解析，所以 Node 和 Rust 不用把 JSON 写得一模一样。
 *
 *   { "manifest": "{\"product\":\"stoat\",...}", "signature": "<128 位十六进制>" }
 *
 * 清单（src-tauri/src/update.rs 的 Manifest 读它）：
 *
 *   product   "stoat"
 *   channel   正式版 "stable"，候选版 "dev"（看版本号）
 *   version   "0.2.0"，或者 "0.2.1-rc.1"
 *   date      "2026-12-05"
 *   notes     这个版本在 CHANGELOG.md（Mac 版是 CHANGELOG-mac.md）里的那一节，Markdown
 *   package   { path, url?, size, sha256 }：安装程序。path 是相对更新地址的路径；url 是完整地址（配了 downloadUrl、
 *             安装包和清单不在一处时才有）。新客户端有 url 就用 url，0.2.8 及以前的只认 path（多出来的 url 不管）
 */

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** app/ 文件夹 */
export const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** 客户端编译时带上的公钥（src-tauri/src/update.rs 用 include_str! 读它）：64 位十六进制 */
export const PUBLIC_KEY_FILE = join(APP, 'src-tauri', 'update-key.pub');

/** 私钥放在哪：仓库外面 */
export function keyDir() {
  return process.env.STOAT_RELEASE_HOME || join(homedir(), '.stoat-release');
}
export const keyFile = () => join(keyDir(), 'update-key.pem');

/** ed25519 密钥的 32 字节公钥，十六进制 */
export function publicHex(key) {
  const der = createPublicKey(key).export({ format: 'der', type: 'spki' });
  return der.subarray(der.length - 32).toString('hex');
}

/** 生成发布密钥，只做一次。已经有了就拒绝：换新钥匙会让所有装好的客户端都不认新版本 */
export function makeKey(path = keyFile()) {
  if (existsSync(path)) throw new Error(`${path} 已经有了；发布密钥只生成一次`);
  const { privateKey } = generateKeyPairSync('ed25519');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
  return publicHex(privateKey);
}

export function readKey(path = keyFile()) {
  return createPrivateKey(readFileSync(path));
}

/** 客户端里编进去的公钥；还没生成过发布密钥时是 null */
export function compiledPublicKey() {
  const text = existsSync(PUBLIC_KEY_FILE) ? readFileSync(PUBLIC_KEY_FILE, 'utf8').trim().toLowerCase() : '';
  return /^[0-9a-f]{64}$/.test(text) ? text : null;
}

const HEX = /^[0-9a-f]+$/;
/** `x.y.z`，或者候选版 `x.y.z-<几段>`（`0.2.1-rc.1`）；客户端也这样检查 */
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** 版本走哪个渠道：候选版（0.2.1-rc.1）走 dev，正式版走 stable */
export function channelOf(version) {
  if (typeof version !== 'string' || !VERSION.test(version)) throw new Error(`版本号要是 x.y.z 或 x.y.z-rc.N，现在是 ${version}`);
  return version.includes('-') ? 'dev' : 'stable';
}

/** 更新服务器上放某个渠道清单的文件。发布只写自己渠道的那个 */
export const manifestFile = (channel, platform = 'windows') => platform === 'mac'
  ? (channel === 'dev' ? 'latest-mac-dev.json' : 'latest-mac.json')
  : (channel === 'dev' ? 'latest-dev.json' : 'latest.json');
/**
 * 这个平台的更新说明：两端分开写，Windows 用户不用读 Mac 才有的东西，反过来也一样。
 * 两边共有的改动（比如聊天区、角标）两个文件各写一份，按那个平台的说法写
 */
export const changelogFile = (platform = 'windows') => platform === 'mac' ? 'CHANGELOG-mac.md' : 'CHANGELOG.md';
const SAFE_PATH = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/;

/** 清单，按客户端的标准检查一遍（在上传之前发现错误）。`platform` 是 'mac' 时升级包是 .zip（客户端 update.rs PACKAGE_EXT） */
export function makeManifest({ version, date, notes, package: pkg }, platform = 'windows') {
  const ext = platform === 'mac' ? '.zip' : '.exe';
  if (!pkg || !SAFE_PATH.test(pkg.path) || pkg.path.split('/').some((part) => part === '..' || part === '.') || !pkg.path.endsWith(ext)) throw new Error(`安装程序要是一个相对路径的 ${ext}，现在是 ${pkg?.path}`);
  if (pkg.url !== undefined) {
    let url;
    try { url = new URL(checkUpdateUrl(pkg.url)); } catch (error) { throw new Error(`安装程序的完整地址不对：${error.message}`); }
    if (url.href !== pkg.url || !url.pathname.endsWith(ext)) throw new Error(`安装程序的完整地址要是规范写法、指向 ${ext}，现在是 ${pkg.url}`);
  }
  if (!Number.isSafeInteger(pkg.size) || pkg.size <= 0) throw new Error(`安装程序大小不对：${pkg.size}`);
  if (typeof pkg.sha256 !== 'string' || pkg.sha256.length !== 64 || !HEX.test(pkg.sha256)) throw new Error('安装程序的 SHA-256 不对');
  const channel = channelOf(version);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`日期要是 YYYY-MM-DD，现在是 ${date}`);
  const file = pkg.url === undefined ? { path: pkg.path, size: pkg.size, sha256: pkg.sha256 } : { path: pkg.path, url: pkg.url, size: pkg.size, sha256: pkg.sha256 };
  return { product: 'stoat', channel, version, date, notes: String(notes ?? ''), package: file };
}

/** latest.json 的内容：清单字符串和对它的签名 */
export function envelope(manifest, privateKey) {
  const text = JSON.stringify(manifest);
  const signature = sign(null, Buffer.from(text, 'utf8'), privateKey).toString('hex');
  return `${JSON.stringify({ manifest: text, signature }, null, 2)}\n`;
}

/** 用十六进制公钥核对一个信封；对了返回清单，不对就抛错 */
export function openEnvelope(text, publicKeyHex) {
  const { manifest, signature } = JSON.parse(text);
  const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKeyHex, 'hex')]);
  const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });
  if (!verify(null, Buffer.from(manifest, 'utf8'), key, Buffer.from(signature, 'hex'))) throw new Error('签名对不上');
  return JSON.parse(manifest);
}

/**
 * 更新说明（file 是 CHANGELOG.md 或 CHANGELOG-mac.md，只用在报错里）里某个版本的那一节（`## [0.2.0] - 2026-12-05`），不含标题。候选版（0.2.1-rc.1）依次取它自己的、
 * 它对应正式版的（`## [0.2.1]`）、`## [未发布]` 里第一个有内容的；这时日期交给调用的人（null）。
 */
export function changelogSection(text, version, file = 'CHANGELOG.md') {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const section = (name) => {
    const start = lines.findIndex((line) => line.startsWith(`## [${name}]`));
    if (start === -1) return null;
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((line) => line.startsWith('## '));
    const body = (end === -1 ? rest : rest.slice(0, end)).join('\n').replace(/\n*\[[^\]]+\]:\s*\S+\s*$/g, '').trim();
    return { date: lines[start].match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? null, notes: body };
  };
  if (!version.includes('-')) {
    const found = section(version);
    if (found === null) throw new Error(`${file} 里没有 ${version} 这一节`);
    if (found.notes === '') throw new Error(`${file} 里 ${version} 这一节是空的`);
    return found;
  }
  const names = [version, version.split('-')[0], '未发布'];
  for (const name of names) {
    const found = section(name);
    if (found !== null && found.notes !== '') return { date: name === version ? found.date : null, notes: found.notes };
  }
  throw new Error(`${file} 里没有 ${version} 的更新内容：写在 ## [${version}]、## [${names[1]}] 或 ## [未发布] 下面`);
}

export async function fileSha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/** 读安装程序带着的索引（src/container.rs 的格式） */
export function setupIndex(path) {
  const bytes = readFileSync(path);
  if (bytes.length < 16 || bytes.subarray(bytes.length - 8).toString('latin1') !== 'STOATSU\x01') throw new Error(`${path} 什么都没带`);
  const length = Number(bytes.readBigUInt64LE(bytes.length - 16));
  return JSON.parse(bytes.subarray(bytes.length - 16 - length, bytes.length - 16).toString('utf8'));
}

/** 安装程序里打包的一个文件的字节（src/payload.rs 的格式）。没有这个文件就是 null */
export function bundledFile(setupPath, name) {
  const bytes = readFileSync(setupPath);
  const index = setupIndex(setupPath);
  const section = index.sections.find((one) => one.name === 'app');
  if (!section) throw new Error(`${setupPath} 里没有安装内容`);
  const stream = zstdDecompressSync(bytes.subarray(section.offset, section.offset + section.length), { maxOutputLength: 2 ** 32 - 1 });
  const files = new Map();
  let at = 0;
  const path = () => {
    const length = stream.readUInt16LE(at);
    const text = stream.subarray(at + 2, at + 2 + length).toString('utf8');
    at += 2 + length;
    return text;
  };
  for (;;) {
    const kind = stream[at++];
    if (kind === 0) break;
    const file = path();
    if (kind === 1) {
      const size = Number(stream.readBigUInt64LE(at));
      at += 8;
      files.set(file, stream.subarray(at, at + size));
      at += size;
    } else if (kind === 2) {
      files.set(file, files.get(path()));
    } else {
      throw new Error(`安装内容里有不认识的记录种类 ${kind}`);
    }
  }
  return files.get(name) ?? null;
}

/** Mac 版签名证书的 SHA-1 指纹（钥匙串里的「Stoat Self-Signed」，私钥在发版 Mac 的 ~/.stoat-mac-signing/）。
 *  系统按「程序标识 + 这个指纹」认 Stoat：换了证书，所有用户更新后都要重新给麦克风权限，所以构建和发布都核对它。
 *  真要换证书时在 stoat.config.json 写 macSigningCert（或环境变量 STOAT_MAC_SIGNING_CERT） */
export const MAC_SIGNING_CERT = '962f71049ce8661778e042fa0adeb163aa744523';
export function macSigningCert() {
  const value = process.env.STOAT_MAC_SIGNING_CERT ?? readConfig()?.macSigningCert ?? MAC_SIGNING_CERT;
  if (typeof value !== 'string' || !/^[0-9a-f]{40}$/i.test(value)) throw new Error(`macSigningCert 要是 40 位十六进制的 SHA-1，现在是 ${value}`);
  return value.toLowerCase();
}

/** 程序里所有的构建标记，每个都按 buildStamp 的样子（Mac 包只有 arm64，正常只有一个；多出来说明打进了别的架构） */
export function buildStamps(program) {
  const text = program.toString('latin1');
  const stamps = [];
  for (let at = text.indexOf('STOAT-BUILD['); at >= 0; at = text.indexOf('STOAT-BUILD[', at + 1)) stamps.push(buildStamp(Buffer.from(text.slice(at), 'latin1')));
  return stamps;
}

/** 客户端程序里的构建标记（src-tauri/src/update.rs BUILD_STAMP）：编译时的版本、发布公钥和更新地址（十六进制）。没有就是 null；
 *  旧的构建没有更新地址这一段，url 是 null */
export function buildStamp(program) {
  const text = program.toString('latin1');
  const start = text.indexOf('STOAT-BUILD[');
  if (start < 0) return null;
  const end = text.indexOf(']', start);
  const [version, key, hex] = text.slice(start + 'STOAT-BUILD['.length, end).split('|');
  const url = hex === undefined ? null : /^([0-9a-f]{2})*$/i.test(hex.trim()) ? Buffer.from(hex.trim(), 'hex').toString('utf8') : null;
  return { version, key: (key ?? '').trim().toLowerCase(), url };
}

/** 读 app/stoat.config.json：没有这个文件是 null；读不了、不是 JSON、最外层不是对象都报错（不当成没配） */
export function readConfig() {
  const file = join(APP, 'stoat.config.json');
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`读不了 ${file}：${error.message}`);
  }
  let config;
  try { config = JSON.parse(text); } catch (error) { throw new Error(`${file} 不是合法的 JSON：${error.message}`); }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error(`${file} 最外层要是一个对象 { … }`);
  return config;
}

/** 更新地址的规矩（和 src-tauri/build.rs、update.rs 一样）：HTTPS（测试可以是本机的 HTTP），不带用户名、查询参数、#。
 *  不行就抛错，行就返回去掉末尾 / 的地址 */
export function checkUpdateUrl(raw) {
  const url = raw.trim().replace(/\/+$/, '');
  if (!/^[\x21-\x7e]+$/.test(url)) throw new Error(`更新地址 ${url} 只能有可见的 ASCII 字符`);
  let u;
  try { u = new URL(url); } catch { throw new Error(`更新地址 ${url} 不是合法的网址`); }
  if (u.username || u.password || url.includes('?') || url.includes('#')) throw new Error(`更新地址 ${url} 不能带用户名、查询参数或者 #`);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local))) throw new Error(`更新地址 ${url} 要是 HTTPS（只有本机测试可以用 HTTP）`);
  return url;
}

/** 环境变量 `env`，或者 app/stoat.config.json 里的 `name`；按更新地址的规矩查。都没有就是空字符串 */
function configUrl(env, name) {
  let value = process.env[env];
  if (value === undefined) {
    value = readConfig()?.[name];
    if (value !== undefined && value !== null && typeof value !== 'string') throw new Error(`stoat.config.json 里的 ${name} 要是字符串`);
  }
  return value ? checkUpdateUrl(value) : '';
}

/** 更新地址（清单 latest.json 放在哪）：环境变量 STOAT_UPDATE_URL，或者 app/stoat.config.json 的 updateUrl（仓库里不写死，
 *  见 stoat.config.example.json）。客户端编译时（src-tauri/build.rs）按同样的顺序取、同样的规矩查。都没有就是空字符串 */
export const updateUrl = () => configUrl('STOAT_UPDATE_URL', 'updateUrl');

/** 安装包放在哪（只有发布脚本用，不编进客户端）：环境变量 STOAT_DOWNLOAD_URL，或者 stoat.config.json 的 downloadUrl。
 *  配了而且和更新地址不一样时，清单里写安装包的完整地址，客户端去这里下载；没配就是空字符串，安装包和清单放一起 */
export const downloadUrl = () => configUrl('STOAT_DOWNLOAD_URL', 'downloadUrl');
