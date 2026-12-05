/**
 * 构建安装程序：installer/build/Stoat-Setup-<版本>.exe
 *
 *   node installer/scripts/build.mjs [--skip-app] [--app <程序文件>] [--level <1-19>]
 *
 * 步骤，产物都在 installer/build/（git 不管）：
 *   1. 客户端的发布版程序：npx tauri build --no-bundle（--skip-app 用已有的；--app 直接用给的文件，测试用）
 *   2. 准备安装文件夹 stage/：Stoat.exe（界面、降噪模型、游戏表都打包在程序里，只有这一个文件）
 *   3. 安装程序和打包工具：cargo build --release --features pack
 *   4. 打包工具把 stage/ 压缩后接在安装程序后面
 *
 * 版本号取 app/package.json 的 version。
 */

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
  const done = spawnSync(command, commandArgs, { cwd, stdio: options.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8', shell: options.shell ?? false });
  if (done.status !== 0) throw new Error(`${command} 失败（${done.status ?? done.error}）`);
  return done.stdout;
}

mkdirSync(BUILD, { recursive: true });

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

// 3. 安装程序和打包工具
run('cargo', ['build', '--release', '--features', 'pack'], INSTALLER);
const release = join(INSTALLER, 'target', 'release');

// 4. 打成一个文件
const output = join(BUILD, `Stoat-Setup-${version}.exe`);
const packArgs = ['--stub', join(release, `stoat-setup${EXE}`), '--stage', STAGE, '--out', output, '--version', version, '--level', value('--level') ?? '19'];
const sizes = JSON.parse(run(join(release, `stoat-pack${EXE}`), packArgs, INSTALLER, { capture: true }).trim().split('\n').at(-1));

const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
const report = { version, files: sizes.files, installed: mb(sizes.bytes), app: mb(sizes.app), program: mb(sizes.stub), installer: mb(statSync(output).size), sha256: await fileSha256(output), output };
writeFileSync(join(BUILD, `Stoat-Setup-${version}.json`), `${JSON.stringify(report, null, 2)}\n`);
console.log(report);
