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
  Textbox,
  TextboxNumeric,
  Toggle,
} from "@create-figma-plugin/ui";
import { ComponentChildren, h } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { emit, on } from "@create-figma-plugin/utilities";
import { RenderedImage, RenderedImageScale, SelectedNode, Settings } from "./types";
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

const MaxPixelSize = 2e6;
const STANDARD_WINDOW_WIDTH = 320;
const MINI_WINDOW_WIDTH = 276;
const MAX_WINDOW_HEIGHT = 560;
const MIN_WINDOW_HEIGHT = 76;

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

async function downloadZip(zip: JSZip, name: string) {
  downloadFile(await zip.generateAsync({ type: "blob" }), name);
}

function downloadFile(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function compressImage(data: Uint8Array, quality: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Couldn't initialize canvas context");
  }

  const blob = new Blob([new Uint8Array(data)], { type: "image/png" });
  const objectUrl = URL.createObjectURL(blob);
  const image = new Image();

  return await new Promise<Blob>((resolve, reject) => {
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      canvas.width = image.width;
      canvas.height = image.height;
      ctx.drawImage(image, 0, 0);

      canvas.toBlob(
        (webpBlob) => {
          if (webpBlob) resolve(webpBlob);
          else reject(new Error("Couldn't encode WebP image"));
        },
        "image/webp",
        quality,
      );
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Couldn't decode rendered PNG preview"));
    };
    image.src = objectUrl;
  });
}

function Preview(settings: Settings) {
  const [exportStructure, setExportStructure] = useState<Settings["exportStructure"]>(settings.exportStructure);
  const [exportScales, setExportScales] = useState(new Set(settings.selectedExportScalesV2));
  const [exportQuality, setExportQuality] = useState<number>(settings.exportQuality);
  const [isMini, setIsMini] = useState(false);
  const [isAdvanced, setIsAdvanced] = useState(false);

  const shellRef = useRef<HTMLDivElement>(null);
  const pendingExportNameRef = useRef<string>("");

  useEffect(() => {
    emit<SaveSettings>("SAVE_SETTINGS", {
      settingsVersion: 2,
      pluginWindowSize: settings.pluginWindowSize,
      exportStructure: exportStructure,
      exportQuality: exportQuality,
      selectedExportScalesV2: Array.from(exportScales),
    });
  }, [exportStructure, exportScales, exportQuality, settings.pluginWindowSize]);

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
            const quality = exportQuality / 100.0;
            const exportBaseName = sanitizeFileName(pendingExportNameRef.current || fileName);

            if (nodes.length === 1 && nodes[0].images.length === 1) {
              const outputName = ensureFileExtension(exportBaseName, ".webp");
              const webp = await compressImage(nodes[0].images[0].image, quality);
              downloadFile(webp, outputName);
              setSavedStatus(`Saved ${outputName}`);
            } else {
              const zip = new JSZip();
              const usedNames = new Map<string, number>();

              for (const node of nodes) {
                const webps = await Promise.all(
                  node.images.map(async (img) => {
                    const webp = await compressImage(img.image, quality);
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
              await downloadZip(zip, outputName);
              setSavedStatus(`Saved ${outputName}`);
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

  const advancedHint =
    exportStructure === "flat"
      ? `${exportQuality}% · ${scaleSummary}`
      : `${exportQuality}% · ${scaleSummary} · ${STRUCTURE_LABELS[exportStructure]}`;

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
                  exportQuality !== 100 ? (
                    <button className={styles.reset_btn} onClick={() => setExportQuality(100)} type="button">
                      Reset 100%
                    </button>
                  ) : null
                }
                heading="Quality"
              >
                <div className={styles.quality}>
                  <div className={styles.quality_slider}>
                    <QualitySlider
                      maximum={100}
                      minimum={10}
                      onChange={(value) => setExportQuality(value)}
                      step={1}
                      value={exportQuality}
                    />
                  </div>
                  <div className={styles.quality_input}>
                    <TextboxNumeric
                      integer
                      maximum={100}
                      minimum={1}
                      onNumericValueInput={(value) => {
                        if (value !== null) {
                          setExportQuality(Math.min(100, Math.max(10, value)));
                        }
                      }}
                      suffix="%"
                      validateOnBlur={(value) => (value === null ? 100 : Math.min(100, Math.max(10, value)))}
                      value={`${exportQuality}%`}
                    />
                  </div>
                </div>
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
  minimum: number;
  maximum: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

/**
 * Percentage-driven range slider that stays visually aligned across dynamic window resizes.
 */
const QualitySlider = ({ minimum, maximum, step, value, onChange }: QualitySliderProps) => {
  const clamped = Math.min(maximum, Math.max(minimum, value));
  const ratio = (clamped - minimum) / (maximum - minimum);
  const percent = ratio * 100;
  const fillWidth = `calc(${percent}% + ${8 - ratio * 8}px)`;
  const thumbLeft = `calc(${percent}% - ${ratio * 16}px)`;

  return (
    <label className={styles.slider_root}>
      <input
        type="range"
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
