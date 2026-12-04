/* Modified from WebP-Generator-Figma (Copyright 2022 Tobias Schwerdtfeger, Apache-2.0) for WebP Snap. */
import { render } from "@create-figma-plugin/ui";
import { ComponentChildren, h } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { emit, on } from "@create-figma-plugin/utilities";
import {
  DEFAULT_QUALITY,
  HIGH_QUALITY,
  RenderedImage,
  RenderedImageScale,
  SelectedNode,
  Settings,
  SETTINGS_VERSION,
} from "./types";
import JSZip from "jszip";
import styles from "./styles.css";
import {
  RenderErrorHandler,
  RenderRequestHandler,
  RenderResultHandler,
  Resize,
  SaveSettings,
  SelectionChanged,
  UiReady,
} from "./events";
import {
  ensureFileExtension,
  fileNameAndroid,
  fileNameFlat,
  fileNameIos,
  fileNameWeb,
  sanitizeFileName,
} from "./utils";
import { ScaleExport } from "./scaleExport";
import { encodePngToWebp } from "./webpEncoder";

const MaxPixelSize = 2e6;
const STANDARD_WINDOW_WIDTH = 300;
const MINI_WINDOW_WIDTH = 248;
const MAX_WINDOW_HEIGHT = 560;
const MIN_WINDOW_HEIGHT = 44;

type QualityPreset = "web" | "high" | "lossless";

const PRESETS: { value: QualityPreset; label: string; hint: string }[] = [
  { value: "web", label: "Web", hint: "85% · smallest files that still look clean" },
  { value: "high", label: "High", hint: "95% · near-perfect for hero banners" },
  { value: "lossless", label: "Lossless", hint: "Exact pixels · largest files" },
];

