# 回声消除实测工具

## aec-test.mjs：在真实客户端（WebView2）里外放自测
从扬声器放语音样噪声（响一秒停一秒），录麦克风，对比响和停时的音量，看「客户端的播放方式」和「audio 元素」两种方式回声有没有被消掉。回声和底噪一样大也能判（云端加底噪验证过）。约一分钟，不保存录音。`--verbose` 打印每个循环的数。
用法和注意事项见脚本开头的注释（客户端要带 `--remote-debugging-port=9222` 启动，不能戴耳机，不要在通话里）。

## cloud-page.html / cloud-run.cjs：云端 Linux 上用虚拟声卡测 Chromium
PulseAudio 搭一条「扬声器 → 房间 → 麦克风」的假声学路径（Chromium 不认 monitor 源，要 remap 一下）：

    export XDG_RUNTIME_DIR=/tmp/aec/run; mkdir -p $XDG_RUNTIME_DIR; pulseaudio -D --exit-idle-time=-1
    pactl load-module module-null-sink sink_name=spk rate=48000
    pactl load-module module-null-sink sink_name=room rate=48000
    pactl load-module module-loopback source=spk.monitor sink=room latency_msec=40 adjust_time=0   # 不关 adjust_time，10 秒后回环会变速，回声消除就失效了
    pactl load-module module-remap-source master=room.monitor source_name=mic
    pactl set-default-sink spk; pactl set-default-source mic; pactl set-sink-volume room 50%
    node cloud-run.cjs '[["livekit",true],["element",true]]'      # [播放方式, echoCancellation, 可选输出设备名]

Playwright 要 `channel: 'chromium'` 并去掉默认的 `--mute-audio`。`EXTRA="--disable-features=ChromeWideEchoCancellation"` 可以模拟这个功能没开的浏览器。

## 2026-12-07 云端结果（Chromium 158，回声原始 -37.4 dBFS）
| 播放方式 | echoCancellation | 剩余 |
|---|---|---|
| 客户端的方式（WebAudio 混音） | true | -70.6 |
| 同上 | 'remote-only' | -37.8（没消） |
| audio 元素 | true | -75.9 |
| 客户端的方式 + 非默认扬声器（元素和 AudioContext 都 setSinkId，LiveKit 2.26.2 就是这么做的） | true | -59.2 |
| 只给 AudioContext setSinkId、元素留在默认设备 | true | -37.8（没消） |
| 客户端的方式，关掉 ChromeWideEchoCancellation | true | -37.9（没消） |
| audio 元素，关掉 ChromeWideEchoCancellation | true | -59.7 |
| 同时说话：近端单独 -35.7，近端 + 回声开消除 | true | -38.7（近端被压约 3 dB） |

## 2026-12-07 用户电脑第一次实测（旧版脚本，无结论）
正式安装的 0.2.4，WebView2 158.0.4370.61，Windows build 26300；播放 HK SoundSticks 4，录音 Razer Seiren Mini。
底噪 -43.3，放声 -40.2（只高 3 dB），开回声消除两种方式都是 -53。麦克风几乎录不到音箱，所以改成了现在这版「响一秒停一秒」的测法。
