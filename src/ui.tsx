/* Modified from WebP-Generator-Figma (Copyright 2022 Tobias Schwerdtfeger, Apache-2.0) for WebP Snap. */
import { render } from "@create-figma-plugin/ui";
import { emit, on } from "@create-figma-plugin/utilities";
import JSZip from "jszip";
import { ComponentChildren, h } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  RenderRequest,
  RenderResponse,
  Resize,
  SaveSettings,
  SelectionChanged,
  ThumbnailReady,
  UiReady,
} from "./events";
import styles from "./styles.css";
import { Delivery, LayerItem, Preset, PRESETS, Scale, SCALES, Settings, SETTINGS_VERSION } from "./types";
import { formatBytes, sanitizeFileName, uniqueName } from "./utils";
import { encodeWebp } from "./webpEncoder";

const FULL_WIDTH = 340;
const MINI_WIDTH = 340;
/** Browsers can drop downloads fired back to back. */
const DOWNLOAD_GAP_MS = 200;
/** Layers being rendered or encoded at once during a multi-layer export. */
const PARALLEL_LAYERS = 3;
interface Status {
  tone: "success" | "error";
  text: string;
}

interface PendingRender {
  resolve: (image: Uint8Array) => void;
  reject: (error: Error) => void;
}

function downloadFile(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/* ---------- Icons ---------- */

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
const IconDownload = () => (
  <Svg>
    <path d="M8 2.5v7.5M4.5 7 8 10.500 11.500 7M3 13.500h10" />
  </Svg>
);
const IconImage = () => (
  <Svg>
    <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
    <path d="m2.5 11 3-3 2.5 2.500 2-2 3.500 3.500" />
  </Svg>
);

function Thumbnail({ image, small }: { image?: Uint8Array; small?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!image) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(new Blob([new Uint8Array(image)], { type: "image/png" }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [image]);

  return (
    <div className={small ? `${styles.thumb} ${styles.thumb_small}` : styles.thumb}>
      {url ? <img alt="" className={styles.thumb_image} src={url} /> : <IconImage />}
    </div>
  );
}

function Plugin(initial: Settings) {
  const [preset, setPreset] = useState<Preset>(initial.preset);
  const [scale, setScale] = useState<Scale>(initial.scale);
  const [delivery, setDelivery] = useState<Delivery>(initial.delivery);
  const [mini, setMini] = useState(initial.mini);

  const [items, setItems] = useState<LayerItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, Uint8Array>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [status, setStatus] = useState<Status | null>(null);

  const shellRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef(new Map<number, PendingRender>());
  const requestIdRef = useRef(0);
  const busyRef = useRef(false);

  useEffect(() => {
    const offSelection = on<SelectionChanged>("SELECTION_CHANGED", (next) => {
      setItems(next);
      // Keep typed names and thumbnails for layers that are still selected.
      const keep = <T,>(previous: Record<string, T>) =>
        Object.fromEntries(next.filter((i) => i.id in previous).map((i) => [i.id, previous[i.id]]));
      setThumbs(keep);
      setNames(keep);
    });
    const offThumb = on<ThumbnailReady>("THUMBNAIL_READY", (id, image) => {
      setThumbs((previous) => ({ ...previous, [id]: image }));
    });
    const offRender = on<RenderResponse>("RENDER_RESPONSE", (requestId, image, error) => {
      const pending = pendingRef.current.get(requestId);
      if (!pending) return;
      pendingRef.current.delete(requestId);
      if (image) pending.resolve(image);
      else pending.reject(new Error(error ?? "Export failed."));
    });
    emit<UiReady>("UI_READY");
    return () => {
      offSelection();
      offThumb();
      offRender();
    };
  }, []);

  useEffect(() => {
    emit<SaveSettings>("SAVE_SETTINGS", { settingsVersion: SETTINGS_VERSION, preset, scale, delivery, mini });
  }, [preset, scale, delivery, mini]);

  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const sync = () => {
      const height = Math.ceil(shell.getBoundingClientRect().height);
      emit<Resize>("RESIZE", { w: mini ? MINI_WIDTH : FULL_WIDTH, h: height });
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(shell);
    return () => observer.disconnect();
  }, [mini]);

  useEffect(() => {
    if (status?.tone !== "success") return;
    const timer = setTimeout(() => setStatus(null), 4000);
    return () => clearTimeout(timer);
  }, [status]);

  /** Renders and encodes only when asked, so idle selections cost nothing. */
  const createWebp = useCallback(async (item: LayerItem, atScale: Scale, atPreset: Preset): Promise<Blob> => {
    const png = await new Promise<Uint8Array>((resolve, reject) => {
      const requestId = ++requestIdRef.current;
      pendingRef.current.set(requestId, { resolve, reject });
      emit<RenderRequest>("RENDER_REQUEST", requestId, item.id, atScale);
    });
    return encodeWebp(png, atPreset);
  }, []);

  const fileBaseName = (item: LayerItem) => sanitizeFileName(names[item.id] ?? item.name);

  const exportLayers = async (layers: LayerItem[]) => {
    if (busyRef.current || layers.length === 0) return;
    busyRef.current = true;
    setStatus(null);
    setProgress({ done: 0, total: layers.length });

    const zip = delivery === "zip" && layers.length > 1 ? new JSZip() : null;
    const used = new Set<string>();
    const suffix = scale > 1 ? `@${scale}x` : "";
    let saved = 0;
    let bytes = 0;
    let lastName = "";
    let failure = "";

    // Work ahead on the next layers while the current one finishes.
    const jobs: Promise<Blob>[] = [];
    let lastDownload = 0;

    for (const [index, item] of layers.entries()) {
      for (let next = jobs.length; next < Math.min(layers.length, index + PARALLEL_LAYERS); next += 1) {
        const job = createWebp(layers[next], scale, preset);
        job.catch(() => undefined); // Reported when its turn comes.
        jobs.push(job);
      }
      try {
        const blob = await jobs[index];
        lastName = `${uniqueName(fileBaseName(item) + suffix, used)}.webp`;
        if (zip) {
          zip.file(lastName, blob);
        } else {
          const wait = lastDownload + DOWNLOAD_GAP_MS - Date.now();
          if (wait > 0) await delay(wait);
          downloadFile(blob, lastName);
          lastDownload = Date.now();
        }
        saved += 1;
        bytes += blob.size;
      } catch (reason: unknown) {
        failure = `${item.name}: ${reason instanceof Error ? reason.message : "Export failed."}`;
      }
      setProgress({ done: index + 1, total: layers.length });
    }

    try {
      if (zip && saved > 0) {
        const archive = await zip.generateAsync({ type: "blob" });
        downloadFile(archive, "webp-snap.zip");
        lastName = "webp-snap.zip";
        bytes = archive.size;
      }
      if (failure) {
        setStatus({ tone: "error", text: failure });
      } else {
        const what = saved === 1 || zip ? lastName : `${saved} files`;
        setStatus({ tone: "success", text: `Saved ${what} · ${formatBytes(bytes)}` });
      }
    } catch {
      setStatus({ tone: "error", text: "Couldn't create the ZIP file." });
    } finally {
      busyRef.current = false;
      setProgress(null);
    }
  };

  // Shortcuts work while the plugin window has focus; Figma keeps canvas key presses to itself.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      if (["INPUT", "SELECT"].includes(target.tagName)) return;

      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (step !== 0) {
        event.preventDefault();
        if (busyRef.current) return;
        setPreset((current) => {
          const index = PRESETS.findIndex((p) => p.id === current) + step;
          return PRESETS[Math.min(PRESETS.length - 1, Math.max(0, index))].id;
        });
      } else if (event.key.toLowerCase() === "m") {
        setMini((value) => !value);
      } else if (event.key === "Enter") {
        // Other focused buttons keep their own Enter action; preset cards do not need it.
        if (target.tagName === "BUTTON" && target.getAttribute("role") !== "radio") return;
        event.preventDefault();
        void exportLayers(items);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const activePreset = PRESETS.find((p) => p.id === preset) ?? PRESETS[1];
  const busy = progress !== null;
  const empty = items.length === 0;

  const exportLabel = progress
    ? progress.total > 1
      ? `Exporting ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`
      : "Exporting"
    : items.length > 1
      ? delivery === "zip"
        ? `Export ZIP (${items.length})`
        : `Export all ${items.length}`
      : "Export WebP";

  const iconButton = (label: string, icon: ComponentChildren, onClick: () => void, disabled = false) => (
    <button
      aria-label={label}
      className={styles.icon_btn}
      disabled={disabled}
      onClick={onClick}
      title={label}
      type="button"
    >
      {icon}
    </button>
  );

  if (mini) {
    const first = items[0];
    const title = empty
      ? "No selection"
      : items.length > 1
        ? `${items.length} layers`
        : (names[first.id] ?? first.name);
    // The mini bar is narrow, so a success shows just the size.
    const detail =
      status?.tone === "success" ? `Saved · ${status.text.split(" · ").pop()}` : (status?.text ?? `${scale}x`);
    return (
      <div className={styles.shell} ref={shellRef}>
        <div className={styles.mini}>
          <Thumbnail image={first ? thumbs[first.id] : undefined} small />
          <div className={styles.mini_info}>
            <span className={styles.mini_title} title={title}>
              {title}
            </span>
            <span className={styles.mini_detail} data-tone={status?.tone} title={detail}>
              {detail}
            </span>
          </div>
          <select
            aria-label="Quality"
            className={styles.select}
            disabled={busy}
            onChange={(event) => setPreset(event.currentTarget.value as Preset)}
            value={preset}
          >
            {PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <button
            className={`${styles.primary} ${styles.primary_small}`}
            disabled={empty || busy}
            onClick={() => void exportLayers(items)}
            type="button"
          >
            {busy ? <span className={styles.spinner} /> : "Export"}
          </button>
          {iconButton("Full view", <IconGrow />, () => setMini(false))}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.shell} ref={shellRef}>
      <header className={styles.header}>
        <span className={styles.count}>
          {empty ? "No selection" : `${items.length} ${items.length === 1 ? "layer" : "layers"}`}
        </span>
        <div className={styles.segmented} role="group" aria-label="Scale">
          {SCALES.map((value) => (
            <button
              className={styles.segment}
              data-active={scale === value}
              disabled={busy}
              key={value}
              onClick={() => setScale(value)}
              type="button"
            >
              {value}x
            </button>
          ))}
        </div>
        {iconButton("Mini view", <IconShrink />, () => setMini(true))}
      </header>

      {empty ? (
        <div className={styles.empty}>
          <IconImage />
          <strong>Select frames or layers</strong>
          <span>Keep this window open and export as you work.</span>
        </div>
      ) : (
        <ul className={styles.list}>
          {items.map((item) => {
            return (
              <li className={styles.item} key={item.id}>
                <Thumbnail image={thumbs[item.id]} />
                <div className={styles.item_info}>
                  <input
                    aria-label="File name"
                    className={styles.name}
                    onInput={(event) => {
                      const value = event.currentTarget.value;
                      setNames((previous) => ({ ...previous, [item.id]: value }));
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.isComposing) void exportLayers([item]);
                    }}
                    spellcheck={false}
                    value={names[item.id] ?? item.name}
                  />
                  <span className={styles.meta}>
                    {item.width * scale} × {item.height * scale}
                  </span>
                </div>
                {iconButton("Export this layer", <IconDownload />, () => void exportLayers([item]), busy)}
              </li>
            );
          })}
        </ul>
      )}

      <footer className={styles.footer}>
        <div className={styles.presets} role="radiogroup" aria-label="Quality">
          {PRESETS.map((p) => (
            <button
              aria-checked={preset === p.id}
              className={styles.preset}
              data-active={preset === p.id}
              disabled={busy}
              key={p.id}
              onClick={() => setPreset(p.id)}
              role="radio"
              type="button"
            >
              <span className={styles.preset_label}>{p.label}</span>
              <span className={styles.preset_tag}>{p.tag}</span>
            </button>
          ))}
        </div>
        <p className={styles.description}>{activePreset.description}</p>

        {items.length > 1 ? (
          <div className={styles.delivery}>
            <span>Save as</span>
            <div className={styles.segmented} role="group" aria-label="Save as">
              {(["files", "zip"] as Delivery[]).map((value) => (
                <button
                  className={styles.segment}
                  data-active={delivery === value}
                  disabled={busy}
                  key={value}
                  onClick={() => setDelivery(value)}
                  type="button"
                >
                  {value === "files" ? "Separate files" : "One ZIP"}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <button
          className={styles.primary}
          disabled={empty || busy}
          onClick={() => void exportLayers(items)}
          type="button"
        >
          {busy ? <span className={styles.spinner} /> : null}
          <span>{exportLabel}</span>
        </button>
        {status ? (
          <div className={styles.status} data-tone={status.tone} role="status">
            {status.text}
          </div>
        ) : null}
        <div className={styles.shortcuts} title="On the canvas these keys control Figma, so click this window first">
          <span>Click here, then:</span>
          <span>
            <kbd>←</kbd> <kbd>→</kbd> quality
          </span>
          <span>
            <kbd>Enter</kbd> export
          </span>
          <span>
            <kbd>M</kbd> mini
          </span>
        </div>
      </footer>
    </div>
  );
}

export default render(Plugin);
