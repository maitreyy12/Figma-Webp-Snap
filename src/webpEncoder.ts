import webpEncoderFactory, { type EncodeOptions, type WebPModule } from "@jsquash/webp/codec/enc/webp_enc.js";
import webpEncWasm from "@jsquash/webp/codec/enc/webp_enc.wasm";
import { defaultOptions } from "@jsquash/webp/meta.js";
import { initEmscriptenModule } from "@jsquash/webp/utils.js";
import * as UPNG from "upng-js";

const SMALL_UI_PIXEL_THRESHOLD = 262_144; // 512 x 512 px
const LOSSLESS_PRESET: Partial<EncodeOptions> = {
  lossless: 1,
  quality: 75,
  method: 4,
};

let encoderPromise: Promise<WebPModule> | null = null;

/**
 * Lazily compiles and caches the bundled libwebp WASM module for offline encoding.
 */
async function getWebpEncoder(): Promise<WebPModule> {
  encoderPromise ??= (async () => {
    const wasmModule = await WebAssembly.compile(new Uint8Array(webpEncWasm));
    return await initEmscriptenModule(webpEncoderFactory, wasmModule, {
      locateFile: (path: string) => path,
    });
  })().catch((reason: unknown) => {
    encoderPromise = null;
    throw reason;
  });
  return encoderPromise;
}

function decodePngToRgba(pngData: Uint8Array): { width: number; height: number; rgba: Uint8Array<ArrayBuffer> } {
  try {
    const buffer = new Uint8Array(pngData).buffer;
    const decoded = UPNG.decode(buffer);
    const frames = UPNG.toRGBA8(decoded);
    if (!frames.length || decoded.width <= 0 || decoded.height <= 0) {
      throw new Error("Couldn't decode rendered PNG image");
    }
    return {
      width: decoded.width,
      height: decoded.height,
      rgba: new Uint8Array(frames[0]),
    };
  } catch (reason: unknown) {
    throw reason instanceof Error ? reason : new Error(String(reason));
  }
}

function encodeRgba(
  encoder: WebPModule,
  rgba: Uint8Array<ArrayBuffer>,
  width: number,
  height: number,
  overrides: Partial<EncodeOptions>,
): Uint8Array<ArrayBuffer> {
  const result = encoder.encode(rgba, width, height, {
    ...defaultOptions,
    ...overrides,
  });
  if (!result) {
    throw new Error("Couldn't encode WebP image");
  }
  // Copy bytes out of Emscripten's WASM heap before constructing a Blob.
  return new Uint8Array(result);
}

/**
 * Encodes Figma-rendered PNG bytes into an optimized WebP Blob via bundled libwebp.
 */
export async function encodePngToWebp(pngData: Uint8Array, qualityPercent: number, lossless = false): Promise<Blob> {
  const clampedQuality = Math.min(100, Math.max(10, Math.round(qualityPercent)));
  const { width, height, rgba } = decodePngToRgba(pngData);
  const encoder = await getWebpEncoder();

  // Yield a macrotask so the UI spinner repaints cleanly before synchronous WASM work.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  if (lossless) {
    const bytes = encodeRgba(encoder, rgba, width, height, LOSSLESS_PRESET);
    return new Blob([bytes], { type: "image/webp" });
  }

  const lossyBytes = encodeRgba(encoder, rgba, width, height, {
    lossless: 0,
    quality: clampedQuality,
    method: 6,
    alpha_quality: 100,
    use_sharp_yuv: 1,
  });

  // Flat UI graphics can compress smaller (with zero pixel loss) as VP8L lossless than lossy VP8.
  const shouldCompareLossless =
    lossyBytes.byteLength >= pngData.byteLength ||
    (clampedQuality === 100 && width * height <= SMALL_UI_PIXEL_THRESHOLD);

  if (shouldCompareLossless) {
    const losslessBytes = encodeRgba(encoder, rgba, width, height, LOSSLESS_PRESET);
    if (losslessBytes.byteLength < lossyBytes.byteLength) {
      return new Blob([losslessBytes], { type: "image/webp" });
    }
  }

  return new Blob([lossyBytes], { type: "image/webp" });
}
