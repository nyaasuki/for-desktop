/**
 * 真的跑一遍安装程序，但不碰真的安装：装到哪、数据在哪、快捷方式放哪都指到系统临时文件夹下，
 * 「已安装的应用」里的记录和开机自启项用单独的名字 Stoat-try，登录用单独的服务名，不找真的 MSI 版。
 *
 *   node installer/scripts/try.mjs [--keep]
 *
 * 它先编译安装程序和打包工具，用一个假的客户端（Windows 上是系统的 ping.exe，别的系统上是一个小文件）
 * 打一个测试用的安装程序，然后走一遍：第一次安装、原地重装、从旧版本更新、开机自启项改到新位置、
 * 像「重启更新」那样启动（--update --wait <pid> --launch，开着真窗口）、客户端正在运行时被拒绝、
 * 卸载（保留数据）、再装、卸载并清掉数据和登录，最后开着真窗口再装一次。
 * 不是 Windows 时（云端），记录、自启项、MSI 版用文件模拟，还多测从 MSI 版换过来；要真窗口和真进程的几步跳过。
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP, setupIndex } from './release-lib.mjs';

const INSTALLER = join(APP, 'installer');
const WINDOWS = process.platform === 'win32';
const EXE = WINDOWS ? '.exe' : '';
const args = process.argv.slice(2);
const version = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')).version;
const KEY = 'Stoat-try';
const SERVICE = 'com.nyaasuki.stoat-try';
const ROOT = join(tmpdir(), 'stoat-setup-try');
const DIR = join(ROOT, 'app', 'Stoat');
const DATA = join(ROOT, 'data');
const LINKS = join(ROOT, 'links');
const FAKE = join(ROOT, 'fake');
const env = { ...process.env, STOAT_SETUP_KEY: KEY, STOAT_SETUP_DIR: DIR, STOAT_SETUP_DATA: DATA, STOAT_SETUP_SHORTCUTS: LINKS, STOAT_SETUP_CREDENTIALS: SERVICE, STOAT_SETUP_FAKE: FAKE, STOAT_SETUP_MSI: WINDOWS ? 'skip' : '' };
const UNINSTALL_KEY = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${KEY}`;
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const step = (name) => console.log(`\n== ${name}`);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function regValues(key) {
  const query = spawnSync('reg', ['query', key], { encoding: 'utf8' });
  if (query.status !== 0) return null;
  return Object.fromEntries(query.stdout.split('\n').map((line) => line.trim().split(/\s{4}/)).filter((parts) => parts.length === 3).map(([name, , value]) => [name, value.trim()]));
}
/** 记录里的版本和位置 */
function record() {
  if (WINDOWS) {
    const values = regValues(UNINSTALL_KEY);
    return values && { version: values.DisplayVersion, dir: values.InstallLocation };
  }
  const file = join(FAKE, 'records', KEY);
  if (!existsSync(file)) return null;
  const [v, dir] = readFileSync(file, 'utf8').split('\n');
  return { version: v, dir };
}
/** 假装装着的是旧版本：记录和安装清单里的版本都改掉（更新模式按两者里大的那个判断要不要更新） */
function setRecordVersion(v) {
  if (WINDOWS) spawnSync('reg', ['add', UNINSTALL_KEY, '/v', 'DisplayVersion', '/d', v, '/f']);
  else writeFileSync(join(FAKE, 'records', KEY), `${v}\n${record().dir}`);
  const manifest = join(DIR, 'install-manifest.json');
  if (existsSync(manifest)) writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), version: v }));
}
function runValue() {
  if (WINDOWS) return regValues(RUN_KEY)?.[KEY] ?? null;
  const file = join(FAKE, 'run', KEY);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}
function setRunValue(command) {
  if (WINDOWS) spawnSync('reg', ['add', RUN_KEY, '/v', KEY, '/d', command, '/f']);
  else { mkdirSync(join(FAKE, 'run'), { recursive: true }); writeFileSync(join(FAKE, 'run', KEY), command); }
}
function addCredential() {
  if (WINDOWS) spawnSync('cmdkey', [`/generic:me.${SERVICE}`, '/user:me', '/pass:secret']);
  else { mkdirSync(join(FAKE, 'credentials'), { recursive: true }); writeFileSync(join(FAKE, 'credentials', SERVICE), 'secret'); }
}
function hasCredential() {
  // cmdkey /list:<名字> 找不到时也会把名字印出来（「Currently stored credentials for …」），要看凭据那一行。
  // 那一行的开头跟着系统语言变（英文「Target: LegacyGeneric:target=名字」、中文「目标: 名字」），只看它以「 名字」或「=名字」结尾
  if (WINDOWS) return spawnSync('cmdkey', [`/list:me.${SERVICE}`], { encoding: 'utf8' }).stdout.split('\n').some((line) => / |=/.test(line.trim().slice(-`me.${SERVICE}`.length - 1, -`me.${SERVICE}`.length)) && line.trim().endsWith(`me.${SERVICE}`));
  return existsSync(join(FAKE, 'credentials', SERVICE));
}
function cleanSystem() {
  if (!WINDOWS) return;
  spawnSync('reg', ['delete', UNINSTALL_KEY, '/f']);
  spawnSync('reg', ['delete', RUN_KEY, '/v', KEY, '/f']);
  spawnSync('cmdkey', [`/delete:me.${SERVICE}`]);
}

