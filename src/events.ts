/* Modified from WebP-Generator-Figma (Copyright 2022 Tobias Schwerdtfeger, Apache-2.0) for WebP Snap. */
import { EventHandler } from "@create-figma-plugin/utilities";
import { RenderedImage, RenderedImageScale, SelectedNode, Settings, WindowSize } from "./types";

export interface Resize extends EventHandler {
  name: "RESIZE";
  handler: (size: WindowSize) => void;
}

export interface SelectionChanged extends EventHandler {
  name: "SELECTION_CHANGED";
  handler: (totalPixelSize: number, nodes: SelectedNode[], previewImages: Uint8Array[]) => void;
}

export interface RenderRequestHandler extends EventHandler {
  name: "RENDER_REQUEST";
  handler: (scales: RenderedImageScale[]) => void;
}

export interface RenderResultHandler extends EventHandler {
  name: "RENDER_RESULT";
  handler: (nodes: { name: string; images: RenderedImage[] }[]) => void;
}

export interface SaveSettings extends EventHandler {
  name: "SAVE_SETTINGS";
  handler: (settings: Settings) => void;
}

export interface UiReady extends EventHandler {
  name: "UI_READY";
  handler: () => void;
}

export interface RenderErrorHandler extends EventHandler {
  name: "RENDER_ERROR";
  handler: (message: string) => void;
}

export interface PreviewSizeRequest extends EventHandler {
  name: "PREVIEW_SIZE_REQUEST";
  handler: (nodeId: string, scale: RenderedImageScale) => void;
}

export interface PreviewSizeResult extends EventHandler {
  name: "PREVIEW_SIZE_RESULT";
  handler: (nodeId: string, scale: RenderedImageScale, image: Uint8Array) => void;
}

export interface SelectionDirty extends EventHandler {
  name: "SELECTION_DIRTY";
  handler: () => void;
}
