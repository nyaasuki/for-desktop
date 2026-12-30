/**
 * 准备一个版本，放到更新服务器上。不上传任何东西：文件按服务器上的样子摆在 installer/build/publish/，
 * 再打印上传的顺序。
 *
 *   node installer/scripts/publish.mjs [--skip-build] [--skip-app] [--level <1-19>] [--no-webview2]
 *
 * 版本号决定渠道：正式版（0.2.0）写 latest.json，所有客户端都读；候选版（0.2.1-rc.1）写 latest-dev.json，
 * 只有设置里选了「测试版」的客户端读。一次只写自己渠道的那个文件，发候选版不会碰 latest.json。
 *
 *   1. 核对三处版本号、发布密钥、更新地址、CHANGELOG.md（Windows 版的更新说明）里这个版本的说明（构建完还核对包里的 Stoat.exe 自己带的版本、公钥和更新地址）
 *   2. 构建安装程序（build.mjs，带上给的选项）；--skip-build 用 installer/build/ 里已有的
 *   3. 写清单，用发布密钥签名（release-key.mjs 生成的，%USERPROFILE%\.stoat-release）
 *   4. 摆好 installer/build/publish/：
 *        latest.json（候选版是 latest-dev.json）
 *        releases/<版本>/Stoat-Setup-<版本>.exe
 *        releases/<版本>/CHANGELOG.md
 *   5. 打印上传顺序：先 releases/<版本>/，清单最后
 *
 * 清单和安装包放在一起（对象存储的公开地址，不缓存）。清单里总是写安装包的完整地址：从别处跳转过来、或者读到另放的一份清单的
 * 客户端（0.2.9 到 0.2.12 编进去的更新地址是聊天服务器的 /update/，那里跳转到这里）也从这个地址下载，不会去清单那台服务器上找。
 * 0.2.8 及以前的客户端只认相对路径，多出来的完整地址不管。
 * 要分开放也行：stoat.config.json 里 downloadUrl（安装包）和 updateUrl（清单）写不一样的地址。
 */

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP, buildStamp, bundledFile, changelogFile, changelogSection, channelOf, compiledPublicKey, downloadUrl, envelope, fileSha256, keyFile, makeManifest, manifestFile, openEnvelope, publicHex, readKey, setupIndex, updateUrl } from './release-lib.mjs';

const INSTALLER = join(APP, 'installer');
const BUILD = join(INSTALLER, 'build');
const OUT = join(BUILD, 'publish');
const args = process.argv.slice(2);
const fail = (message) => { console.error(`publish: ${message}`); process.exit(1); };
// 更新地址不在仓库里：app/stoat.config.json 的 updateUrl 或 STOAT_UPDATE_URL（客户端编译时用同一个）。
// 安装包另放的话是 downloadUrl 或 STOAT_DOWNLOAD_URL（只有这个脚本用）
let UPDATE, DOWNLOAD;
try { UPDATE = updateUrl(); DOWNLOAD = downloadUrl(); } catch (error) { fail(error.message); }
if (!UPDATE) fail('没配更新地址：在 app/stoat.config.json 里写 updateUrl（照 stoat.config.example.json），或者设 STOAT_UPDATE_URL');
const split = DOWNLOAD !== '' && DOWNLOAD !== UPDATE;
const FILES = DOWNLOAD || UPDATE;
// 客户端按更新地址决定只连 HTTPS：更新地址是 HTTPS 时，安装包放在本机 HTTP 上它是下载不了的
if (split && UPDATE.startsWith('https:') && !DOWNLOAD.startsWith('https:')) fail(`更新地址是 HTTPS，安装包地址 ${DOWNLOAD} 也要是 HTTPS（客户端只连 HTTPS）`);