/** 不开窗口运行。返回退出码、找到了什么、怎么结束的 */
function silent(program, extra = []) {
  const run = spawnSync(program, ['--silent', ...extra], { env, encoding: 'utf8' });
  const lines = run.stdout.trim().split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  return { code: run.status, found: lines[0], end: lines.at(-1), out: run.stdout + run.stderr };
}

// 准备：编译、用假客户端打一个测试安装程序
rmSync(ROOT, { recursive: true, force: true });
cleanSystem();
mkdirSync(join(ROOT, 'stage'), { recursive: true });
step('编译安装程序和打包工具');
const built = spawnSync('cargo', ['build', '--release', '--features', 'pack'], { cwd: INSTALLER, stdio: 'inherit' });
assert.equal(built.status, 0, 'cargo build');
const release = join(INSTALLER, 'target', 'release');
if (WINDOWS) copyFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'PING.EXE'), join(ROOT, 'stage', 'Stoat.exe'));
else writeFileSync(join(ROOT, 'stage', 'Stoat.exe'), 'not a real program\n'.repeat(1000));
const setup = join(ROOT, `Stoat-Setup-${version}${EXE}`);
const packed = spawnSync(join(release, `stoat-pack${EXE}`), ['--stub', join(release, `stoat-setup${EXE}`), '--stage', join(ROOT, 'stage'), '--out', setup, '--version', version], { encoding: 'utf8' });
assert.equal(packed.status, 0, packed.stderr);
if (!WINDOWS) chmodSync(setup, 0o755);
assert.equal(setupIndex(setup).version, version);

step('同名记录是旧版客户端（Tauri 的 NSIS 安装程序装的）：先卸掉它再装');
// 旧版的记录：位置带引号、卸载命令只有路径、记着主程序名；Windows 上它的「卸载程序」是现编的一个空程序（什么都不删、退出码 0），
// 所以主程序要靠安装程序自己删。别的系统上用假的 NSIS 卸载程序
mkdirSync(DIR, { recursive: true });
writeFileSync(join(DIR, 'stoat-desktop.exe'), 'old client');
if (WINDOWS) {
  // 系统自带的小程序不认 NSIS 的参数（/S _?=…），会以非 0 退出，安装程序就当旧版卸载失败了
  writeFileSync(join(ROOT, 'fake-uninstall.rs'), 'fn main() {}\n');
  const fake = spawnSync('rustc', ['-O', '-o', join(ROOT, 'fake-uninstall.exe'), join(ROOT, 'fake-uninstall.rs')], { stdio: 'inherit' });
  assert.equal(fake.status, 0, 'rustc fake-uninstall');
  copyFileSync(join(ROOT, 'fake-uninstall.exe'), join(DIR, 'uninstall.exe'));
  for (const [name, value] of [['DisplayVersion', '1.6.0'], ['InstallLocation', `"${DIR}"`], ['UninstallString', `"${join(DIR, 'uninstall.exe')}"`], ['MainBinaryName', 'stoat-desktop.exe']]) {
    spawnSync('reg', ['add', UNINSTALL_KEY, '/v', name, '/d', value, '/f']);
  }
} else {
  writeFileSync(join(DIR, 'uninstall.exe'), 'old uninstaller');
  mkdirSync(join(FAKE, 'records'), { recursive: true });
  writeFileSync(join(FAKE, 'records', KEY), `1.6.0\n"${DIR}"\n"${join(DIR, 'uninstall.exe')}"\nstoat-desktop.exe`);
}
let run = silent(setup);
assert.equal(run.found.mode, 'legacy', run.out);
assert.equal(run.found.legacy, '1.6.0');
assert.equal(run.code, 0, run.out);
assert.equal(run.end.legacy, 'removed', run.out);
assert.ok(!existsSync(join(DIR, 'stoat-desktop.exe')), '旧版的主程序删掉了');
assert.ok(existsSync(join(DIR, 'Stoat.exe')), '新版装上了');
assert.deepEqual(record(), { version, dir: DIR }, '记录换成了我们的');
// 回到什么都没装的样子，接着测第一次安装
cleanSystem();
rmSync(join(ROOT, 'app'), { recursive: true, force: true });
rmSync(LINKS, { recursive: true, force: true });
rmSync(DATA, { recursive: true, force: true });
if (!WINDOWS) rmSync(join(FAKE, 'records'), { recursive: true, force: true });

