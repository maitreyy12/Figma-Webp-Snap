/* Modified from WebP-Generator-Figma (Copyright 2022 Tobias Schwerdtfeger, Apache-2.0) for WebP Snap. */
import { emit, on, showUI } from "@create-figma-plugin/utilities";
import { DEFAULT_QUALITY, RenderedImageScale, Settings, SETTINGS_VERSION, WindowSize } from "./types";
import {
  RenderErrorHandler,
  RenderRequestHandler,
  RenderResultHandler,
  Resize,
  SaveSettings,
  SelectionChanged,
  UiReady,
} from "./events";

function exportSize(type: "SCALE" | "HEIGHT", value: number): ExportSettings {
  return {
    format: "PNG",
    useAbsoluteBounds: true,
    constraint: {
      type: type,
      value: value,
    },
  };
}

let selectedNodeIds = new Map<string, number>();

/**
 * Exports selection previews and metadata to the plugin UI.
 */
async function syncSelection(): Promise<void> {
  const selection = figma.currentPage.selection;
  if (selection.length === 0) {
    selectedNodeIds = new Map();
    emit<SelectionChanged>("SELECTION_CHANGED", 0, [], []);
    return;
  }

  const now = Date.now();
  const nodesWithSelectionHistory = selection
    .map((node, index) => {
      const tm = selectedNodeIds.get(node.id) ?? now + index;
      return { node, tm };
    })
    .sort((a, b) => b.tm - a.tm);

  const previewImages = await Promise.all(
    nodesWithSelectionHistory.slice(0, 1).map(async ({ node }) => {
      return await node.exportAsync(exportSize("HEIGHT", 150));
    }),
  );

  const totalPixelSize = selection.reduce((previousValue, currentValue) => {
    const size = previousValue + Math.floor(currentValue.width) * Math.floor(currentValue.height);
    // Avoid integer overflow when summing dimensions of huge selections.
    return Number.isSafeInteger(size) ? size : Number.MAX_SAFE_INTEGER;
  }, 0);

  const nodes = selection.map((node) => ({
    id: node.id,
    name: node.name,
    width: Math.round(node.width),
    height: Math.round(node.height),
  }));
  selectedNodeIds = new Map(nodesWithSelectionHistory.map(({ node, tm }) => [node.id, tm]));

  emit<SelectionChanged>("SELECTION_CHANGED", totalPixelSize, nodes, previewImages);
}

export default function () {
  on<Resize>("RESIZE", (size: WindowSize) => {
    figma.ui.resize(size.w, size.h);
  });

  on<UiReady>("UI_READY", () => {
    void syncSelection().catch((reason: unknown) => {
      console.error("Failed to sync initial selection", reason);
    });
  });

  on<RenderRequestHandler>("RENDER_REQUEST", (scales: RenderedImageScale[]) => {
    const selection = figma.currentPage.selection;
    if (selection.length === 0) {
      emit<SelectionChanged>("SELECTION_CHANGED", 0, [], []);
      return;
    }

    Promise.all(
      selection.map(async (node) => {
        const images = await Promise.all(
          scales.map(async (s) => {
            const img = await node.exportAsync(exportSize("SCALE", s));
            return {
              scale: s,
              image: img,
            };
          }),
        );
        return {
          name: node.name,
          images: images,
        };
      }),
    )
      .then((result) => {
        emit<RenderResultHandler>("RENDER_RESULT", result);
      })
      .catch((reason: unknown) => {
        console.error("Error while rendering images", reason);
        const message = reason instanceof Error ? reason.message : "Failed to export selection.";
        emit<RenderErrorHandler>("RENDER_ERROR", message);
      });
  });

  on<SaveSettings>("SAVE_SETTINGS", (settings) => {
    void figma.clientStorage.setAsync("settings", settings);
  });

  figma.on("selectionchange", () => {
    void syncSelection().catch((reason: unknown) => {
      console.error("Error while syncing selection", reason);
    });
  });

  // eslint-disable-next-line @typescript-eslint/no-floating-promises
  figma.clientStorage.getAsync("settings").then((saved: Partial<Settings> | undefined) => {
    const version = saved?.settingsVersion ?? 0;
    const isFreshOrLegacy = !saved || version < 2;
    // v3 switched the default from 100% to the web-optimized 85% preset.
    const keepQuality = !isFreshOrLegacy && version >= SETTINGS_VERSION;
    const resolvedSettings: Settings = {
      settingsVersion: SETTINGS_VERSION,
      exportQuality: keepQuality ? (saved.exportQuality ?? DEFAULT_QUALITY) : DEFAULT_QUALITY,
      exportLossless: keepQuality ? (saved.exportLossless ?? false) : false,
      exportStructure: isFreshOrLegacy ? "flat" : (saved.exportStructure ?? "flat"),
      selectedExportScalesV2: isFreshOrLegacy
        ? [1]
        : saved.selectedExportScalesV2?.length
          ? saved.selectedExportScalesV2
          : [1],
      pluginWindowSize: { w: 320, h: 158 },
    };

    showUI({ width: 320, height: 158 }, { ...resolvedSettings });
  });
}