const STRUCTURES: { value: Settings["exportStructure"]; label: string }[] = [
  { value: "flat", label: "Flat" },
  { value: "web", label: "Web" },
  { value: "android", label: "Android" },
  { value: "ios", label: "iOS" },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function uniqueBaseName(baseName: string, usedCounts: Map<string, number>): string {
  const safeBase = baseName.length > 0 ? baseName : "export";
  const count = usedCounts.get(safeBase) ?? 0;
  usedCounts.set(safeBase, count + 1);
  return count === 0 ? safeBase : `${safeBase} (${count + 1})`;
}

function zipFiles(
  zip: JSZip,
  webp: { data: Blob; scale: RenderedImageScale }[],
  baseName: string,
  exportStructure: Settings["exportStructure"],
): JSZip {
  webp.forEach(({ data, scale }) => {
    let fileName: string | undefined;
    switch (exportStructure) {
      case "android":
        fileName = fileNameAndroid(scale, baseName);
        break;
      case "ios":
        fileName = fileNameIos(scale, baseName);
        break;
      case "web":
        fileName = fileNameWeb(scale, baseName, "_");
        break;
      case "flat":
        fileName = webp.length === 1 ? baseName : fileNameFlat(scale, baseName, "_");
        break;
    }
    if (fileName) zip.file(`${fileName}.webp`, data);
  });
  return zip;
}

function downloadFile(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Minimal inline icons (16px, 1.5 stroke) ---------- */

const Svg = ({ children }: { children: ComponentChildren }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);
const IconShrink = () => (
  <Svg>
    <path d="M3 9.5h3.5V13M13 6.5H9.5V3M6.5 9.5 2.5 13.5M9.5 6.5l4-4" />
  </Svg>
);
const IconGrow = () => (
  <Svg>
    <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" />
  </Svg>
);
const IconChevron = ({ open }: { open: boolean }) => (
  <Svg>
    <path d={open ? "m4.5 6.5 3.5 3.5 3.5-3.5" : "m6.5 4.5 3.5 3.5-3.5 3.5"} />
  </Svg>
);
const IconPlus = () => (
  <Svg>
    <path d="M8 3.5v9M3.5 8h9" />
  </Svg>
);
const IconImage = () => (
  <Svg>
    <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
    <path d="m2.5 11 3-3 2.5 2.5 2-2 3.5 3.5" />
  </Svg>
);

function Preview(settings: Settings) {
  const [exportStructure, setExportStructure] = useState<Settings["exportStructure"]>(settings.exportStructure);
  const [exportScales, setExportScales] = useState(new Set(settings.selectedExportScalesV2));
  const [exportQuality, setExportQuality] = useState<number>(settings.exportQuality);
  const [exportLossless, setExportLossless] = useState<boolean>(settings.exportLossless ?? false);
  const [isMini, setIsMini] = useState(false);
  const [isAdvanced, setIsAdvanced] = useState(false);

  const shellRef = useRef<HTMLDivElement>(null);
  const pendingExportNameRef = useRef<string>("");

  useEffect(() => {
    emit<SaveSettings>("SAVE_SETTINGS", {
      settingsVersion: SETTINGS_VERSION,
      pluginWindowSize: settings.pluginWindowSize,
      exportStructure: exportStructure,
      exportQuality: exportQuality,
      exportLossless: exportLossless,
      selectedExportScalesV2: Array.from(exportScales),
    });
  }, [exportStructure, exportScales, exportQuality, exportLossless, settings.pluginWindowSize]);

  const [showExportWarning, setShowExportWarning] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [savedStatus, setSavedStatus] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [selectedNodes, setSelectedNodes] = useState<SelectedNode[]>([]);
  const [previewImages, setPreviewImages] = useState<Uint8Array[]>([]);
  const [inProgress, setInProgress] = useState(false);

  const previewUrl = useMemo(() => {
    const first = previewImages[0];
    return first ? URL.createObjectURL(new Blob([new Uint8Array(first)], { type: "image/png" })) : null;
  }, [previewImages]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (!savedStatus) return;
    const timer = setTimeout(() => setSavedStatus(null), 3200);
    return () => clearTimeout(timer);
  }, [savedStatus]);

  useEffect(() => {
    emit<UiReady>("UI_READY");
  }, []);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;

    const width = isMini ? MINI_WINDOW_WIDTH : STANDARD_WINDOW_WIDTH;
    const syncWindowSize = () => {
      const measuredHeight = Math.ceil(shell.getBoundingClientRect().height);
      const height = Math.min(MAX_WINDOW_HEIGHT, Math.max(MIN_WINDOW_HEIGHT, measuredHeight));
      emit<Resize>("RESIZE", { w: width, h: height });
    };

    syncWindowSize();
    const observer = new ResizeObserver(syncWindowSize);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [isMini, isAdvanced]);

  const hasSelectedScales = exportScales.size > 0;
  const hasValidFileName = selectedNodes.length !== 1 || fileName.trim().length > 0;
  const isExportButtonDisabled = selectedNodes.length === 0 || !hasValidFileName || inProgress || !hasSelectedScales;

  useEffect(() => {
    const deleteSelectionChangedHandler = on<SelectionChanged>(
      "SELECTION_CHANGED",
      function (totalPixelSize: number, nodes: SelectedNode[], nextPreviewImages: Uint8Array[]) {
        setExportError(null);
        setSavedStatus(null);
        setShowExportWarning(totalPixelSize * exportScales.size > MaxPixelSize);
        setSelectedNodes(nodes);
        if (nodes.length === 0) {
          setPreviewImages([]);
          setFileName("");
        } else {
          setPreviewImages(nextPreviewImages);
          setFileName(sanitizeFileName(nodes[0].name));
        }
      },
    );

    const deleteRenderResultHandler = on<RenderResultHandler>(
      "RENDER_RESULT",
      function (nodes: { name: string; images: RenderedImage[] }[]) {
        void (async () => {
          try {
            const exportBaseName = sanitizeFileName(pendingExportNameRef.current || fileName);

            if (nodes.length === 1 && nodes[0].images.length === 1) {
              const outputName = ensureFileExtension(exportBaseName, ".webp");
              const webp = await encodePngToWebp(nodes[0].images[0].image, exportQuality, exportLossless);
              downloadFile(webp, outputName);
              setSavedStatus(`Saved ${outputName} · ${formatBytes(webp.size)}`);
            } else {
              const zip = new JSZip();
              const usedNames = new Map<string, number>();

              for (const node of nodes) {
                const webps = await Promise.all(
                  node.images.map(async (img) => {
                    const webp = await encodePngToWebp(img.image, exportQuality, exportLossless);
                    return {
                      data: webp,
                      scale: img.scale,
                    };
                  }),
                );

                const rawName = nodes.length === 1 ? exportBaseName : sanitizeFileName(node.name);
                const dedupedName = uniqueBaseName(rawName, usedNames);
                zipFiles(zip, webps, dedupedName, exportStructure);
              }

              const zipBaseName =
                nodes.length === 1 ? exportBaseName : `export_${new Date().toISOString().replace(".", "-")}`;
              const outputName = ensureFileExtension(zipBaseName, ".zip");
              const zipBlob = await zip.generateAsync({ type: "blob" });
              downloadFile(zipBlob, outputName);
              setSavedStatus(`Saved ${outputName} · ${formatBytes(zipBlob.size)}`);
            }
          } catch (reason: unknown) {
            const message = reason instanceof Error ? reason.message : "Export failed.";
            setExportError(message);
          } finally {
            setInProgress(false);
          }
        })();
      },
    );

    const deleteRenderErrorHandler = on<RenderErrorHandler>("RENDER_ERROR", (message: string) => {
      setInProgress(false);
      setExportError(message);
    });

    return () => {
      deleteSelectionChangedHandler();
      deleteRenderResultHandler();
      deleteRenderErrorHandler();
    };
  });

  const clickExport = useCallback(() => {
    if (isExportButtonDisabled) return;
    pendingExportNameRef.current = fileName.trim();
    setExportError(null);
    setSavedStatus(null);
    setInProgress(true);
    const exp = Array.from(exportScales.values());
    emit<RenderRequestHandler>("RENDER_REQUEST", exp);
  }, [exportScales, fileName, isExportButtonDisabled]);

  const handleFileNameKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.isComposing && !isExportButtonDisabled) {
      event.preventDefault();
      clickExport();
    }
  };

  const singleScale = exportScales.size === 1 ? Array.from(exportScales)[0] : null;
  const scaleSummary = singleScale !== null ? `${singleScale}x` : `${exportScales.size} scales`;
  const isMultiOutput = selectedNodes.length > 1 || exportScales.size > 1;

  const selectionMeta = (() => {
    if (selectedNodes.length === 0) return "Select a frame or layer";
    if (selectedNodes.length === 1) {
      const node = selectedNodes[0];
      const scaleFactor = singleScale ?? 1;
      const w = Math.round(node.width * scaleFactor);
      const h = Math.round(node.height * scaleFactor);
      return singleScale !== null ? `${w} × ${h} px` : `${node.width} × ${node.height} · ${scaleSummary}`;
    }
    return `${selectedNodes.length} layers · ${scaleSummary}`;
  })();

  const activePreset: QualityPreset | null = exportLossless
    ? "lossless"
    : exportQuality === DEFAULT_QUALITY
      ? "web"
      : exportQuality === HIGH_QUALITY
        ? "high"
        : null;

  const applyPreset = (preset: QualityPreset) => {
    if (preset === "lossless") {
      setExportLossless(true);
      return;
    }
    setExportLossless(false);
    setExportQuality(preset === "web" ? DEFAULT_QUALITY : HIGH_QUALITY);
  };

  const qualityLabel = exportLossless ? "Lossless" : `${exportQuality}%`;
  const presetHint = activePreset
    ? PRESETS.find((p) => p.value === activePreset)?.hint
    : `${exportQuality}% · custom quality`;
  const optionsSummary =
    exportStructure === "flat"
      ? `${qualityLabel} · ${scaleSummary}`
      : `${qualityLabel} · ${scaleSummary} · ${STRUCTURES.find((s) => s.value === exportStructure)?.label}`;

  const extension = isMultiOutput ? ".zip" : ".webp";
  const hasSelection = selectedNodes.length > 0;

  const nameField = (compact: boolean) =>
    selectedNodes.length > 1 ? (
      <div className={styles.name_static}>{selectedNodes.length} layers</div>
    ) : (
      <div className={compact ? `${styles.name_field} ${styles.name_field_compact}` : styles.name_field}>
        <input
          className={styles.name_input}
          disabled={!hasSelection}
          onInput={(event) => setFileName(event.currentTarget.value)}
          onKeyDown={handleFileNameKeyDown}
          placeholder={hasSelection ? "File name" : "No selection"}
          spellcheck={false}
          value={fileName}
        />
        {hasSelection ? <span className={styles.name_ext}>{extension}</span> : null}
      </div>
    );

  const exportButton = (compact: boolean) => (
    <button
      className={compact ? `${styles.export_btn} ${styles.export_btn_compact}` : styles.export_btn}
      disabled={isExportButtonDisabled}
      onClick={clickExport}
      type="button"
    >
      {inProgress ? (
        <span className={styles.spinner} />
      ) : (
        <>
          <span>{compact ? "Export" : isMultiOutput ? "Export ZIP" : "Export WebP"}</span>
          {!compact ? <kbd className={styles.kbd}>↵</kbd> : null}
        </>
      )}
    </button>
  );

  const statusLine = exportError ? (
    <div className={`${styles.status_line} ${styles.status_error}`}>{exportError}</div>
  ) : savedStatus ? (
    <div className={`${styles.status_line} ${styles.status_saved}`} title={savedStatus}>
      {savedStatus}
    </div>
  ) : showExportWarning ? (
    <div className={`${styles.status_line} ${styles.status_warn}`}>Large export — Figma may pause briefly.</div>
  ) : null;

  if (isMini) {
    return (
      <div className={styles.plugin_shell} ref={shellRef}>
        <div className={styles.mini_row}>
          <span
            className={styles.status_dot}
            data-state={savedStatus ? "saved" : hasSelection ? "ready" : "idle"}
            title={savedStatus ?? selectionMeta}
          />
          <div className={styles.mini_input}>{nameField(true)}</div>
          {exportButton(true)}
          <button
            className={styles.icon_btn}
            onClick={() => setIsMini(false)}
            title="Expand"
            type="button"
            aria-label="Expand"
          >
            <IconGrow />
          </button>
        </div>
        {statusLine ? <div className={styles.mini_status}>{statusLine}</div> : null}
      </div>
    );
  }

  return (
    <div className={styles.plugin_shell} ref={shellRef}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.brand_mark} />
          <span>WebP Snap</span>
        </div>
        <button
          className={styles.icon_btn}
          onClick={() => setIsMini(true)}
          title="Mini mode"
          type="button"
          aria-label="Mini mode"
        >
          <IconShrink />
        </button>
      </header>

      <main className={styles.body}>
        <div className={styles.asset}>
          <div className={styles.thumb}>
            {previewUrl ? <img alt="" src={previewUrl} className={styles.thumb_image} /> : <IconImage />}
            {selectedNodes.length > 1 ? <span className={styles.thumb_badge}>{selectedNodes.length}</span> : null}
          </div>
          <div className={styles.asset_info}>
            {nameField(false)}
            <span className={styles.asset_meta}>{selectionMeta}</span>
          </div>
        </div>

        <div className={styles.presets} role="radiogroup" aria-label="Quality">
          {PRESETS.map((preset) => (
            <button
              key={preset.value}
              aria-checked={activePreset === preset.value}
              className={styles.preset}
              data-active={activePreset === preset.value}
              onClick={() => applyPreset(preset.value)}
              role="radio"
              type="button"
            >
              {preset.label}
            </button>
          ))}
        </div>
        <p className={styles.preset_hint}>{presetHint}</p>

        {exportButton(false)}
        {statusLine}
      </main>

      <button
        aria-expanded={isAdvanced}
        className={styles.options_toggle}
        onClick={() => setIsAdvanced((prev) => !prev)}
        type="button"
      >
        <span className={styles.options_label}>
          <IconChevron open={isAdvanced} />
          Options
        </span>
        <span className={styles.options_summary}>{optionsSummary}</span>
      </button>

      {isAdvanced ? (
        <div className={styles.options_body}>
          <Field
            label="Quality"
            action={<span className={styles.field_value}>{exportLossless ? "Lossless" : `${exportQuality}%`}</span>}
          >
            <QualitySlider
              disabled={exportLossless}
              maximum={100}
              minimum={10}
              onChange={(value) => setExportQuality(value)}
              step={1}
              value={exportQuality}
            />
          </Field>

          <Field
            label="Scale"
            action={
              <button
                className={styles.icon_btn}
                aria-label="Add scale"
                title="Add scale"
                type="button"
                onClick={() =>
                  setExportScales((prev) => {
                    const maxScale = Math.max(...Array.from(prev), 0);
                    return new Set([...prev, maxScale + 1]);
                  })
                }
              >
                <IconPlus />
              </button>
            }
          >
            <div className={styles.row}>
              {Array.from(exportScales).map((scale, index) => (
                <ScaleExport
                  key={`${index}_${scale}`}
                  canRemove={exportScales.size > 1}
                  defaultValue={scale}
                  structure={exportStructure}
                  onClickRemove={() => {
                    if (exportScales.size <= 1) return;
                    setExportScales((prev) => {
                      const newScales = new Set(prev);
                      newScales.delete(scale);
                      return newScales;
                    });
                  }}
                  onValueChange={(v) => {
                    if (exportScales.has(v)) return false;
                    setExportScales((prev) => {
                      const newScales = Array.from(prev);
                      newScales[index] = v;
                      return new Set(newScales);
                    });
                    return true;
                  }}
                />
              ))}
            </div>
          </Field>

          <Field label="Folders">
            <div className={styles.segmented}>
              {STRUCTURES.map((s) => (
                <button
                  key={s.value}
                  className={styles.segment}
                  data-active={exportStructure === s.value}
                  onClick={() => setExportStructure(s.value)}
                  type="button"
                >
                  {s.label}
                </button>
              ))}
            </div>
          </Field>
        </div>
      ) : null}
    </div>
  );
}

