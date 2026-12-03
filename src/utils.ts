/* Modified from WebP-Generator-Figma (Copyright 2022 Tobias Schwerdtfeger, Apache-2.0) for WebP Snap. */
import { RenderedImageScale } from "./types";

export function fileNameAndroid(scale: RenderedImageScale, name: string): string | undefined {
  let suffix;
  switch (scale) {
    case 1:
      suffix = "mdpi";
      break;
    case 1.5:
      suffix = "hdpi";
      break;
    case 2:
      suffix = "xhdpi";
      break;
    case 3:
      suffix = "xxhdpi";
      break;
    case 4:
      suffix = "xxxhdpi";
      break;
    default:
      return undefined;
  }
  return `drawable-${suffix}/${name}`;
}

export function fileNameWeb(scale: RenderedImageScale, name: string, replacement: string): string {
  let suffix;
  switch (scale) {
    case 1:
      suffix = "1x";
      break;
    case 1.5:
      suffix = "1_5x";
      break;
    case 2:
      suffix = "2x";
      break;
    case 3:
      suffix = "3x";
      break;
    case 4:
      suffix = "4x";
      break;
    default:
      suffix = `${scale.toString().replace(".", "_")}x`;
      break;
  }
  return `${name}/${name}${replacement}${suffix}`;
}

export function fileNameFlat(scale: RenderedImageScale, name: string, replacement: string): string {
  const scaleStr = scale.toString().replace(".", "_");
  return `${name}${replacement}${scaleStr}x`;
}

export function fileNameIos(scale: RenderedImageScale, name: string): string | undefined {
  let suffix;
  switch (scale) {
    case 1:
      suffix = "";
      break;
    case 2:
      suffix = "@2x";
      break;
    case 3:
      suffix = "@3x";
      break;
    default:
      return undefined;
  }
  return `${name}/${name}${suffix}`;
}

/**
 * Preserves the layer's original name/casing while keeping zip entry paths safe.
 */
export function sanitizeFileName(name: string): string {
  return name.trim().replace(/^\/+/, "").slice(0, 200);
}

/**
 * Ensures the exported filename ends with the requested extension (e.g. `.webp` or `.zip`).
 */
export function ensureFileExtension(name: string, extension: string): string {
  const trimmed = name.trim();
  const baseName = trimmed.length > 0 ? trimmed : "export";
  const normalizedExt = extension.startsWith(".") ? extension : `.${extension}`;
  return baseName.toLowerCase().endsWith(normalizedExt.toLowerCase()) ? baseName : `${baseName}${normalizedExt}`;
}
