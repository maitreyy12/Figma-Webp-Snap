/* Modified from WebP-Generator-Figma (Copyright 2022 Tobias Schwerdtfeger, Apache-2.0) for WebP Snap. */
import { emit, on, showUI } from "@create-figma-plugin/utilities";
import { DEFAULT_SETTINGS, LayerItem, Scale, Settings, SETTINGS_VERSION, WindowSize } from "./types";
import {
  RenderRequest,
  RenderResponse,
  Resize,
  SaveSettings,
  SelectionChanged,
  ThumbnailReady,
  UiReady,
} from "./events";

const MAX_THUMBNAILS = 30;
const INITIAL_SIZE = { width: 340, height: 300 };

function pngSettings(type: "SCALE" | "HEIGHT", value: number): ExportSettings {
  return { format: "PNG", useAbsoluteBounds: true, constraint: { type, value } };
}

let generation = 0;

/**
 * Sends the layer list immediately, then thumbnails one by one so large selections stay responsive.
 */
async function syncSelection(): Promise<void> {
  const current = ++generation;
  const selection = figma.currentPage.selection.slice();
  const items: LayerItem[] = selection.map((node) => ({
    id: node.id,
    name: node.name,
    width: Math.round(node.width),
    height: Math.round(node.height),
  }));
  emit<SelectionChanged>("SELECTION_CHANGED", items);

  for (const node of selection.slice(0, MAX_THUMBNAILS)) {
    if (current !== generation) return;
    try {
      const image = await node.exportAsync(pngSettings("HEIGHT", 96));
      if (current === generation) emit<ThumbnailReady>("THUMBNAIL_READY", node.id, image);
    } catch (reason: unknown) {
      console.warn("Couldn't render thumbnail", reason);
    }
  }
}

async function renderNode(requestId: number, nodeId: string, scale: Scale): Promise<void> {
  try {
    const node = await figma.getNodeByIdAsync(nodeId);
    if (!node || !("exportAsync" in node)) {
      throw new Error("This layer no longer exists.");
    }
    const image = await node.exportAsync(pngSettings("SCALE", scale));
    emit<RenderResponse>("RENDER_RESPONSE", requestId, image, null);
  } catch (reason: unknown) {
    const message = reason instanceof Error ? reason.message : "Figma couldn't render this layer.";
    emit<RenderResponse>("RENDER_RESPONSE", requestId, null, message);
  }
}

const isSelectionAffected = (event: NodeChangeEvent): boolean => {
  const selection = figma.currentPage.selection;
  if (selection.length === 0) return false;
  const selectedIds = new Set(selection.map((node) => node.id));
  const changedIds = new Set<string>();

  for (const change of event.nodeChanges) {
    if (change.type === "DELETE" || change.node.removed) {
      return true;
    }
    changedIds.add(change.node.id);
    let current: BaseNode | null = change.node;
    while (current) {
      if (selectedIds.has(current.id)) return true;
      current = current.parent;
    }
  }

  for (const node of selection) {
    let ancestor: BaseNode | null = node.parent;
    while (ancestor) {
      if (changedIds.has(ancestor.id)) return true;
      ancestor = ancestor.parent;
    }
  }
  return false;
};

export default function () {
  let dirtyTimer: ReturnType<typeof setTimeout> | undefined;

  const refresh = () => {
    if (dirtyTimer) clearTimeout(dirtyTimer);
    dirtyTimer = undefined;
    void syncSelection().catch((reason: unknown) => console.error("Couldn't read selection", reason));
  };

  on<UiReady>("UI_READY", () => {
    refresh();
    figma.on("selectionchange", refresh);

    const handleNodeChange = (event: NodeChangeEvent) => {
      if (!isSelectionAffected(event)) return;
      if (dirtyTimer) clearTimeout(dirtyTimer);
      dirtyTimer = setTimeout(refresh, 400);
    };

    let observedPage = figma.currentPage;
    observedPage.on("nodechange", handleNodeChange);
    figma.on("currentpagechange", () => {
      observedPage.off("nodechange", handleNodeChange);
      observedPage = figma.currentPage;
      observedPage.on("nodechange", handleNodeChange);
      refresh();
    });
  });

  on<Resize>("RESIZE", (size: WindowSize) => figma.ui.resize(size.w, size.h));
  on<SaveSettings>("SAVE_SETTINGS", (settings) => void figma.clientStorage.setAsync("settings", settings));
  on<RenderRequest>("RENDER_REQUEST", (requestId, nodeId, scale) => void renderNode(requestId, nodeId, scale));

  void figma.clientStorage.getAsync("settings").then((saved: Partial<Settings> | undefined) => {
    // Older settings used a quality slider and custom scales, so they start fresh on the presets.
    const settings: Settings =
      saved?.settingsVersion === SETTINGS_VERSION ? { ...DEFAULT_SETTINGS, ...saved } : DEFAULT_SETTINGS;
    showUI(INITIAL_SIZE, { ...settings });
  });
}
