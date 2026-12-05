# 游戏识别表

`detectable.json` 是从 [OpenAsar/arrpc](https://github.com/OpenAsar/arrpc)（MIT）的 `src/process/detectable.json` 精简来的，
原始数据是 Discord 公开的可识别游戏列表。只留了 Windows 上的游戏，每项是 `[名字, [可执行文件...], Steam AppID?]`，
可执行文件名已经转成小写，`>` 开头的表示必须完全一致（arRPC 的约定），带 `/` 的表示要连同上一级目录一起匹配。

更新：下载新的 arRPC detectable.json，用下面的脚本重新生成。

```python
import json
d = json.load(open('detectable.json'))
out = []
for x in d:
    ex = [e['name'].lower() for e in x.get('executables') or [] if e.get('os') == 'win32' and not e.get('is_launcher')]
    if not ex: continue
    steam = next((s['id'] for s in x.get('third_party_skus') or [] if s.get('distributor') == 'steam'), None)
    out.append([x['name'], ex] + ([steam] if steam else []))
json.dump(out, open('out.json', 'w'), ensure_ascii=False, separators=(',', ':'))
```
