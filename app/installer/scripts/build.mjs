/**
 * 构建安装程序：installer/build/Stoat-Setup-<版本>.exe
 *
 *   node installer/scripts/build.mjs [--skip-app] [--app <程序文件>] [--level <1-19>] [--no-webview2]
 *
 * 步骤，产物都在 installer/build/（git 不管）：
 *   1. 客户端的发布版程序：npx tauri build --no-bundle（--skip-app 用已有的；--app 直接用给的文件，测试用）
 *   2. 准备安装文件夹 stage/：Stoat.exe（界面、降噪模型、游戏表都打包在程序里，只有这一个文件）
 *   3. 安装程序和打包工具：cargo build --release --features pack
 *      顺带把微软的 WebView2 常青引导程序（约 2 MB）编进安装程序：WebView2 太旧时安装程序用它更新。
 *      下载到 build/webview2/，缓存 7 天；只在 Windows 上做，要验过是微软签名的才用。
 *      Windows 上下载或验签失败就停下报错；确定不带它出包加 --no-webview2（不是 Windows 只提示，不停）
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

/** 很显眼的多行提示（缺引导程序时用，免得淹没在 cargo 的输出里） */
function banner(lines) {
  const bar = '!'.repeat(72);
  console.warn(['', bar, ...lines.map((line) => `!! ${line}`), bar, ''].join('\n'));
}

/**
 * Windows PowerShell 5.1 验签。在 PowerShell 7 里运行本脚本时，子进程会继承 7 的 PSModulePath，
 * 5.1 照着它去加载 7 的 Microsoft.PowerShell.Security，Get-AuthenticodeSignature 直接加载失败。
 * 所以用系统目录里的 powershell.exe，并把 PSModulePath 去掉（5.1 会自己用默认的模块路径）。
 * 输出先改成 UTF-8，中文系统上报错才不是 GBK 乱码。返回 { status, subject } 或 { error }（验不了，不是签名不对）
 */
function authenticode(file) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PSMODULEPATH'));
  env.STOAT_CHECK_FILE = file; // 路径放在环境变量里给 PowerShell，不拼进命令
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const check = spawnSync(existsSync(powershell) ? powershell : 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '[Console]::OutputEncoding = (New-Object Text.UTF8Encoding $false); $ErrorActionPreference = "Stop"; Import-Module Microsoft.PowerShell.Security; $s = Get-AuthenticodeSignature -LiteralPath $env:STOAT_CHECK_FILE; "STOAT|$($s.Status)|$($s.SignerCertificate.Subject)"'],
    { encoding: 'utf8', env });
  // 用 includes 再从 STOAT| 处切：万一输出开头带 BOM 也认得出
  const found = (check.stdout ?? '').split(/\r?\n/).find((text) => text.includes('STOAT|'));
  const line = found?.slice(found.indexOf('STOAT|'));
  if (check.status !== 0 || !line) {
    const detail = (check.stderr || check.error?.message || `退出码 ${check.status}`).trim().split(/\r?\n/).slice(0, 3).join(' ');
    return { error: detail };
  }
  const [, status, subject = ''] = line.trim().split('|');
  return { status, subject };
}

/**
 * 微软的 WebView2 常青引导程序（MicrosoftEdgeWebview2Setup.exe）。下载链接和 Tauri 打包用的一样。
 * 要有微软的有效签名（Get-AuthenticodeSignature：Valid，签名者是 Microsoft Corporation）才用。
 * Windows 上拿不到就停下来报错（--no-webview2 才不带它出包），免得发出去的安装包悄悄少了它；
 * 不是 Windows 验不了签名，只提示。返回 { file } 或 { missing: 原因 }
 */
async function webview2Bootstrapper() {
  if (has('--no-webview2')) return { missing: '加了 --no-webview2' };
  if (process.platform !== 'win32') return { missing: '不是 Windows，验不了签名' };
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
      if (!existsSync(file)) return { missing: `下载失败（${error.message}）` };
      console.warn(`下载 WebView2 引导程序失败（${error.message}）：用上次下的`);
    }
  }
  const signature = authenticode(file);
  // 验不了（PowerShell 出错）不删文件：文件本身多半没问题，修好环境再跑一次就行
  if (signature.error) return { missing: `验不了签名：${signature.error}` };
  if (signature.status !== 'Valid' || !/\bO=Microsoft Corporation\b/.test(signature.subject)) {
    rmSync(file, { force: true });
    return { missing: `签名不对（${signature.status} ${signature.subject}），已删掉下载的文件` };
  }
  console.log(`WebView2 引导程序：${file}（${(statSync(file).size / 1048576).toFixed(1)} MB，微软签名）`);
  return { file };
}

// 0. 先准备 WebView2 引导程序：拿不到就在编客户端之前停下，不用等十几分钟才发现
const webview2 = await webview2Bootstrapper();
const webview2Missing = webview2.missing && [
  `安装程序不带 WebView2 引导程序：${webview2.missing}`,
  'WebView2 太旧的电脑上，安装程序只能打开下载链接，不能一键更新。',
];
if (webview2Missing && process.platform === 'win32' && !has('--no-webview2')) {
  banner([...webview2Missing, '已停止构建。修好再跑一次；确定不带它出包，加 --no-webview2。']);
  process.exit(1);
}
if (webview2Missing) banner(webview2Missing);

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

// 3. 安装程序和打包工具（带上第 0 步准备好的 WebView2 引导程序）
run('cargo', ['build', '--release', '--features', 'pack'], INSTALLER, { env: { ...process.env, STOAT_WEBVIEW2_BOOTSTRAPPER: webview2.file ?? '' } });
const release = join(INSTALLER, 'target', 'release');

// 4. 打成一个文件
const output = join(BUILD, `Stoat-Setup-${version}.exe`);
const packArgs = ['--stub', join(release, `stoat-setup${EXE}`), '--stage', STAGE, '--out', output, '--version', version, '--level', value('--level') ?? '19'];
const sizes = JSON.parse(run(join(release, `stoat-pack${EXE}`), packArgs, INSTALLER, { capture: true }).trim().split('\n').at(-1));

const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
const report = { version, files: sizes.files, installed: mb(sizes.bytes), app: mb(sizes.app), program: mb(sizes.stub), installer: mb(statSync(output).size), webview2: webview2.file ? '带了' : `没带（${webview2.missing}）`, sha256: await fileSha256(output), output };
writeFileSync(join(BUILD, `Stoat-Setup-${version}.json`), `${JSON.stringify(report, null, 2)}\n`);
console.log(report);
// 最后再说一遍，免得被上面的输出冲掉
if (webview2Missing) banner(webview2Missing);
