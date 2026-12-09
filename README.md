# WebP Snap

![WebP Snap Cover](figma/cover.png)

A free, lightweight Figma plugin that exports selected frames and layers as compressed `.webp` files, entirely offline.

## Features

- **Four quality presets:** Lossless (exact pixels), High (default), Medium and Low.
- **One or many:** Export a single layer from its row, or everything at once, as separate files or one ZIP.
- **Light by design:** Nothing is converted until you export; the saved file size is shown afterwards.
- **Full and mini views:** Shrink to a one-line bar and keep it open while you work.
- **Scale:** `1x`, `2x` or `3x`.
- **Shortcuts (click the plugin window first):** `←` `→` change the quality, `Enter` exports, `M` toggles the mini view.

## Local Setup

Prebuilt `build/main.js` and `build/ui.js` are committed in this repository, so teammates can import the plugin immediately without installing Node.js:

1. Open **Figma Desktop** and open any design file.
2. Go to **Plugins → Development → Import plugin from manifest...**
3. Select `manifest.json` from this repository.

If you edit files in `src/`, rebuild the bundle before reloading in Figma:

```bash
npm install
npm run build
```

> **Note on the `</>` icon:** Local Figma development plugins always display Figma's `</>` placeholder icon because `manifest.json` does not accept a local icon file. When publishing the plugin in Figma (`•••` → **Publish**), upload `figma/icon.png` (`128×128`) and `figma/cover.png` (`1920×1080`).

## Assets

- `figma/logo.svg` & `figma/icon.png` — `128×128` plugin icon
- `figma/cover.svg` & `figma/cover.png` — `1920×1080` cover art

## License & Attribution

Licensed under the [Apache License 2.0](LICENSE).

- Original work: `Copyright 2022 Tobias Schwerdtfeger` — [WebP-Generator-Figma](https://github.com/tobias-schwerdtfeger/WebP-Generator-Figma)
- Modified files in this derivative work (`WebP Snap`): `package.json`, `manifest.json`, `README.md`, `src/events.ts`, `src/main.ts`, `src/styles.css`, `src/styles.css.d.ts`, `src/types.ts`, `src/ui.tsx`, `src/utils.ts` (each modified source file carries an Apache-2.0 Section 4(b) modification notice).
