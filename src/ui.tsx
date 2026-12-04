/* Modified from WebP-Generator-Figma (Copyright 2022 Tobias Schwerdtfeger, Apache-2.0) for WebP Snap. */
import {
  Banner,
  Bold,
  Button,
  Divider,
  IconButton,
  IconChevronDown16,
  IconChevronRight16,
  IconExpand24,
  IconFrame24,
  IconPlus24,
  IconWarningSmall24,
  render,
  SegmentedControl,
  SegmentedControlOption,
  Text,
  Textbox,
  TextboxNumeric,
  Toggle,
} from "@create-figma-plugin/ui";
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
import { EventHandler } from "@create-figma-plugin/ui/lib/types/event-handler";
import { ScaleExport } from "./scaleExport";
import { encodePngToWebp } from "./webpEncoder";

const MaxPixelSize = 2e6;
const STANDARD_WINDOW_WIDTH = 320;
const MINI_WINDOW_WIDTH = 240;
const MAX_WINDOW_HEIGHT = 560;
const MIN_WINDOW_HEIGHT = 44;

type QualityPreset = "web" | "high" | "lossless";

const PRESET_LABELS: Record<QualityPreset, string> = {
  web: "Web 85%",
  high: "High 95%",
  lossless: "Lossless",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const STRUCTURE_LABELS: Record<Settings["exportStructure"], string> = {
  flat: "Flat",
  web: "Web",
  android: "Android",
  ios: "iOS",
};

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
    const timer = setTimeout(() => setSavedStatus(null), 2200);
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

  const handleFileNameInput: EventHandler.onInput<HTMLInputElement> = (event) => {
    setFileName(event.currentTarget.value);
  };

  const handleFileNameKeyDown: EventHandler.onKeyDown<HTMLInputElement> = (event) => {
    if (event.key === "Enter" && !event.isComposing && !isExportButtonDisabled) {
      event.preventDefault();
      clickExport();
    }
  };

  const singleScale = exportScales.size === 1 ? Array.from(exportScales)[0] : null;
  const scaleSummary = singleScale !== null ? `${singleScale}x` : `${exportScales.size} scales`;
  const isMultiOutput = selectedNodes.length > 1 || exportScales.size > 1;

  const selectionHeaderLabel = (() => {
    if (selectedNodes.length === 0) return "Select a layer";
    if (selectedNodes.length === 1) {
      const node = selectedNodes[0];
      const scaleFactor = singleScale ?? 1;
      const w = Math.round(node.width * scaleFactor);
      const h = Math.round(node.height * scaleFactor);
      return singleScale !== null ? `${w} × ${h} px` : `${node.width} × ${node.height} · ${scaleSummary}`;
    }
    return `${selectedNodes.length} layers · ZIP`;
  })();

  const activePreset: QualityPreset | null = exportLossless
    ? "lossless"
    : exportQuality === DEFAULT_QUALITY
      ? "web"
      : exportQuality === HIGH_QUALITY
        ? "high"
        : null;
  const qualityLabel = activePreset ? PRESET_LABELS[activePreset] : `${exportQuality}%`;
  const presetOptions: SegmentedControlOption[] = [
    { children: "Web 85", value: "web" },
    { children: "High 95", value: "high" },
    { children: "Lossless", value: "lossless" },
  ];
  const applyPreset = (preset: QualityPreset) => {
    if (preset === "lossless") {
      setExportLossless(true);
      return;
    }
    setExportLossless(false);
    setExportQuality(preset === "web" ? DEFAULT_QUALITY : HIGH_QUALITY);
  };
  const advancedHint =
    exportStructure === "flat"
      ? `${qualityLabel} · ${scaleSummary}`
      : `${qualityLabel} · ${scaleSummary} · ${STRUCTURE_LABELS[exportStructure]}`;

  const folderStructureOptions: SegmentedControlOption[] = [
    { children: "Flat", value: "flat" },
    { children: "Web", value: "web" },
    { children: "Android", value: "android" },
    { children: "iOS", value: "ios" },
  ];

  const renderNameOrMulti = () => {
    if (selectedNodes.length > 1) {
      return <div className={styles.multi_pill}>{selectedNodes.length} layers · exports as .zip</div>;
    }
    return (
      <Textbox
        disabled={selectedNodes.length === 0}
        onInput={handleFileNameInput}
        onKeyDown={handleFileNameKeyDown}
        placeholder={selectedNodes.length === 0 ? "Select a layer..." : "Name · Enter to export"}
        value={fileName}
      />
    );
  };

  const dotState = savedStatus ? "saved" : selectedNodes.length > 0 ? "ready" : "idle";
  const exportButtonLabel = isMini ? "Export" : isMultiOutput ? "Export .zip" : "Export .webp";

  if (isMini) {
    return (
      <div className={styles.plugin_shell} ref={shellRef}>
        <div className={styles.mini_row}>
          <span className={styles.status_dot} data-state={dotState} title={savedStatus ?? selectionHeaderLabel} />
          <div className={styles.mini_input}>{renderNameOrMulti()}</div>
          <div className={styles.mini_btn}>
            <Button loading={inProgress} disabled={isExportButtonDisabled} onClick={() => clickExport()}>
              {exportButtonLabel}
            </Button>
          </div>
          <div className={styles.mini_expand} title="Restore preview and options">
            <IconButton onClick={() => setIsMini(false)}>
              <IconExpand24 />
            </IconButton>
          </div>
        </div>
        {savedStatus ? <div className={styles.mini_status}>{savedStatus}</div> : null}
        {exportError ? <div className={styles.inline_error}>{exportError}</div> : null}
      </div>
    );
  }

  return (
    <div className={styles.plugin_shell} ref={shellRef}>
      <div className={styles.header_bar}>
        <div className={styles.header_status}>
          <span className={styles.status_dot} data-state={dotState} />
          <span
            className={savedStatus ? styles.header_saved : styles.header_meta}
            title={savedStatus ?? selectionHeaderLabel}
          >
            {savedStatus ?? selectionHeaderLabel}
          </span>
        </div>
        <div className={styles.toggle_wrap} title="Shrink to a one-line window">
          <Toggle onValueChange={setIsMini} value={isMini}>
            <Text>Mini</Text>
          </Toggle>
        </div>
      </div>

      <div className={styles.main_row}>
        <div className={styles.thumb_wrap}>
          {previewUrl ? (
            <img alt="" src={previewUrl} className={styles.thumb_image} />
          ) : (
            <div className={styles.thumb_empty}>
              <IconFrame24 />
            </div>
          )}
          {selectedNodes.length > 1 ? <span className={styles.thumb_badge}>{selectedNodes.length}</span> : null}
        </div>
        <div className={styles.controls_col}>
          {renderNameOrMulti()}
          <Button fullWidth loading={inProgress} disabled={isExportButtonDisabled} onClick={() => clickExport()}>
            {exportButtonLabel}
          </Button>
        </div>
      </div>

      {showExportWarning ? (
        <div className={styles.notice_wrap}>
          <Banner icon={<IconWarningSmall24 />} variant="warning">
            Large export — Figma may pause briefly.
          </Banner>
        </div>
      ) : null}

      {exportError ? <div className={styles.inline_error}>{exportError}</div> : null}

      <>
        <button
          aria-expanded={isAdvanced}
          className={styles.advanced_toggle}
          onClick={() => setIsAdvanced((prev) => !prev)}
          type="button"
        >
          <span className={styles.advanced_label}>
            {isAdvanced ? <IconChevronDown16 /> : <IconChevronRight16 />}
            <span>Advanced</span>
          </span>
          <span className={styles.advanced_hint}>{advancedHint}</span>
        </button>

        {isAdvanced ? (
          <div className={styles.advanced_body}>
            <Section
              action={
                activePreset !== "web" ? (
                  <button className={styles.reset_btn} onClick={() => applyPreset("web")} type="button">
                    Reset 85%
                  </button>
                ) : null
              }
              heading="Quality"
            >
              <div className={styles.structure}>
                <SegmentedControl
                  onValueChange={(value) => applyPreset(value as QualityPreset)}
                  value={activePreset ?? ""}
                  options={presetOptions}
                />
              </div>
              <div className={exportLossless ? `${styles.quality} ${styles.quality_disabled}` : styles.quality}>
                <div className={styles.quality_slider}>
                  <QualitySlider
                    disabled={exportLossless}
                    maximum={100}
                    minimum={10}
                    onChange={(value) => setExportQuality(value)}
                    step={1}
                    value={exportQuality}
                  />
                </div>
                <div className={styles.quality_input}>
                  <TextboxNumeric
                    disabled={exportLossless}
                    integer
                    maximum={100}
                    minimum={1}
                    onNumericValueInput={(value) => {
                      if (value !== null) {
                        setExportQuality(Math.min(100, Math.max(10, value)));
                      }
                    }}
                    suffix="%"
                    validateOnBlur={(value) => (value === null ? DEFAULT_QUALITY : Math.min(100, Math.max(10, value)))}
                    value={`${exportQuality}%`}
                  />
                </div>
              </div>
              <Text>
                <span className={styles.quality_note}>
                  {exportLossless
                    ? "Exact pixels. Biggest files; use for crisp hero art or source assets."
                    : exportQuality >= 95
                      ? "Near-perfect detail for hero banners and large imagery."
                      : "Smallest files that still look clean on the web."}
                </span>
              </Text>
            </Section>

            <Divider />

            <Section
              action={
                <IconButton
                  onClick={() =>
                    setExportScales((prev) => {
                      const maxScale = Math.max(...Array.from(prev), 0);
                      return new Set([...prev, maxScale + 1]);
                    })
                  }
                >
                  <IconPlus24 />
                </IconButton>
              }
              heading="Resolution"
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
            </Section>

            <Divider />

            <Section heading="Folder Structure">
              <div className={styles.structure}>
                <SegmentedControl
                  onValueChange={(value) => setExportStructure(value as Settings["exportStructure"])}
                  value={exportStructure}
                  options={folderStructureOptions}
                />
              </div>
            </Section>
          </div>
        ) : null}
      </>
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

/**
 * Percentage-driven range slider that stays visually aligned across dynamic window resizes.
 */
const QualitySlider = ({ disabled = false, minimum, maximum, step, value, onChange }: QualitySliderProps) => {
  const clamped = Math.min(maximum, Math.max(minimum, value));
  const ratio = (clamped - minimum) / (maximum - minimum);
  const percent = ratio * 100;
  const fillWidth = `calc(${percent}% + ${8 - ratio * 8}px)`;
  const thumbLeft = `calc(${percent}% - ${ratio * 16}px)`;

  return (
    <label className={styles.slider_root}>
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

interface SectionProps {
  heading: string;
  action?: ComponentChildren;
  children: ComponentChildren;
}

const Section = ({ heading, action, children }: SectionProps) => {
  return (
    <div className={styles.section_block}>
      <div className={styles.column}>
        <Text>
          <Bold>{heading}</Bold>
        </Text>
        {action}
      </div>
      {children}
    </div>
  );
};

export default render(Preview);
