/// <reference path="../node_modules/@jsquash/webp/emscripten-types.d.ts" />

declare module "*.png" {
  const content: string;
  export default content;
}

declare module "*.wasm" {
  const wasmBinary: Uint8Array;
  export default wasmBinary;
}

declare module "upng-js" {
  export interface DecodedPng {
    width: number;
    height: number;
    depth: number;
    ctype: number;
  }
  export function decode(buffer: ArrayBuffer): DecodedPng;
  export function toRGBA8(image: DecodedPng): ArrayBuffer[];
}