// 1. 版本号三处一致：客户端拿清单里的版本和自己编译时的版本比
const version = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')).version;
const cargo = /^version = "([^"]+)"/m.exec(readFileSync(join(APP, 'src-tauri', 'Cargo.toml'), 'utf8'))?.[1];
const setupCargo = /^version = "([^"]+)"/m.exec(readFileSync(join(INSTALLER, 'Cargo.toml'), 'utf8'))?.[1];
if (cargo !== version || setupCargo !== version) fail(`版本号不一致：app/package.json ${version}，src-tauri/Cargo.toml ${cargo}，installer/Cargo.toml ${setupCargo}`);
let channel;
try { channel = channelOf(version); } catch (error) { fail(error.message); }
const latestName = manifestFile(channel);

// 密钥先查：免得构建完才发现没有
if (!existsSync(keyFile())) fail(`没有发布密钥 ${keyFile()}；先运行一次 node installer/scripts/release-key.mjs`);
const key = readKey();
if (publicHex(key) !== compiledPublicKey()) fail(`发布密钥 ${keyFile()} 和客户端编译用的公钥（src-tauri/update-key.pub）不是一对`);

// Windows 版的更新说明（Mac 版的在 CHANGELOG-mac.md，publish-mac.mjs 读）
const changelog = readFileSync(join(APP, changelogFile()), 'utf8');
let section;
try { section = changelogSection(changelog, version, changelogFile()); } catch (error) { fail(error.message); }
const date = section.date ?? new Date().toISOString().slice(0, 10);

// 2. 安装程序
if (!args.includes('--skip-build')) {
  const passed = args.filter((arg, at) => arg === '--skip-app' || arg === '--no-webview2' || arg === '--level' || args[at - 1] === '--level');
  const build = spawnSync(process.execPath, [join(INSTALLER, 'scripts', 'build.mjs'), ...passed], { stdio: 'inherit' });
  if (build.status !== 0) fail('构建失败');
}
const setup = join(BUILD, `Stoat-Setup-${version}.exe`);
if (!existsSync(setup)) fail(`没有 ${setup}：先构建（去掉 --skip-build）`);
const carried = setupIndex(setup);
if (carried.version !== version) fail(`安装程序是 ${carried.version}，不是 ${version}：重新构建`);
// 构建记录里写着带没带 WebView2 引导程序（--skip-build 用的旧包可能没带）
const built = join(BUILD, `Stoat-Setup-${version}.json`);
const webview2 = existsSync(built) ? JSON.parse(readFileSync(built, 'utf8')).webview2 : undefined;
if (webview2 !== '带了') console.warn(`\n!! 注意：这个安装包${webview2 ? `没带 WebView2 引导程序（${webview2.replace(/^没带（|）$/g, '')}）` : '不知道带没带 WebView2 引导程序（没有构建记录，或是旧脚本打的）'}，WebView2 太旧的电脑上安装程序只能打开下载链接\n`);
// 包里真正的客户端：编译时的版本和公钥都要对（--skip-build / --skip-app 可能用了旧的程序，发出去就再也收不到更新）
const client = bundledFile(setup, 'Stoat.exe');
if (!client) fail('安装程序里没有 Stoat.exe');
const stamp = buildStamp(client);
if (!stamp) fail('包里的 Stoat.exe 没有构建标记（太旧的构建）：去掉 --skip-app / --skip-build 重新构建');
if (stamp.version !== version) fail(`包里的 Stoat.exe 是 ${stamp.version} 编译的，不是 ${version}：重新构建客户端`);
if (stamp.key !== compiledPublicKey()) fail('包里的 Stoat.exe 编译时用的发布公钥和现在的不一样：重新构建客户端');
if (stamp.url !== UPDATE) fail(`包里的 Stoat.exe 编译时的更新地址是「${stamp.url ?? '（没有）'}」，不是 ${UPDATE}：检查 app/stoat.config.json 后重新构建客户端`);

