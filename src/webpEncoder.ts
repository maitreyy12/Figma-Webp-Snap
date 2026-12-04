import webpEncoderFactory, { type EncodeOptions, type WebPModule } from "@jsquash/webp/codec/enc/webp_enc.js";
import webpEncWasm from "@jsquash/webp/codec/enc/webp_enc.wasm";
import { defaultOptions } from "@jsquash/webp/meta.js";
import { initEmscriptenModule } from "@jsquash/webp/utils.js";
import * as UPNG from "upng-js";

const SMALL_UI_PIXEL_THRESHOLD = 262_144; // 512 x 512 px
const LARGE_LOSSLESS_PIXEL_THRESHOLD = 4_000_000; // ~2000 x 2000 px

/**
 * Lossless VP8L: max effort for normal frames, a faster effort for huge hero canvases.
 */
function losslessPreset(pixelCount: number): Partial<EncodeOptions> {
  return pixelCount <= LARGE_LOSSLESS_PIXEL_THRESHOLD
    ? { lossless: 1, quality: 100, method: 6, exact: 0 }
    : { lossless: 1, quality: 75, method: 4, exact: 0 };
}

/**
 * Lossy VP8 tuned for design exports: best-effort method, strong alpha filtering,
 * and sharp YUV only where it is visible (high quality), since it costs bytes.
 */
function lossyPreset(quality: number): Partial<EncodeOptions> {
  return {
    lossless: 0,
    quality,
    method: 6,
    sns_strength: 50,
    filter_strength: 60,
    autofilter: 0,
    alpha_compression: 1,
    alpha_filtering: 2,
    alpha_quality: quality >= 95 ? 100 : 90,
    use_sharp_yuv: quality >= 90 ? 1 : 0,
    exact: 0,
  };
}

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
  const pixelCount = width * height;
  const encoder = await getWebpEncoder();

  // Yield a macrotask so the UI spinner repaints cleanly before synchronous WASM work.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  if (lossless) {
    const bytes = encodeRgba(encoder, rgba, width, height, losslessPreset(pixelCount));
    return new Blob([bytes], { type: "image/webp" });
  }

  const lossyBytes = encodeRgba(encoder, rgba, width, height, lossyPreset(clampedQuality));

  // Flat UI graphics (icons, text, solid shapes) often compress smaller as pixel-exact VP8L
  // than as lossy VP8, so try it when it is cheap or when lossy did poorly.
  const shouldCompareLossless = lossyBytes.byteLength >= pngData.byteLength || pixelCount <= SMALL_UI_PIXEL_THRESHOLD;

  if (shouldCompareLossless) {
    const losslessBytes = encodeRgba(encoder, rgba, width, height, losslessPreset(pixelCount));
    if (losslessBytes.byteLength < lossyBytes.byteLength) {
      return new Blob([losslessBytes], { type: "image/webp" });
    }
  }

  return new Blob([lossyBytes], { type: "image/webp" });
}