interface QualitySliderProps {
  disabled?: boolean;
  minimum: number;
  maximum: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

const THUMB = 12;

/**
 * Thin range slider whose fill always ends at the thumb's centre.
 */
const QualitySlider = ({ disabled = false, minimum, maximum, step, value, onChange }: QualitySliderProps) => {
  const clamped = Math.min(maximum, Math.max(minimum, value));
  const ratio = (clamped - minimum) / (maximum - minimum);
  const percent = ratio * 100;
  const thumbLeft = `calc(${percent}% - ${ratio * THUMB}px)`;
  const fillWidth = `calc(${percent}% - ${ratio * THUMB}px + ${THUMB / 2}px)`;

  return (
    <label className={styles.slider_root} data-disabled={disabled}>
      <input
        type="range"
        disabled={disabled}
        min={minimum}
        max={maximum}
        step={step}
        value={clamped}
        className={styles.slider_native}
        onInput={(event) => {
          const parsed = parseInt(event.currentTarget.value, 10);
          if (!Number.isNaN(parsed)) onChange(parsed);
        }}
      />
      <div className={styles.slider_track}>
        <div className={styles.slider_fill} style={{ width: fillWidth }} />
      </div>
      <div className={styles.slider_thumb} style={{ left: thumbLeft }} />
    </label>
  );
};

interface FieldProps {
  label: string;
  action?: ComponentChildren;
  children: ComponentChildren;
}

const Field = ({ label, action, children }: FieldProps) => (
  <div className={styles.field}>
    <div className={styles.field_head}>
      <span className={styles.field_label}>{label}</span>
      {action}
    </div>
    {children}
  </div>
);

export default render(Preview);
