/**
 * 准备 Mac 版的更新，和 publish.mjs 一样不上传任何东西：文件按服务器上的样子摆在 installer/build/publish-mac/，再打印上传顺序。
 *
 *   node installer/scripts/publish-mac.mjs [--from <文件夹>] [--allow-arch]
 *
 * 要在放着发布密钥（release-key.mjs 生成的，%USERPROFILE%\.stoat-release 或 ~/.stoat-release）的电脑上跑。
 * 输入是 build-mac.mjs 在 Mac 上打好的三个文件 Stoat-<版本>-mac.{zip,dmg,json}，默认在 installer/build/mac/；
 * 在别的电脑上打的就拷过来，用 --from 指过去。
 *
 *   1. 核对版本号、发布密钥、更新地址、CHANGELOG-mac.md（Mac 版自己的更新说明，和 Windows 的分开写）里这个版本的说明；zip 和 dmg 的 SHA-256 和构建记录一样；
 *      构建记录里程序的构建标记（版本、公钥、更新地址）和现在的一样；是 Stoat 那张证书签的；是通用包
 *      （单架构的包发出去，另一种芯片的 Mac 更新后就打不开了；真要发单架构加 --allow-arch）
 *   2. 写清单（升级包是 zip），用发布密钥签名
 *   3. 摆好 installer/build/publish-mac/：
 *        latest-mac.json（候选版是 latest-mac-dev.json）
 *        releases/<版本>/Stoat-<版本>-mac.zip
 *        releases/<版本>/Stoat-<版本>-mac.dmg
 *   4. 打印上传顺序：先 releases/<版本>/，清单最后
 *
 * Mac 版的清单和 Windows 的是两个文件，互不影响：Windows 客户端只读 latest.json，Mac 客户端只读 latest-mac.json。
 * Mac 客户端从一开始就读自己服务器上的更新地址，所以 Mac 的清单不用往 CDN 上放。
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { APP, changelogFile, changelogSection, channelOf, compiledPublicKey, downloadUrl, envelope, fileSha256, keyFile, macSigningCert, makeManifest, manifestFile, openEnvelope, publicHex, readKey, updateUrl } from './release-lib.mjs';

const BUILD = join(APP, 'installer', 'build');
const OUT = join(BUILD, 'publish-mac');
const args = process.argv.slice(2);
const fail = (message) => { console.error(`publish-mac: ${message}`); process.exit(1); };
const at = args.indexOf('--from');
const FROM = at === -1 ? join(BUILD, 'mac') : resolve(args[at + 1] ?? fail('--from 后面要跟文件夹'));

let UPDATE, DOWNLOAD, CERT;
try { UPDATE = updateUrl(); DOWNLOAD = downloadUrl(); CERT = macSigningCert(); } catch (error) { fail(error.message); }
if (!UPDATE) fail('没配更新地址：在 app/stoat.config.json 里写 updateUrl（照 stoat.config.example.json），或者设 STOAT_UPDATE_URL');
const split = DOWNLOAD !== '' && DOWNLOAD !== UPDATE;
if (split && UPDATE.startsWith('https:') && !DOWNLOAD.startsWith('https:')) fail(`更新地址是 HTTPS，安装包地址 ${DOWNLOAD} 也要是 HTTPS（客户端只连 HTTPS）`);

// 1. 核对
const version = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8')).version;
let channel;
try { channel = channelOf(version); } catch (error) { fail(error.message); }
const latestName = manifestFile(channel, 'mac');
if (!existsSync(keyFile())) fail(`没有发布密钥 ${keyFile()}；发布密钥在哪台电脑上，就在哪台上跑这个脚本`);
const key = readKey();
if (publicHex(key) !== compiledPublicKey()) fail(`发布密钥 ${keyFile()} 和客户端编译用的公钥（src-tauri/update-key.pub）不是一对`);
const notesFile = changelogFile('mac');
if (!existsSync(join(APP, notesFile))) fail(`没有 ${notesFile}：Mac 版的更新说明单独写在这里，不读 Windows 的 CHANGELOG.md`);
const changelog = readFileSync(join(APP, notesFile), 'utf8');
let section;
try { section = changelogSection(changelog, version, notesFile); } catch (error) { fail(error.message); }
const date = section.date ?? new Date().toISOString().slice(0, 10);

const recordFile = join(FROM, `Stoat-${version}-mac.json`);
if (!existsSync(recordFile)) fail(`没有 ${recordFile}：先在 Mac 上跑 node installer/scripts/build-mac.mjs，再把 installer/build/mac/ 里的三个文件拷过来`);
const record = JSON.parse(readFileSync(recordFile, 'utf8'));
if (record.version !== version) fail(`构建记录是 ${record.version} 的，不是 ${version}`);
if (record.stamp?.version !== version) fail(`包里的程序是 ${record.stamp?.version} 编译的，不是 ${version}`);
if (record.stamp?.key !== compiledPublicKey()) fail('包里的程序编译时用的发布公钥和现在的不一样：在 Mac 上重新构建');
if (record.stamp?.url !== UPDATE) fail(`包里的程序编译时的更新地址是「${record.stamp?.url ?? '（没有）'}」，不是 ${UPDATE}：检查 Mac 上的 app/stoat.config.json 后重新构建`);
if (!String(record.requirement).includes('certificate leaf')) fail(`包的签名不是按证书认的（${record.requirement}）：在 Mac 上用 build-mac.mjs 重新构建`);
if (!String(record.requirement).toLowerCase().includes(`h"${CERT}"`)) fail(`包不是用 Stoat 的证书（${CERT}）签的：${record.requirement}。换了证书所有用户都要重新给麦克风权限`);
if (record.arch !== 'universal' && !args.includes('--allow-arch')) fail(`包只有 ${record.arch} 一种架构：另一种芯片的 Mac 更新后会打不开。去掉 --arch 重新构建通用包；确定要发就加 --allow-arch`);
for (const kind of ['zip', 'dmg']) {
  const file = join(FROM, record[kind].name);
  if (!existsSync(file)) fail(`没有 ${file}`);
  if (await fileSha256(file) !== record[kind].sha256) fail(`${record[kind].name} 和构建记录对不上（拷坏了，或者不是这次构建的）`);
}

// 2. 清单
const base = `releases/${version}`;
const path = `${base}/${record.zip.name}`;
let manifest;
try {
  manifest = makeManifest({ version, date, notes: section.notes, package: { path, ...(split ? { url: `${DOWNLOAD}/${path}` } : {}), size: record.zip.size, sha256: record.zip.sha256 } }, 'mac');
} catch (error) { fail(error.message); }
const latest = envelope(manifest, key);
const opened = openEnvelope(latest, compiledPublicKey());
if (opened.version !== version || opened.channel !== channel || opened.package.url !== manifest.package.url) fail(`${latestName} 读不回来`);

// 3. 摆好
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, base), { recursive: true });
for (const kind of ['zip', 'dmg']) {
  copyFileSync(join(FROM, record[kind].name), join(OUT, base, record[kind].name));
  if (await fileSha256(join(OUT, base, record[kind].name)) !== record[kind].sha256) fail(`复制时 ${record[kind].name} 变了`);
}
writeFileSync(join(OUT, latestName), latest);

// 4. 接下来做什么
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
const candidate = channel === 'dev';
const files = split ? DOWNLOAD : UPDATE;
console.log(`
Stoat ${version} Mac 版（${date}，${candidate ? '测试版渠道' : '正式版'}）已经摆在 ${OUT}

  ${latestName}
  ${base}/${record.zip.name}   ${mb(record.zip.size)}  sha256 ${record.zip.sha256}   自动更新
  ${base}/${record.dmg.name}   ${mb(record.dmg.size)}  sha256 ${record.dmg.sha256}   第一次安装（下载链接给新用户）

按这个顺序上传：
  1. ${base}/ 里的两个文件传到 ${files}/${base}/（和 Windows 的安装程序放在同一个文件夹里没关系）。
     在浏览器里打开 ${files}/${path} 确认能下载${split ? '，再刷新 CDN 缓存（新文件一般不用）' : ''}。
     这个版本也发 Windows 版时，两边都传完后打开 ${files}/${base}/ 核对四个文件都在：Stoat-Setup-${version}.exe、CHANGELOG.md、${record.zip.name}、${record.dmg.name}（先传的那边不能被后传的整个文件夹换掉）。
  2. 最后把 ${latestName} 放到 ${UPDATE}/：先传成 ${latestName}.new 再改名成 ${latestName}，免得有客户端读到半个文件。
     从这一刻起，${candidate ? '选了测试版的 Mac 客户端' : '装好的 Mac 客户端'}就会找到 ${version}。Windows 的 latest.json 不用动。
     确认：curl -s ${UPDATE}/${latestName} 里的 version 是 ${version}
${split ? `  Mac 的清单只放在 ${UPDATE}/，不用往 CDN 上放（没有只认 CDN 的老 Mac 客户端）。\n` : ''}
什么都没上传。`);