// 3. 清单
const base = `releases/${version}`;
const path = `${base}/Stoat-Setup-${version}.exe`;
let manifest;
try {
  manifest = makeManifest({ version, date, notes: section.notes, package: { path, url: `${FILES}/${path}`, size: statSync(setup).size, sha256: await fileSha256(setup) } });
} catch (error) { fail(error.message); }
const latest = envelope(manifest, key);
// 按客户端的方式读回来，用客户端编译用的公钥
const opened = openEnvelope(latest, compiledPublicKey());
if (opened.version !== version || opened.channel !== channel || opened.package.url !== manifest.package.url) fail(`${latestName} 读不回来`);

// 4. 摆好
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, base), { recursive: true });
copyFileSync(setup, join(OUT, manifest.package.path));
writeFileSync(join(OUT, base, 'CHANGELOG.md'), changelog);
writeFileSync(join(OUT, latestName), latest);
writeFileSync(join(BUILD, `release-notes-${version}.md`), `${section.notes}\n`);
if (await fileSha256(join(OUT, manifest.package.path)) !== manifest.package.sha256) fail('复制时安装程序变了');

// 5. 接下来做什么
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
// Mac 版（publish-mac.mjs）的 zip、dmg 也放在同一个 releases/<版本>/ 里：先传的那边不能被后传的整个文件夹换掉
const MAC_TOO = (where) => `这个版本也发 Mac 版时，两边都传完后打开 ${where}/${base}/ 核对四个文件都在：Stoat-Setup-${version}.exe、CHANGELOG.md、Stoat-${version}-mac.zip、Stoat-${version}-mac.dmg。`;
const candidate = channel === 'dev';
console.log(`
Stoat ${version}（${date}，${candidate ? '测试版渠道' : '正式版'}）已经摆在 ${OUT}

  ${latestName}
  ${manifest.package.path}   ${mb(manifest.package.size)}  sha256 ${manifest.package.sha256}
  ${base}/CHANGELOG.md
${split ? `
清单和安装包分开放：清单在 ${UPDATE}/，安装包在 ${DOWNLOAD}/
（清单里写了安装包的完整地址 ${manifest.package.url}）

按这个顺序上传：
  1. 整个 ${base}/ 文件夹传到 ${DOWNLOAD}/。在浏览器里打开上面那个完整地址，确认能下载。
     ${MAC_TOO(DOWNLOAD)}
  2. 最后把 ${latestName} 放到 ${UPDATE}/：从这一刻起，${candidate ? '选了测试版的客户端' : '装好的客户端'}就会找到 ${version}。
     放在自己的服务器上时先传成 ${latestName}.new 再改名，免得有客户端读到半个文件；对象存储直接覆盖就行。${candidate ? '\n     latest.json 不用动：正式版的客户端看不到候选版。' : ''}` : `
按这个顺序上传到 ${UPDATE}/：
  1. 整个 ${base}/ 文件夹。在浏览器里打开 ${manifest.package.url} 确认能下载。
     ${MAC_TOO(UPDATE)}
  2. 最后传 ${latestName}（直接覆盖旧的）：从它传上去那一刻起，${candidate ? '选了测试版的客户端' : '装好的客户端'}就会找到 ${version}。${candidate ? '\n     latest.json 不用动：正式版的客户端看不到候选版。' : ''}`}
  3. 确认：curl -s ${UPDATE}/${latestName} 里的 version 是 ${version}。还是旧的就是地址前面有缓存，要刷新 ${latestName} 的缓存。${split ? '' : `
     0.2.9 到 0.2.12 读的是聊天服务器的 /update/${latestName}：curl -sI 看它，是 302 跳到 ${UPDATE}/ 就不用管；
     不是的话，同一个 ${latestName} 也要放到那里（先传成 ${latestName}.new 再改名），不然这些客户端看不到 ${version}。`}
${candidate ? '  4. 候选版不用在 GitHub 上发布。' : `  4. 在版本提交上打标签 v${version} 并推送标签，然后在 GitHub（nyaasuki/for-desktop）上建 release，
     说明贴 ${join(BUILD, `release-notes-${version}.md`)} 的内容。不要挂安装程序。`}

什么都没上传。`);
