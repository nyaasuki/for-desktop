// Compatibility layer injected into the Stoat web app.
//
// for-web talks to the desktop shell only through `window.native` and
// `window.desktopConfig`. The Electron shell exposed them from a preload
// script; here the Tauri shell injects objects with the same shape, so
// for-web runs unchanged.
//
// `__STOAT_INIT__` is prepended by `lib.rs` and holds:
//   origin, config, configStamp, versions { desktop, tauri, webview },
//   sysAudio { supported, mode }
/* global __STOAT_INIT__, window, document, navigator, location, localStorage, console, getComputedStyle, AudioContext, AudioWorkletNode, URL, Blob, performance */
(function () {
  "use strict";

  const INIT = __STOAT_INIT__;

  // Only the instance itself gets the bridge
  if (window.top !== window || location.origin !== INIT.origin) return;

  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);

  /* ------------------------------------------------------------------ */
  /* desktopConfig                                                       */
  /* ------------------------------------------------------------------ */

  // `desktopConfig.get()` is synchronous. The init script is fixed when the
  // window is created, so a reload would see the config from app start.
  // Keep the newest copy in localStorage too, stamped with the time of change.
  const CONFIG_KEY = "stoat-desktop:config";
  let config = INIT.config;
  let configStamp = INIT.configStamp;

  try {
    const saved = JSON.parse(localStorage.getItem(CONFIG_KEY) || "null");
    if (saved && saved.stamp > configStamp) {
      config = saved.config;
      configStamp = saved.stamp;
    }
  } catch {
    /* ignore */
  }

  function applyConfig(next, stamp) {
    config = next;
    configStamp = stamp;
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify({ config, stamp }));
    } catch {
      /* ignore */
    }
    applySpellcheck();
  }

  function applySpellcheck() {
    if (document.documentElement) {
      document.documentElement.spellcheck = !!config.spellchecker;
    }
  }
  document.addEventListener("DOMContentLoaded", applySpellcheck);

  // and catch up with the shell once IPC is available
  invoke("config_get")
    .then(({ config, stamp }) => applyConfig(config, stamp))
    .catch(console.error);

  const desktopConfig = {
    get: () => config,
    set: (patch) => {
      applyConfig({ ...config, ...patch }, Date.now());
      invoke("config_set", { patch }).catch(console.error);
    },
    getAutostart: () => invoke("get_autostart"),
    setAutostart: (value) => invoke("set_autostart", { value }),
  };

  /* ------------------------------------------------------------------ */
  /* native                                                              */
  /* ------------------------------------------------------------------ */

  // stoat:// links wait in the shell until the page confirms it followed them
  let onNavigate;
  async function takeNavigation() {
    const pending = await invoke("take_navigation");
    if (pending && onNavigate) {
      onNavigate(pending.target);
      await invoke("navigation_done", { id: pending.id });
    }
  }

  const chromeVersion = () =>
    (navigator.userAgent.match(/(?:Chrome|Edg)\/([\d.]+)/) || [])[1] ||
    "unknown";

  const native = {
    versions: {
      desktop: () => INIT.versions.desktop,
      // for-web shows "electron, node, chrome" in settings; show what we
      // actually run on instead
      electron: () => `Tauri ${INIT.versions.tauri}`,
      node: () => `WebView2 ${INIT.versions.webview}`,
      chrome: () => chromeVersion(),
    },

    minimise: () => invoke("minimise"),
    maximise: () => invoke("maximise"),
    close: () => invoke("close"),

    setBadgeCount: (count) => invoke("set_badge_count", { count }),

    // `onceScreenPicker` / `screenPickerCallback` are left out on purpose:
    // WebView2 shows its own screen picker, and for-web only opens its own
    // picker modal when `onceScreenPicker` exists.

    // Linux (Wayland) only in the Electron shell
    isWayland: async () => false,
    destroyVirtualMic: async () => {},

    onNavigate: (callback) => {
      onNavigate = callback;
      void takeNavigation();
    },
  };

  Object.defineProperty(window, "native", { value: Object.freeze(native) });
  Object.defineProperty(window, "desktopConfig", {
    value: Object.freeze(desktopConfig),
  });

  // Hooks the shell calls with `eval`
  Object.defineProperty(window, "__STOAT_DESKTOP__", {
    value: Object.freeze({
      onConfig: (next, stamp) => applyConfig(next, stamp),
      navigate: () => {
        if (onNavigate) void takeNavigation();
      },
    }),
  });

  /* ------------------------------------------------------------------ */
  /* Title bar dragging                                                  */
  /* ------------------------------------------------------------------ */

  // for-web marks its title bar with `-webkit-app-region: drag`. WebView2
  // handles that natively when non-client region support is on (wry turns it
  // on); this is a fallback for runtimes where it isn't. When the native
  // path works, the mousedown never reaches the page and this does nothing.
  function appRegion(el) {
    for (; el && el.nodeType === 1; el = el.parentElement) {
      const style = getComputedStyle(el);
      const region =
        style.getPropertyValue("app-region") ||
        style.getPropertyValue("-webkit-app-region");
      if (region === "drag" || region === "no-drag") return region;
    }
    return "none";
  }

  document.addEventListener(
    "mousedown",
    (e) => {
      if (e.button !== 0 || appRegion(e.target) !== "drag") return;
      e.preventDefault();
      if (e.detail === 2) invoke("maximise");
      else invoke("start_drag");
    },
    true,
  );

  /* ------------------------------------------------------------------ */
  /* Screen share: system audio                                          */
  /* ------------------------------------------------------------------ */

  // Modes (set with localStorage "stoat-desktop:sysaudio", or the
  // STOAT_SYSAUDIO environment variable):
  //   auto     - use WebView2's audio if it gave us any, else capture natively
  //   webview2 - only what WebView2 gives
  //   native   - always replace with native capture (WASAPI process loopback,
  //              which leaves out this app's own sound, so call audio is not
  //              sent back to the call)
  function sysAudioMode() {
    return (
      localStorage.getItem("stoat-desktop:sysaudio") ||
      INIT.sysAudio.mode ||
      "auto"
    );
  }

  const WORKLET = `
class StoatPcmPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.offset = 0;
    this.buffered = 0;
    this.port.onmessage = (e) => {
      this.queue.push(e.data);
      this.buffered += e.data.length / 2;
      // keep latency bounded: drop the oldest audio past ~200 ms
      while (this.buffered > 9600 && this.queue.length > 1) {
        const old = this.queue.shift();
        this.buffered -= (old.length - this.offset) / 2;
        this.offset = 0;
      }
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0];
    const l = out[0], r = out[1] || out[0];
    for (let i = 0; i < l.length; i++) {
      const chunk = this.queue[0];
      if (!chunk) { l[i] = 0; r[i] = 0; continue; }
      l[i] = chunk[this.offset];
      r[i] = chunk[this.offset + 1];
      this.offset += 2;
      this.buffered -= 1;
      if (this.offset >= chunk.length) { this.queue.shift(); this.offset = 0; }
    }
    return true;
  }
}
registerProcessor("stoat-pcm-player", StoatPcmPlayer);
`;

  // Native capture sends 48 kHz stereo f32 PCM through a Tauri channel
  async function nativeSystemAudioTrack() {
    const ctx = new AudioContext({ sampleRate: 48000 });
    const dest = ctx.createMediaStreamDestination();

    let push;
    try {
      const url = URL.createObjectURL(
        new Blob([WORKLET], { type: "application/javascript" }),
      );
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(ctx, "stoat-pcm-player", {
        numberOfInputs: 0,
        outputChannelCount: [2],
      });
      node.connect(dest);
      push = (samples) => node.port.postMessage(samples, [samples.buffer]);
    } catch (err) {
      // e.g. a Content-Security-Policy that blocks blob: worklets
      console.warn(
        "[stoat-desktop] AudioWorklet unavailable, using ScriptProcessor",
        err,
      );
      const queue = [];
      let offset = 0;
      const node = ctx.createScriptProcessor(2048, 0, 2);
      node.onaudioprocess = (e) => {
        const l = e.outputBuffer.getChannelData(0);
        const r = e.outputBuffer.getChannelData(1);
        for (let i = 0; i < l.length; i++) {
          const chunk = queue[0];
          if (!chunk) {
            l[i] = 0;
            r[i] = 0;
            continue;
          }
          l[i] = chunk[offset];
          r[i] = chunk[offset + 1];
          offset += 2;
          if (offset >= chunk.length) {
            queue.shift();
            offset = 0;
          }
        }
      };
      node.connect(dest);
      push = (samples) => {
        queue.push(samples);
        while (queue.length > 12) {
          queue.shift();
          offset = 0;
        }
      };
    }

    // A minimal Tauri channel: messages carry an index and may arrive out of order
    let next = 0;
    const early = new Map();
    const deliver = (data) => {
      if (data instanceof ArrayBuffer) push(new Float32Array(data));
      else if (Array.isArray(data))
        push(new Float32Array(new Uint8Array(data).buffer));
    };
    const channelId = window.__TAURI_INTERNALS__.transformCallback((msg) => {
      if (msg.end) return;
      early.set(msg.index, msg.message);
      while (early.has(next)) {
        deliver(early.get(next));
        early.delete(next);
        next++;
      }
    });

    const started = performance.now();
    await invoke("sysaudio_start", { onChunk: `__CHANNEL__:${channelId}` });
    console.info(
      `[stoat-desktop] native capture started in ${Math.round(performance.now() - started)} ms`,
    );

    const [track] = dest.stream.getAudioTracks();
    const stop = () => {
      invoke("sysaudio_stop").catch(console.error);
      window.__TAURI_INTERNALS__.unregisterCallback?.(channelId);
      ctx.close().catch(() => {});
    };
    const originalStop = track.stop.bind(track);
    track.stop = () => {
      stop();
      originalStop();
    };
    track.addEventListener("ended", stop);
    console.info("[stoat-desktop] using native system audio capture");
    return track;
  }

  const mediaDevices = navigator.mediaDevices;
  if (mediaDevices && mediaDevices.getDisplayMedia) {
    const originalGetDisplayMedia =
      mediaDevices.getDisplayMedia.bind(mediaDevices);

    mediaDevices.getDisplayMedia = async function (options) {
      console.info("[stoat-desktop] getDisplayMedia: opening picker", options);
      const stream = await originalGetDisplayMedia(options);
      const mode = sysAudioMode();
      const audioRequested = !!(options && options.audio);
      const webviewAudio = stream.getAudioTracks();

      console.info(
        `[stoat-desktop] getDisplayMedia: audio requested=${audioRequested}, ` +
          `WebView2 audio tracks=${webviewAudio.length}, mode=${mode}`,
      );

      const useNative =
        audioRequested &&
        INIT.sysAudio.supported &&
        (mode === "native" || (mode === "auto" && webviewAudio.length === 0));

      if (useNative) {
        try {
          const track = await nativeSystemAudioTrack();
          for (const t of webviewAudio) {
            t.stop();
            stream.removeTrack(t);
          }
          stream.addTrack(track);
          // stop capturing when the shared screen goes away
          for (const v of stream.getVideoTracks()) {
            v.addEventListener("ended", () => track.stop());
          }
        } catch (err) {
          console.error("[stoat-desktop] native system audio failed", err);
        }
      }

      return stream;
    };
  }
})();
