/**
 * 生成发布密钥，只做一次。
 *
 *   node installer/scripts/release-key.mjs
 *
 * 私钥写到 %USERPROFILE%\.stoat-release\update-key.pem（STOAT_RELEASE_HOME 可以换文件夹），在仓库外面；
 * 公钥写进 src-tauri/update-key.pub，客户端编译时带上它，这个文件要提交。再运行一次只核对两半是不是一对，
 * 不会生成第二把：装好的客户端只认第一把。
 */

import { existsSync, writeFileSync } from 'node:fs';
import { PUBLIC_KEY_FILE, compiledPublicKey, keyFile, makeKey, publicHex, readKey } from './release-lib.mjs';

const path = keyFile();
if (existsSync(path)) {
  const ours = publicHex(readKey(path));
  const compiled = compiledPublicKey();
  console.log(`发布密钥在 ${path}`);
  console.log(`公钥 ${ours}`);
  if (compiled !== ours) {
    console.error(`${PUBLIC_KEY_FILE} 里是 ${compiled ?? '空的'}，不是这把钥匙的公钥`);
    process.exit(1);
  }
  console.log('客户端编译用的是同一把');
} else {
  const hex = makeKey(path);
  writeFileSync(PUBLIC_KEY_FILE, `${hex}\n`);
  console.log(`生成了发布密钥：${path}`);
  console.log(`公钥写进了 ${PUBLIC_KEY_FILE}，请提交这个文件`);
  console.log('请把私钥另外备份好（离线保存）：装好的客户端只认这把钥匙签的更新，丢了就只能让大家手动装新的安装程序。');
}