step('第一次安装');
run = silent(setup);
assert.equal(run.found.mode, 'fresh', run.out);
assert.equal(run.code, 0, run.out);
for (const file of ['Stoat.exe', 'uninstall.exe', 'install-manifest.json']) assert.ok(existsSync(join(DIR, file)), `${file} 装上了`);
assert.equal(readFileSync(join(DIR, 'Stoat.exe')).length, readFileSync(join(ROOT, 'stage', 'Stoat.exe')).length);
const manifest = JSON.parse(readFileSync(join(DIR, 'install-manifest.json'), 'utf8'));
assert.equal(manifest.version, version);
assert.deepEqual(record(), { version, dir: DIR });
assert.ok(existsSync(join(LINKS, 'Stoat.lnk')), '建了快捷方式');
assert.equal(runValue(), null, '没开过自启就不加自启项');

step('同一个版本再装一次');
writeFileSync(join(DIR, 'my-note.txt'), 'mine');
writeFileSync(join(DIR, 'left-by-an-older-version.dll'), 'stale');
writeFileSync(join(DIR, 'install-manifest.json'), JSON.stringify({ ...manifest, files: [...manifest.files, 'left-by-an-older-version.dll'] }));
run = silent(setup);
assert.equal(run.found.mode, 'same');
assert.equal(run.code, 0, run.out);
assert.equal(readFileSync(join(DIR, 'my-note.txt'), 'utf8'), 'mine', '用户自己放的文件留着');
assert.ok(!existsSync(join(DIR, 'left-by-an-older-version.dll')), '只在旧清单里的文件删掉了');
assert.ok(!existsSync(join(DIR, '.incoming')));
assert.deepEqual(readdirSync(DIR).filter((name) => name.startsWith('.stoat-')), [], '解压文件夹和备份都清掉了');

step('用户自己的 .incoming-* 文件夹不会被清掉');
mkdirSync(join(DIR, '.incoming-mine'), { recursive: true });
writeFileSync(join(DIR, '.incoming-mine', 'keep.txt'), 'mine');
run = silent(setup);
assert.equal(run.code, 0, run.out);
assert.equal(readFileSync(join(DIR, '.incoming-mine', 'keep.txt'), 'utf8'), 'mine');
rmSync(join(DIR, '.incoming-mine'), { recursive: true });

step('从旧版本更新；开机自启项改到新位置');
setRecordVersion('0.0.9');
mkdirSync(DATA, { recursive: true });
writeFileSync(join(DATA, 'settings.json'), '{"mine":true}');
const oldExe = WINDOWS ? 'C:\\Program Files\\Stoat\\Stoat.exe' : '/opt/stoat/Stoat.exe';
setRunValue(`"${oldExe}" --autostart`);
run = silent(setup, ['--dir', join(ROOT, 'elsewhere')]);
assert.equal(run.found.mode, 'update');
assert.equal(run.found.installed, '0.0.9');
assert.equal(run.end.dir, DIR, '更新留在原来的地方，不管 --dir');
assert.equal(run.code, 0, run.out);
assert.equal(record().version, version);
assert.equal(runValue(), `"${join(DIR, 'Stoat.exe')}" --autostart`, '自启项指向新装的');
assert.equal(readFileSync(join(DATA, 'settings.json'), 'utf8'), '{"mine":true}', '数据还在');

if (!WINDOWS) {
  step('（模拟）从 MSI 版换过来，同意卸旧版');
  const msiDir = join(ROOT, 'program-files', 'Stoat');
  mkdirSync(msiDir, { recursive: true });
  writeFileSync(join(msiDir, 'Stoat.exe'), 'old');
  mkdirSync(join(FAKE, 'msi'), { recursive: true });
  writeFileSync(join(FAKE, 'msi', 'Stoat'), `0.1.0\n${msiDir}`);
  run = silent(setup);
  assert.equal(run.found.msi, '0.1.0');
  assert.equal(run.code, 0, run.out);
  assert.equal(run.end.msi, 'removed');
  assert.ok(!existsSync(msiDir), 'MSI 版卸掉了');

  step('（模拟）从 MSI 版换过来，没同意');
  mkdirSync(msiDir, { recursive: true });
  writeFileSync(join(FAKE, 'msi', 'Stoat'), `0.1.0\n${msiDir}`);
  mkdirSync(join(FAKE, 'msi-answer'), { recursive: true });
  writeFileSync(join(FAKE, 'msi-answer', 'Stoat'), 'no');
  run = silent(setup);
  assert.equal(run.code, 0, '新版照样装好');
  assert.equal(run.end.msi, 'declined');
  rmSync(join(FAKE, 'msi'), { recursive: true });
  rmSync(join(FAKE, 'msi-answer'), { recursive: true });
}

