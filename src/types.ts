/* Modified from WebP-Generator-Figma (Copyright 2022 Tobias Schwerdtfeger, Apache-2.0) for WebP Snap. */
export type RenderedImageScale = number;

export const SETTINGS_VERSION = 3;
export const DEFAULT_QUALITY = 85;
export const HIGH_QUALITY = 95;

export interface RenderedImage {
  scale: RenderedImageScale;
  image: Uint8Array;
}

export interface SelectedNode {
  id: string;
  name: string;
  width: number;
  height: number;
}

export type SettingsExportScales = RenderedImageScale;

export interface WindowSize {
  w: number;
  h: number;
}

export interface Settings {
  settingsVersion?: number;
  pluginWindowSize: WindowSize;
  exportStructure: "android" | "ios" | "web" | "flat";
  exportQuality: number;
  exportLossless?: boolean;
  selectedExportScalesV2: SettingsExportScales[];
}
