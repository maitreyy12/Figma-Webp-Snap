/* Modified from WebP-Generator-Figma (Copyright 2022 Tobias Schwerdtfeger, Apache-2.0) for WebP Snap. */
import {
  Banner,
  Bold,
  Button,
  Divider,
  IconButton,
  IconChevronDown16,
  IconChevronRight16,
  IconFrame24,
  IconPlus24,
  IconWarningSmall24,
  render,
  SegmentedControl,
  SegmentedControlOption,
  Text,
  TextboxNumeric,
  Toggle,
} from "@create-figma-plugin/ui";
import { ComponentChildren, h } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { emit, on } from "@create-figma-plugin/utilities";
import { DEFAULT_QUALITY, RenderedImage, RenderedImageScale, SelectedNode, Settings, SETTINGS_VERSION } from "./types";
import JSZip from "jszip";
import styles from "./styles.css";
import {
  PreviewSizeRequest,
  PreviewSizeResult,
  RenderErrorHandler,
  RenderRequestHandler,
  RenderResultHandler,
  Resize,
  SaveSettings,
  SelectionChanged,
  SelectionDirty,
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
const MAX_PREVIEW_PIXEL_COUNT = 2_500_000;
const STANDARD_WINDOW_WIDTH = 360;
const MINI_WINDOW_WIDTH = 340;
const MAX_WINDOW_HEIGHT = 560;
const MIN_WINDOW_HEIGHT = 76;

const STRUCTURE_LABELS: Record<Settings["exportStructure"], string> = {
  flat: "Flat",
  web: "Web",
  android: "Android",
  ios: "iOS",
};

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

function Preview(settings: Settings) {
  const [exportStructure, setExportStructure] = useState<Settings["exportStructure"]>(settings.exportStructure);
  const [exportScales, setExportScales] = useState(new Set(settings.selectedExportScalesV2));
  const [exportQuality, setExportQuality] = useState<number>(settings.exportQuality);
  const [exportLossless, setExportLossless] = useState<boolean>(settings.exportLossless ?? false);
  const [isMini, setIsMini] = useState(false);
  const [isAdvanced, setIsAdvanced] = useState(false);

  const shellRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLTextAreaElement>(null);
  const pendingExportNameRef = useRef<string>("");
  const lastAutoFileNameRef = useRef<string>("");
  const lastSelectionIdsRef = useRef<string>("");
  const isDirtyRef = useRef<boolean>(false);
  const renderedPngRef = useRef<{ key: string; data: Uint8Array } | null>(null);
  const previewBlobRef = useRef<{ key: string; blob: Blob } | null>(null);
  const activeWebpKeyRef = useRef<string>("");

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
  const [selectionRevision, setSelectionRevision] = useState(0);
  const [estimatedSize, setEstimatedSize] = useState<number | null>(null);
  const [isEstimatingSize, setIsEstimatingSize] = useState(false);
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
    const timer = setTimeout(() => setSavedStatus(null), 2600);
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

  // Auto-grow filename textarea up to 3 lines (2 lines in Mini) so long frame names stay readable.
  useLayoutEffect(() => {
    const input = nameInputRef.current;
    if (!input) return;
    input.style.height = "auto";
    const maxHeight = isMini ? 46 : 64;
    const nextHeight = Math.min(maxHeight, Math.max(28, input.scrollHeight));
    input.style.height = `${nextHeight}px`;
  }, [fileName, isMini, selectedNodes.length]);

  const singleNode = selectedNodes.length === 1 ? selectedNodes[0] : null;
  const singleScale = exportScales.size === 1 ? Array.from(exportScales)[0] : null;
  const canEstimateSize = useMemo(() => {
    if (!singleNode || singleScale === null) return false;
    const pixels = Math.round(singleNode.width * singleScale) * Math.round(singleNode.height * singleScale);
    return pixels > 0 && pixels <= MAX_PREVIEW_PIXEL_COUNT;
  }, [singleNode, singleScale]);

  const pngCacheKey = singleNode && singleScale !== null ? `${singleNode.id}:${singleScale}:${selectionRevision}` : "";
  const webpCacheKey = pngCacheKey ? `${pngCacheKey}:${exportQuality}:${exportLossless}` : "";
  activeWebpKeyRef.current = webpCacheKey;

  const encodePreviewForSize = useCallback(
    (pngBytes: Uint8Array, targetWebpKey: string, quality: number, lossless: boolean) => {
      setIsEstimatingSize(true);
      void encodePngToWebp(pngBytes, quality, lossless)
        .then((blob) => {
          if (activeWebpKeyRef.current !== targetWebpKey || isDirtyRef.current) return;
          previewBlobRef.current = { key: targetWebpKey, blob };
          setEstimatedSize(blob.size);
        })
        .catch(() => {
          if (activeWebpKeyRef.current === targetWebpKey) {
            previewBlobRef.current = null;
            setEstimatedSize(null);
          }
        })
        .finally(() => {
          if (activeWebpKeyRef.current === targetWebpKey) {
            setIsEstimatingSize(false);
          }
        });
    },
    [],
  );

  // Trigger or re-compute live file size preview when selection, scale, quality, or lossless changes.
  useEffect(() => {
    if (!canEstimateSize || !singleNode || singleScale === null || !pngCacheKey || !webpCacheKey) {
      previewBlobRef.current = null;
      setEstimatedSize(null);
      setIsEstimatingSize(false);
      return;
    }

    if (previewBlobRef.current?.key === webpCacheKey && !isDirtyRef.current) {
      setEstimatedSize(previewBlobRef.current.blob.size);
      setIsEstimatingSize(false);
      return;
    }

    previewBlobRef.current = null;
    setIsEstimatingSize(true);

    if (renderedPngRef.current?.key === pngCacheKey) {
      const cachedPng = renderedPngRef.current.data;
      const timer = setTimeout(() => {
        encodePreviewForSize(cachedPng, webpCacheKey, exportQuality, exportLossless);
      }, 150);
      return () => clearTimeout(timer);
    }

    setEstimatedSize(null);
    const timer = setTimeout(() => {
      emit<PreviewSizeRequest>("PREVIEW_SIZE_REQUEST", singleNode.id, singleScale);
    }, 150);
    return () => clearTimeout(timer);
  }, [
    canEstimateSize,
    singleNode,
    singleScale,
    pngCacheKey,
    webpCacheKey,
    exportQuality,
    exportLossless,
    encodePreviewForSize,
  ]);

  const hasSelectedScales = exportScales.size > 0;
  const hasValidFileName = selectedNodes.length !== 1 || fileName.trim().length > 0;
  const isExportButtonDisabled = selectedNodes.length === 0 || !hasValidFileName || inProgress || !hasSelectedScales;

  useEffect(() => {
    const deleteSelectionChangedHandler = on<SelectionChanged>(
      "SELECTION_CHANGED",
      function (totalPixelSize: number, nodes: SelectedNode[], nextPreviewImages: Uint8Array[]) {
        isDirtyRef.current = false;
        renderedPngRef.current = null;
        previewBlobRef.current = null;
        setExportError(null);
        setSavedStatus(null);
        setEstimatedSize(null);
        setShowExportWarning(totalPixelSize * exportScales.size > MaxPixelSize);
        setSelectedNodes(nodes);
        setSelectionRevision((prev) => prev + 1);

        const nextIds = nodes.map((n) => n.id).join(",");
        const idsChanged = nextIds !== lastSelectionIdsRef.current;
        lastSelectionIdsRef.current = nextIds;

        if (nodes.length === 0) {
          setPreviewImages([]);
          setFileName("");
          lastAutoFileNameRef.current = "";
        } else {
          setPreviewImages(nextPreviewImages);
          const nextAutoName = sanitizeFileName(nodes[0].name);
          if (idsChanged || fileName === lastAutoFileNameRef.current) {
            setFileName(nextAutoName);
          }
          lastAutoFileNameRef.current = nextAutoName;
        }
      },
    );

    const deleteSelectionDirtyHandler = on<SelectionDirty>("SELECTION_DIRTY", () => {
      isDirtyRef.current = true;
      renderedPngRef.current = null;
      previewBlobRef.current = null;
      setEstimatedSize(null);
      setIsEstimatingSize(canEstimateSize);
    });

    const deletePreviewSizeResultHandler = on<PreviewSizeResult>(
      "PREVIEW_SIZE_RESULT",
      (nodeId: string, scale: RenderedImageScale, image: Uint8Array) => {
        if (singleNode?.id !== nodeId || singleScale !== scale || isDirtyRef.current) {
          return;
        }
        renderedPngRef.current = { key: pngCacheKey, data: image };
        encodePreviewForSize(image, webpCacheKey, exportQuality, exportLossless);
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
      deleteSelectionDirtyHandler();
      deletePreviewSizeResultHandler();
      deleteRenderResultHandler();
      deleteRenderErrorHandler();
    };
  });

  const clickExport = useCallback(() => {
    if (isExportButtonDisabled) return;
    const trimmedName = fileName.trim();
    pendingExportNameRef.current = trimmedName;
    setExportError(null);
    setSavedStatus(null);

    const isMulti = selectedNodes.length > 1 || exportScales.size > 1;
    if (
      !isMulti &&
      !isDirtyRef.current &&
      previewBlobRef.current?.key === activeWebpKeyRef.current &&
      previewBlobRef.current
    ) {
      const outputName = ensureFileExtension(sanitizeFileName(trimmedName), ".webp");
      const blob = previewBlobRef.current.blob;
      downloadFile(blob, outputName);
      setSavedStatus(`Saved ${outputName} · ${formatBytes(blob.size)}`);
      return;
    }

    setInProgress(true);
    const exp = Array.from(exportScales.values());
    emit<RenderRequestHandler>("RENDER_REQUEST", exp);
  }, [exportScales, fileName, isExportButtonDisabled, selectedNodes.length]);

  const handleFileNameInput = (event: h.JSX.TargetedEvent<HTMLTextAreaElement, Event>) => {
    const cleaned = event.currentTarget.value.replace(/[\r\n]+/g, " ");
    setFileName(cleaned);
  };

  const handleFileNameKeyDown = (event: h.JSX.TargetedKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      if (!isExportButtonDisabled) {
        clickExport();
      }
    }
  };

  const scaleSummary = singleScale !== null ? `${singleScale}x` : `${exportScales.size} scales`;
  const isMultiOutput = selectedNodes.length > 1 || exportScales.size > 1;
  const qualityLabel = exportLossless ? "Lossless" : `${exportQuality}%`;

  const selectionHeaderLabel = (() => {
    if (selectedNodes.length === 0) return "Select a layer";
    if (selectedNodes.length === 1) {
      const node = selectedNodes[0];
      const scaleFactor = singleScale ?? 1;
      const w = Math.round(node.width * scaleFactor);
      const h = Math.round(node.height * scaleFactor);
      const dims = singleScale !== null ? `${w} × ${h} px` : `${node.width} × ${node.height} · ${scaleSummary}`;
      return isMini ? `${dims} · ${qualityLabel}` : dims;
    }
    return isMini ? `${selectedNodes.length} layers · ${qualityLabel}` : `${selectedNodes.length} layers · ZIP`;
  })();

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
      <textarea
        ref={nameInputRef}
        rows={1}
        className={styles.name_textarea}
        disabled={selectedNodes.length === 0}
        onInput={handleFileNameInput}
        onKeyDown={handleFileNameKeyDown}
        placeholder={selectedNodes.length === 0 ? "Select a layer..." : "File name · Enter to export"}
        spellcheck={false}
        value={fileName}
      />
    );
  };

  const dotState = savedStatus ? "saved" : selectedNodes.length > 0 ? "ready" : "idle";
  const sizeSuffix =
    !isMultiOutput && selectedNodes.length === 1
      ? estimatedSize !== null
        ? ` · ${formatBytes(estimatedSize)}`
        : isEstimatingSize
          ? " · …"
          : ""
      : "";
  const exportButtonLabel = isMini
    ? `Export${sizeSuffix}`
    : isMultiOutput
      ? "Export .zip"
      : `Export .webp${sizeSuffix}`;

  const actionHintText =
    selectedNodes.length === 0
      ? "Select any frame or layer to export"
      : isMultiOutput
        ? `Exports ${selectedNodes.length} × ${exportScales.size} as .zip`
        : `${qualityLabel} · ${scaleSummary} · Enter to export`;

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
        <div
          className={styles.toggle_wrap}
          title={isMini ? "Restore preview and options" : "Shrink floating window temporarily"}
        >
          <Toggle onValueChange={setIsMini} value={isMini}>
            <Text>Mini</Text>
          </Toggle>
        </div>
      </div>

      {isMini ? (
        <div className={styles.mini_row}>
          <div className={styles.mini_input}>{renderNameOrMulti()}</div>
          <div className={styles.mini_btn}>
            <Button loading={inProgress} disabled={isExportButtonDisabled} onClick={() => clickExport()}>
              {exportButtonLabel}
            </Button>
          </div>
        </div>
      ) : (
        <div className={styles.main_body}>
          {renderNameOrMulti()}
          <div className={styles.action_row}>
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
            <div className={styles.action_col}>
              <Button fullWidth loading={inProgress} disabled={isExportButtonDisabled} onClick={() => clickExport()}>
                {exportButtonLabel}
              </Button>
              <span className={styles.action_hint}>{actionHintText}</span>
            </div>
          </div>
        </div>
      )}

      {showExportWarning ? (
        <div className={styles.notice_wrap}>
          <Banner icon={<IconWarningSmall24 />} variant="warning">
            Large export — Figma may pause briefly.
          </Banner>
        </div>
      ) : null}

      {exportError ? <div className={styles.inline_error}>{exportError}</div> : null}

      {!isMini ? (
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
                  !exportLossless && exportQuality !== DEFAULT_QUALITY ? (
                    <button
                      className={styles.reset_btn}
                      onClick={() => setExportQuality(DEFAULT_QUALITY)}
                      type="button"
                    >
                      Reset {DEFAULT_QUALITY}%
                    </button>
                  ) : null
                }
                heading="Quality"
              >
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
                      validateOnBlur={(value) =>
                        value === null ? DEFAULT_QUALITY : Math.min(100, Math.max(10, value))
                      }
                      value={`${exportQuality}%`}
                    />
                  </div>
                </div>
                <Toggle onValueChange={setExportLossless} value={exportLossless}>
                  <Text>Lossless (exact pixels)</Text>
                </Toggle>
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
