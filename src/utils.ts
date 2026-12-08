/* Modified from WebP-Generator-Figma (Copyright 2022 Tobias Schwerdtfeger, Apache-2.0) for WebP Snap. */

/**
 * Keeps the layer's name and casing, replacing only characters that file systems reject.
 */
export function sanitizeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\r\n\t]+/g, "-")
    .replace(/\.webp$/i, "")
    .trim()
    .slice(0, 150);
  return cleaned.length > 0 ? cleaned : "export";
}

/**
 * Returns `name`, or `name (2)`, `name (3)`... if it was already handed out.
 */
export function uniqueName(name: string, used: Set<string>): string {
  let candidate = name;
  for (let index = 2; used.has(candidate.toLowerCase()); index += 1) {
    candidate = `${name} (${index})`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
