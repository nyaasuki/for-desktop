/**
 * 构建 Mac 版，产物在 installer/build/mac/（git 不管）：
 *
 *   Stoat-<版本>-mac.dmg    第一次安装用：打开后把 Stoat 拖进「应用程序」
 *   Stoat-<版本>-mac.zip    自动更新用：整个 Stoat.app（ditto 压的，签名原样保留）
 *   Stoat-<版本>-mac.json   两个文件的大小和 SHA-256、签名证书、程序里的构建标记（publish-mac.mjs 读）
 *
 *   node installer/scripts/build-mac.mjs [--skip-app] [--arch universal|arm64|x64]
 *
 * 只能在 Mac 上跑。步骤：
 *   1. npx tauri build --target universal-apple-darwin --bundles app（默认 Intel 和 Apple 芯片通用；--skip-app 用已有的）
 *   2. 用自签名证书签名：钥匙串里的「Stoat Self-Signed」（stoat.config.json 的 macSigningIdentity 或环境变量
 *      STOAT_MAC_SIGNING_IDENTITY 可以换）。证书不用被信任也能签。加 hardened runtime 和 Entitlements.plist（麦克风、摄像头）。
 *      一直用同一张证书：系统按「程序标识 + 证书指纹」认程序，换了证书，用户要重新给麦克风、摄像头权限。
 *      证书指纹固定在 release-lib.mjs 的 MAC_SIGNING_CERT。证书和私钥在 ~/.stoat-mac-signing/，要备份
 *   3. 核对：签名有效；指定要求按证书认（不是 adhoc 的 cdhash，那样每个版本都算新程序），而且是 Stoat 那张证书；
 *      程序里的构建标记（版本、发布公钥、更新地址；通用包里每个架构一份）和现在的一样
 *   4. ditto 压 zip；hdiutil 做 dmg（Stoat.app 加一个指向「应用程序」的替身），dmg 也签上
 *
 * 版本号取 app/package.json 的 version，和 src-tauri/Cargo.toml 要一致。
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP, buildStamps, compiledPublicKey, fileSha256, macSigningCert, readConfig, updateUrl } from './release-lib.mjs';

const BUILD = join(APP, 'installer', 'build');
const OUT = join(BUILD, 'mac');
const TAURI = join(APP, 'src-tauri');
const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const value = (name) => { const at = args.indexOf(name); return at === -1 ? undefined : args[at + 1]; };
const fail = (message) => { console.error(`build-mac: ${message}`); process.exit(1); };

if (process.platform !== 'darwin') fail('只能在 Mac 上构建 Mac 版');

function run(command, commandArgs, options = {}) {
  console.log(`> ${command} ${commandArgs.join(' ')}`);
  const done = spawnSync(command, commandArgs, { cwd: options.cwd ?? APP, stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8' });
  if (done.status !== 0) fail(`${command} 失败（${done.status ?? done.error}）${options.capture ? `\n${done.stderr}` : ''}`);
  return options.capture ? `${done.stdout}${done.stderr}` : '';
}

// 版本号
const version = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')).version;
const cargo = /^version = "([^"]+)"/m.exec(readFileSync(join(TAURI, 'Cargo.toml'), 'utf8'))?.[1];
if (cargo !== version) fail(`版本号不一致：app/package.json ${version}，src-tauri/Cargo.toml ${cargo}`);

// 签名证书：先查，免得编了十分钟才发现没有
let config;
try { config = readConfig(); } catch (error) { fail(error.message); }
const identity = process.env.STOAT_MAC_SIGNING_IDENTITY || config?.macSigningIdentity || 'Stoat Self-Signed';
const identities = run('/usr/bin/security', ['find-identity', '-p', 'codesigning'], { capture: true });
if (!identities.includes(`"${identity}"`)) fail(`钥匙串里没有签名证书「${identity}」（security find-identity -p codesigning 里找不到）。证书在 ~/.stoat-mac-signing/stoat-signing.p12，导入方法见 installer/README.md 的「Mac 版」`);

let update, cert;
try { update = updateUrl(); cert = macSigningCert(); } catch (error) { fail(error.message); }
if (!update) console.warn('\n!! 注意：没配更新地址（stoat.config.json 的 updateUrl），这个包不会检查更新\n');

// 1. 编译
const arch = value('--arch') ?? 'universal';
const target = { universal: 'universal-apple-darwin', arm64: 'aarch64-apple-darwin', x64: 'x86_64-apple-darwin' }[arch];
if (!target) fail(`--arch 只能是 universal、arm64、x64，现在是 ${arch}`);
if (!has('--skip-app')) run('npx', ['tauri', 'build', '--target', target, '--bundles', 'app']);
const built = join(TAURI, 'target', target, 'release', 'bundle', 'macos', 'Stoat.app');
if (!existsSync(built)) fail(`没有 ${built}：先构建（去掉 --skip-app）`);

// 2. 签名。先复制一份到 build/mac/ 再签，target 里的保持编译出来的样子
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const app = join(OUT, 'Stoat.app');
run('/usr/bin/ditto', [built, app]);
run('/usr/bin/codesign', ['--force', '--options', 'runtime', '--timestamp=none', '--entitlements', join(TAURI, 'Entitlements.plist'), '--sign', identity, app]);

// 3. 核对
run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', app]);
const requirement = (/designated => (.+)/.exec(run('/usr/bin/codesign', ['-d', '-r-', app], { capture: true }))?.[1] ?? '').trim();
if (!requirement.includes('certificate leaf') || requirement.includes('cdhash')) fail(`签名的指定要求不是按证书认的：${requirement || '（没读到）'}。这样每个版本系统都当成新程序，用户每次更新都要重新给麦克风权限`);
if (!requirement.toLowerCase().includes(`h"${cert}"`)) fail(`签名用的不是 Stoat 的证书（要 ${cert}）：${requirement}。换了证书，所有用户更新后都要重新给麦克风权限；真要换就改 stoat.config.json 的 macSigningCert`);
const details = run('/usr/bin/codesign', ['-dvv', app], { capture: true });
if (!/flags=0x[0-9a-f]*\(runtime\)/.test(details)) fail('签名里没有 hardened runtime');
const executable = run('/usr/bin/plutil', ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', join(app, 'Contents', 'Info.plist')], { capture: true }).trim();
const stamps = buildStamps(readFileSync(join(app, 'Contents', 'MacOS', executable)));
if (!stamps.length) fail('程序里没有构建标记');
const stamp = stamps[0];
// 通用包里每个架构各有一份，要一样
if (stamps.some((other) => JSON.stringify(other) !== JSON.stringify(stamp))) fail(`程序里各个架构的构建标记不一样：${JSON.stringify(stamps)}`);
if (stamp.version !== version) fail(`程序是 ${stamp.version} 编译的，不是 ${version}：去掉 --skip-app 重新构建`);
if (stamp.key !== compiledPublicKey()) fail('程序编译时用的发布公钥和 src-tauri/update-key.pub 不一样：重新构建');
if ((stamp.url ?? '') !== update) fail(`程序编译时的更新地址是「${stamp.url ?? '（没有）'}」，不是「${update}」：检查 app/stoat.config.json 后重新构建`);

// 4. zip 和 dmg
const zip = join(OUT, `Stoat-${version}-mac.zip`);
run('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip]);
const disk = join(OUT, 'dmg');
mkdirSync(disk);
run('/usr/bin/ditto', [app, join(disk, 'Stoat.app')]);
symlinkSync('/Applications', join(disk, '应用程序'));
const dmg = join(OUT, `Stoat-${version}-mac.dmg`);
run('/usr/bin/hdiutil', ['create', '-volname', `Stoat ${version}`, '-srcfolder', disk, '-ov', '-format', 'UDZO', dmg]);
rmSync(disk, { recursive: true, force: true });
run('/usr/bin/codesign', ['--force', '--timestamp=none', '--sign', identity, dmg]);

const entry = async (file) => ({ name: file.split('/').pop(), size: statSync(file).size, sha256: await fileSha256(file) });
const record = { version, arch, identity, requirement, stamp, zip: await entry(zip), dmg: await entry(dmg) };
writeFileSync(join(OUT, `Stoat-${version}-mac.json`), `${JSON.stringify(record, null, 2)}\n`);

const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
console.log(`
Stoat ${version} Mac 版（${arch}）已经构建好，在 ${OUT}

  ${record.dmg.name}   ${mb(record.dmg.size)}   第一次安装
  ${record.zip.name}   ${mb(record.zip.size)}   自动更新
  ${record.zip.name.replace(/\.zip$/, '.json')}   给 publish-mac.mjs

签名：${identity}（${requirement}）
下一步：node installer/scripts/publish-mac.mjs（要在放着发布密钥的电脑上跑；在别的电脑上跑就把这三个文件拷过去，用 --from 指过去）`);
