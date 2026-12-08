/* Modified from WebP-Generator-Figma (Copyright 2022 Tobias Schwerdtfeger, Apache-2.0) for WebP Snap. */
export type Preset = "lossless" | "high" | "medium" | "low";

export interface PresetInfo {
  id: Preset;
  label: string;
  tag: string;
  description: string;
  /** WebP quality for lossy presets; null means lossless. */
  quality: number | null;
}

export const PRESETS: PresetInfo[] = [
  {
    id: "lossless",
    label: "Lossless",
    tag: "Exact",
    description: "Pixel-exact copy. Largest file.",
    quality: null,
  },
  {
    id: "high",
    label: "High",
    tag: "Default",
    description: "Sharp and clean. Best for most images.",
    quality: 82,
  },
  { id: "medium", label: "Medium", tag: "Smaller", description: "Good detail, noticeably lighter.", quality: 72 },
  {
    id: "low",
    label: "Low",
    tag: "Smallest",
    description: "Tiny files. Fine detail may soften.",
    quality: 55,
  },
];

export type Scale = 1 | 2 | 3;
export const SCALES: Scale[] = [1, 2, 3];

export type Delivery = "files" | "zip";

export const SETTINGS_VERSION = 4;

export interface Settings {
  settingsVersion: number;
  preset: Preset;
  scale: Scale;
  delivery: Delivery;
  mini: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  settingsVersion: SETTINGS_VERSION,
  preset: "high",
  scale: 1,
  delivery: "files",
  mini: false,
};

export interface LayerItem {
  id: string;
  name: string;
  width: number;
  height: number;
}

export interface WindowSize {
  w: number;
  h: number;
}
