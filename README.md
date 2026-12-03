# WebP Snap

![WebP Snap Cover](figma/cover.png)

A minimalist, dark-friendly Figma plugin to export any selected layer(s) directly to `.webp` with zero clutter.

## Features

- **Instant `Enter` Export:** Edit a layer's filename and press `Enter` to download `.webp` immediately.
- **Mini Mode:** Flip the **Mini** toggle on top to shrink the floating window into a slim single-row bar while you work.
- **Small Preview + Output Dimensions:** Compact `68×68` transparency checkerboard preview with live pixel dimensions (`width × height px`).
- **100% Quality & `1x` by Default:** Preserves original layer names and casing out of the box.
- **Advanced Panel (Collapsed by Default):** Expand **Advanced** whenever you want to adjust Quality (`10–100%`), Resolution scales (`1x`, `2x`, etc.), or Folder Structure (`Flat`, `Web`, `Android`, `iOS`).
- **Batch ZIP Export:** Selecting multiple layers or multiple scales automatically bundles them cleanly as a `.zip`.

## Local Development Setup

```bash
npm install
npm run build
```

Then in **Figma Desktop**:

1. Open any design file.
2. Go to **Plugins → Development → Import plugin from manifest...**
3. Select `manifest.json` from this repository.

> **Note on the `</>` icon:** Local Figma development plugins always display Figma's `</>` placeholder icon because `manifest.json` does not accept a local icon file. When publishing the plugin in Figma (`•••` → **Publish**), upload `figma/icon.png` (`128×128`) and `figma/cover.png` (`1920×1080`).

## Assets

- `figma/logo.svg` & `figma/icon.png` — `128×128` plugin icon
- `figma/cover.svg` & `figma/cover.png` — `1920×1080` cover art

## License & Attribution

Licensed under the [Apache License 2.0](LICENSE).

- Original work: `Copyright 2022 Tobias Schwerdtfeger` — [WebP-Generator-Figma](https://github.com/tobias-schwerdtfeger/WebP-Generator-Figma)
- Modified files in this derivative work (`WebP Snap`): `package.json`, `manifest.json`, `README.md`, `src/events.ts`, `src/main.ts`, `src/scaleExport.tsx`, `src/styles.css`, `src/styles.css.d.ts`, `src/types.ts`, `src/ui.tsx`, `src/utils.ts` (each modified source file carries an Apache-2.0 Section 4(b) modification notice).
