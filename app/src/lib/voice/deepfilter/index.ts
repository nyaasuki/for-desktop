import modelUrl from "./assets/DeepFilterNet3_onnx.model?url";
import wasmUrl from "./assets/df_bg.wasm?url";
import workletUrl from "./worklet.ts?worker&url";

import type {
  DeepFilterEvent,
  DeepFilterMessage,
  DeepFilterProcessorOptions,
} from "./types";

/**
 * DeepFilterNet3 only runs at this sample rate
 */
export const DEEPFILTER_SAMPLE_RATE = 48000;

/**
 * Default attenuation limit in dB
 */
export const DEFAULT_ATTENUATION_LIMIT = 100;

let assets:
  | Promise<{ wasmModule: WebAssembly.Module; modelBytes: ArrayBuffer }>
  | undefined;

const registeredContexts = new WeakSet<BaseAudioContext>();

async function fetchBytes(url: string) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`);
  }
  return response.arrayBuffer();
}

async function compile(url: string) {
  if (WebAssembly.compileStreaming) {
    try {
      return await WebAssembly.compileStreaming(fetch(url));
    } catch {
      // wrong content type, or streaming unsupported: fall through
    }
  }
  return WebAssembly.compile(await fetchBytes(url));
}

/**
 * Compile the module and fetch the model once per page. Both files ship
 * inside the app, so this never touches the network.
 */
function loadAssets() {
  assets ??= (async () => {
    const [wasmModule, modelBytes] = await Promise.all([compile(wasmUrl), fetchBytes(modelUrl)])
    return { wasmModule, modelBytes }
  })().catch((error) => {
    // allow a retry on the next call
    assets = undefined;
    throw error;
  });

  return assets;
}

/**
 * Whether DeepFilterNet can run in the given context
 */
export function isDeepFilterSupported(context: BaseAudioContext) {
  return (
    typeof WebAssembly !== "undefined" &&
    typeof AudioWorkletNode !== "undefined" &&
    context.sampleRate === DEEPFILTER_SAMPLE_RATE
  );
}

/**
 * Audio node running DeepFilterNet3 noise suppression
 */
export class DeepFilterNode extends AudioWorkletNode {
  /**
   * Resolves once the model is running, rejects if it failed to start
   */
  readonly ready: Promise<void>;

  private constructor(
    context: BaseAudioContext,
    processorOptions: DeepFilterProcessorOptions,
  ) {
    super(context, "deepfilter-processor", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: "explicit",
      outputChannelCount: [1],
      processorOptions,
    });

    this.ready = new Promise((resolve, reject) => {
      this.port.onmessage = (event: MessageEvent<DeepFilterEvent>) => {
        if (event.data.type === "ready") resolve();
        else if (event.data.type === "error") {
          reject(new Error(event.data.reason));
        }
      };
    });
  }

  /**
   * Load the worklet and model, then create a node
   */
  static async create(
    context: BaseAudioContext,
    attenuationLimit = DEFAULT_ATTENUATION_LIMIT,
  ) {
    if (!isDeepFilterSupported(context)) {
      throw new Error(
        `DeepFilterNet is not supported here (sample rate ${context.sampleRate} Hz)`,
      );
    }

    const [{ wasmModule, modelBytes }] = await Promise.all([
      loadAssets(),
      registeredContexts.has(context)
        ? Promise.resolve()
        : context.audioWorklet.addModule(workletUrl).then(() => {
            registeredContexts.add(context);
          }),
    ]);

    return new DeepFilterNode(context, {
      wasmModule,
      // each processor takes its own copy of the model
      modelBytes: modelBytes.slice(0),
      attenuationLimit,
    });
  }

  /**
   * Change how much noise is removed, in dB
   */
  setAttenuationLimit(value: number) {
    this.send({ type: "setAttenuationLimit", value });
  }

  /**
   * Pass audio through untouched
   */
  setBypass(value: boolean) {
    this.send({ type: "setBypass", value });
  }

  private send(message: DeepFilterMessage) {
    this.port.postMessage(message);
  }
}
