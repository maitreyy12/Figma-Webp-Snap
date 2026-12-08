/* Modified from WebP-Generator-Figma (Copyright 2022 Tobias Schwerdtfeger, Apache-2.0) for WebP Snap. */
import { EventHandler } from "@create-figma-plugin/utilities";
import { LayerItem, Scale, Settings, WindowSize } from "./types";

export interface UiReady extends EventHandler {
  name: "UI_READY";
  handler: () => void;
}

export interface Resize extends EventHandler {
  name: "RESIZE";
  handler: (size: WindowSize) => void;
}

export interface SaveSettings extends EventHandler {
  name: "SAVE_SETTINGS";
  handler: (settings: Settings) => void;
}

export interface SelectionChanged extends EventHandler {
  name: "SELECTION_CHANGED";
  handler: (items: LayerItem[]) => void;
}

export interface ThumbnailReady extends EventHandler {
  name: "THUMBNAIL_READY";
  handler: (id: string, image: Uint8Array) => void;
}

export interface RenderRequest extends EventHandler {
  name: "RENDER_REQUEST";
  handler: (requestId: number, nodeId: string, scale: Scale) => void;
}

export interface RenderResponse extends EventHandler {
  name: "RENDER_RESPONSE";
  handler: (requestId: number, image: Uint8Array | null, error: string | null) => void;
}
