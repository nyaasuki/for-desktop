/**
 * 构建安装程序：installer/build/Stoat-Setup-<版本>.exe
 *
 *   node installer/scripts/build.mjs [--skip-app] [--app <程序文件>] [--level <1-19>]
 *
 * 步骤，产物都在 installer/build/（git 不管）：
 *   1. 客户端的发布版程序：npx tauri build --no-bundle（--skip-app 用已有的；--app 直接用给的文件，测试用）
 *   2. 准备安装文件夹 stage/：Stoat.exe（界面、降噪模型、游戏表都打包在程序里，只有这一个文件）
 *   3. 安装程序和打包工具：cargo build --release --features pack
 *      顺带把微软的 WebView2 常青引导程序（约 2 MB）编进安装程序：WebView2 太旧时安装程序用它更新。
 *      下载到 build/webview2/，缓存 7 天；只在 Windows 上做，要验过是微软签名的才用（--no-webview2 不带）
 *   4. 打包工具把 stage/ 压缩后接在安装程序后面
 *
 * 版本号取 app/package.json 的 version。
 */

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { APP, fileSha256 } from './release-lib.mjs';

const INSTALLER = join(APP, 'installer');
const BUILD = join(INSTALLER, 'build');
const STAGE = join(BUILD, 'stage');
const EXE = process.platform === 'win32' ? '.exe' : '';
const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const value = (name) => { const at = args.indexOf(name); return at === -1 ? undefined : args[at + 1]; };
const version = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')).version;

function run(command, commandArgs, cwd, options = {}) {
  console.log(`> ${command} ${commandArgs.join(' ')}`);
  const done = spawnSync(command, commandArgs, { cwd, stdio: options.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8', shell: options.shell ?? false, env: options.env ?? process.env });
  if (done.status !== 0) throw new Error(`${command} 失败（${done.status ?? done.error}）`);
  return done.stdout;
}

mkdirSync(BUILD, { recursive: true });

/**
 * 微软的 WebView2 常青引导程序（MicrosoftEdgeWebview2Setup.exe）。下载链接和 Tauri 打包用的一样。
 * 要有微软的有效签名（Get-AuthenticodeSignature：Valid，签名者是 Microsoft Corporation）才用；拿不到就不带，
 * 安装程序到时候改成打开下载链接。返回文件路径或 null
 */
async function webview2Bootstrapper() {
  if (has('--no-webview2')) return null;
  if (process.platform !== 'win32') { console.log('（不是 Windows，验不了签名：安装程序不带 WebView2 引导程序）'); return null; }
  const dir = join(BUILD, 'webview2');
  const file = join(dir, 'MicrosoftEdgeWebview2Setup.exe');
  const fresh = existsSync(file) && Date.now() - statSync(file).mtimeMs < 7 * 24 * 3600 * 1000;
  if (!fresh) {
    try {
      const response = await fetch('https://go.microsoft.com/fwlink/p/?LinkId=2124703');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const host = new URL(response.url).hostname;
      if (host !== 'microsoft.com' && !host.endsWith('.microsoft.com')) throw new Error(`被转到了 ${host}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 16 * 1048576 || bytes.length < 65536 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) throw new Error(`下载到的不像安装程序（${bytes.length} 字节）`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${file}.part`, bytes);
      renameSync(`${file}.part`, file);
    } catch (error) {
      if (!existsSync(file)) { console.warn(`下载 WebView2 引导程序失败（${error.message}）：安装程序不带它`); return null; }
      console.warn(`下载 WebView2 引导程序失败（${error.message}）：用上次下的`);
    }
  }
  // 路径放在环境变量里给 PowerShell，不拼进命令
  const check = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
    '$s = Get-AuthenticodeSignature -LiteralPath $env:STOAT_CHECK_FILE; "$($s.Status)|$($s.SignerCertificate.Subject)"'],
    { encoding: 'utf8', env: { ...process.env, STOAT_CHECK_FILE: file } });
  const [status, subject = ''] = (check.stdout ?? '').trim().split('|');
  if (status !== 'Valid' || !/\bO=Microsoft Corporation\b/.test(subject)) {
    console.warn(`WebView2 引导程序的签名不对（${status} ${subject}）：安装程序不带它`);
    rmSync(file, { force: true });
    return null;
  }
  console.log(`WebView2 引导程序：${file}（${(statSync(file).size / 1048576).toFixed(1)} MB，微软签名）`);
  return file;
}

// 1. 客户端
let appExe = value('--app') && resolve(value('--app'));
if (!appExe) {
  if (!has('--skip-app')) run('npx', ['tauri', 'build', '--no-bundle'], APP, { shell: true });
  appExe = join(APP, 'src-tauri', 'target', 'release', `stoat-next${EXE}`);
}
if (!existsSync(appExe)) throw new Error(`没有 ${appExe}：去掉 --skip-app 再运行`);

// 2. 安装文件夹
rmSync(STAGE, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });
cpSync(appExe, join(STAGE, 'Stoat.exe'));

// 3. 安装程序和打包工具（带上 WebView2 引导程序）
const bootstrapper = await webview2Bootstrapper();
run('cargo', ['build', '--release', '--features', 'pack'], INSTALLER, { env: { ...process.env, STOAT_WEBVIEW2_BOOTSTRAPPER: bootstrapper ?? '' } });
const release = join(INSTALLER, 'target', 'release');

// 4. 打成一个文件
const output = join(BUILD, `Stoat-Setup-${version}.exe`);
const packArgs = ['--stub', join(release, `stoat-setup${EXE}`), '--stage', STAGE, '--out', output, '--version', version, '--level', value('--level') ?? '19'];
const sizes = JSON.parse(run(join(release, `stoat-pack${EXE}`), packArgs, INSTALLER, { capture: true }).trim().split('\n').at(-1));

const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
const report = { version, files: sizes.files, installed: mb(sizes.bytes), app: mb(sizes.app), program: mb(sizes.stub), installer: mb(statSync(output).size), sha256: await fileSha256(output), output };
writeFileSync(join(BUILD, `Stoat-Setup-${version}.json`), `${JSON.stringify(report, null, 2)}\n`);
console.log(report);
