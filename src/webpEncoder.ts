import type { EncodeOptions, WebPModule } from "@jsquash/webp/codec/enc/webp_enc.js";
import webpEncoderFactory from "@jsquash/webp/codec/enc/webp_enc_simd.js";
import webpEncWasm from "@jsquash/webp/codec/enc/webp_enc_simd.wasm";
import { defaultOptions } from "@jsquash/webp/meta.js";
import { initEmscriptenModule } from "@jsquash/webp/utils.js";
import * as UPNG from "upng-js";
import { Preset, PRESETS } from "./types";

/** Flat icons and UI pieces up to this size are often smaller as lossless than as lossy. */
const SMALL_IMAGE_PIXELS = 262_144; // 512 x 512 px
const MAX_WEBP_SIDE = 16_383;
/** Above this, lossless uses its fastest mode so the window is not frozen for long. */
const LARGE_IMAGE_PIXELS = 4_000_000;
// Low effort on purpose: still pixel-exact, far quicker on photos, and only slightly larger.
const LOSSLESS_OPTIONS: Partial<EncodeOptions> = { lossless: 1, quality: 30, method: 1, exact: 0 };
const FAST_LOSSLESS_OPTIONS: Partial<EncodeOptions> = { lossless: 1, quality: 20, method: 0, exact: 0 };

let encoderPromise: Promise<WebPModule> | null = null;

/** Lazily compiles the bundled libwebp; only lossless (and old browsers) need it. */
function getWasmEncoder(): Promise<WebPModule> {
  encoderPromise ??= (async () => {
    const wasmModule = await WebAssembly.compile(new Uint8Array(webpEncWasm));
    return await initEmscriptenModule(webpEncoderFactory, wasmModule, { locateFile: (path: string) => path });
  })().catch((reason: unknown) => {
    encoderPromise = null;
    throw reason;
  });
  return encoderPromise;
}

async function encodeWithWasm(png: Uint8Array, options: Partial<EncodeOptions>): Promise<Blob> {
  const encoder = await getWasmEncoder();
  // Let the spinner paint before the synchronous work starts.
  await new Promise<void>((resolve) => setTimeout(resolve, 16));

  // Decode in JS rather than through a canvas, which would round semi-transparent colours.
  const decoded = UPNG.decode(new Uint8Array(png).buffer);
  const rgba = new Uint8Array(UPNG.toRGBA8(decoded)[0]);
  const result = encoder.encode(rgba, decoded.width, decoded.height, { ...defaultOptions, ...options });
  if (!result) throw new Error("Couldn't encode this image.");
  return new Blob([new Uint8Array(result)], { type: "image/webp" });
}

/** The browser's own encoder: native speed. Returns null where WebP isn't supported. */
async function encodeWithCanvas(png: Uint8Array, quality: number): Promise<Blob | null> {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(png)], { type: "image/png" }));
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  // A CPU canvas avoids copying the pixels back from the GPU before encoding.
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context?.drawImage(bitmap, 0, 0);
  bitmap.close();
  if (!context) return null;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality / 100));
  return blob?.type === "image/webp" ? blob : null;
}

function pngDimensions(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * Converts a Figma-rendered PNG into WebP using the chosen preset.
 */
export async function encodeWebp(png: Uint8Array, preset: Preset): Promise<Blob> {
  const { width, height } = pngDimensions(png);
  if (width > MAX_WEBP_SIDE || height > MAX_WEBP_SIDE) {
    throw new Error(`WebP allows at most ${MAX_WEBP_SIDE}px per side. Use a smaller scale.`);
  }

  const quality = PRESETS.find((p) => p.id === preset)?.quality ?? null;
  if (quality === null) {
    return encodeWithWasm(png, width * height > LARGE_IMAGE_PIXELS ? FAST_LOSSLESS_OPTIONS : LOSSLESS_OPTIONS);
  }

  const lossy =
    (await encodeWithCanvas(png, quality)) ?? (await encodeWithWasm(png, { lossless: 0, quality, method: 4 }));

  if (width * height > SMALL_IMAGE_PIXELS) return lossy;
  const lossless = await encodeWithWasm(png, LOSSLESS_OPTIONS);
  return lossless.size < lossy.size ? lossless : lossy;
}