if (WINDOWS) {
  step('像「重启更新」那样启动：等客户端退出，开着窗口更新，再启动客户端');
  setRecordVersion('0.0.9');
  const quitting = spawn(join(DIR, 'Stoat.exe'), ['-n', '4', '127.0.0.1'], { stdio: 'ignore' });
  await sleep(500);
  const started = Date.now();
  const updater = spawn(setup, ['--update', '--wait', String(quitting.pid), '--launch'], { env, stdio: 'ignore' });
  const updated = await new Promise((done) => updater.once('exit', done));
  assert.equal(updated, 0, '窗口更新完自己关了');
  assert.ok(Date.now() - started >= 2500, '等了客户端退出');
  assert.equal(record().version, version);
  let lines = readFileSync(join(tmpdir(), 'stoat-setup.log'), 'utf8').trim().split('\n');
  lines = lines.slice(lines.findLastIndex((line) => line.includes('start:')));
  assert.match(lines[0], /"update":true/);
  assert.ok(lines.some((line) => line.includes('launched')), '日志里写着启动了客户端');

  step('客户端正在运行：拒绝，什么都不改');
  const running = spawn(join(DIR, 'Stoat.exe'), ['-n', '60', '127.0.0.1'], { stdio: 'ignore' });
  await sleep(800);
  run = silent(setup);
  assert.equal(run.code, 3, run.out);
  assert.equal(run.end.type, 'busy');
  const outside = join(ROOT, 'uninstall-copy.exe');
  copyFileSync(join(DIR, 'uninstall.exe'), outside);
  assert.equal(spawnSync(outside, ['--uninstall', '--silent', '--dir', DIR], { env }).status, 3, '卸载也拒绝');
  assert.ok(existsSync(join(DIR, 'Stoat.exe')));
  running.kill();
  await new Promise((done) => running.once('exit', done));
}

step('卸载（保留数据和登录）');
addCredential();
const outside = join(ROOT, `uninstall-copy${EXE}`);
copyFileSync(join(DIR, `uninstall.exe`), outside);
if (!WINDOWS) chmodSync(outside, 0o755);
if (WINDOWS) {
  // 像 Windows 那样启动：卸载程序把自己复制出去，让那份去卸，自己马上退出
  assert.equal(spawnSync(join(DIR, 'uninstall.exe'), ['--uninstall', '--silent'], { env }).status, 0);
  for (let waited = 0; existsSync(join(DIR, 'Stoat.exe')) || record() !== null; waited += 500) {
    assert.ok(waited < 60_000, '一分钟内卸完');
    await sleep(500);
  }
  await sleep(1500);
} else {
  run = silent(outside, ['--uninstall', '--dir', DIR]);
  assert.equal(run.code, 0, run.out);
}
assert.deepEqual(readdirSync(DIR), ['my-note.txt'], '只剩用户自己放的');
assert.ok(!existsSync(join(LINKS, 'Stoat.lnk')), '快捷方式没了');
assert.equal(record(), null, '记录没了');
assert.equal(runValue(), null, '自启项没了');
assert.equal(readFileSync(join(DATA, 'settings.json'), 'utf8'), '{"mine":true}', '数据还在');
assert.ok(hasCredential(), '登录还在');

step('有旧数据时安装，然后卸载并清掉数据和登录');
run = silent(setup);
assert.equal(run.found.mode, 'keep-data');
assert.equal(run.code, 0, run.out);
run = silent(outside, ['--uninstall', '--dir', DIR, '--purge']);
assert.equal(run.code, 0, run.out);
assert.ok(!existsSync(DATA), '数据清掉了');
assert.ok(!hasCredential(), '登录清掉了');

if (WINDOWS) {
  step('开着真窗口安装');
  const windowed = spawnSync(setup, [], { env: { ...env, STOAT_SETUP_AUTO: 'exit' }, encoding: 'utf8' });
  assert.equal(windowed.status, 0, '窗口装完自己关了');
  assert.ok(existsSync(join(DIR, 'Stoat.exe')));
  assert.equal(record().version, version);
}

if (!args.includes('--keep')) {
  step('清理');
  if (existsSync(join(DIR, 'install-manifest.json'))) silent(outside, ['--uninstall', '--dir', DIR, '--purge']);
  cleanSystem();
  rmSync(ROOT, { recursive: true, force: true });
}
console.log('\n安装程序测试通过');
