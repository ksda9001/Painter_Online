# Painter_Online

[简体中文](README.zh-CN.md)

**Quick links:** [Local preview](#local-preview) · [Cloudflare deployment](#deploy-to-cloudflare-pages) · [Controls](#how-to-use) · [Regression tests](#regression-tests).

**Public canvas:** no account or password protects it. Save a PNG locally before clearing, experimenting or leaving an unsynced session. Documentation describes the current feature branch; validate locally before deployment.

An online Paint-style drawing board. Open the page and start drawing immediately. There is no account or password. Anyone who opens the same page sees and can continue the same drawing. The picture is stored on Cloudflare and syncs across devices.

The layout follows Windows 11 Paint: File, Edit, and View menus, a ribbon grouped into Selection, Image, Tools, Brushes, Shapes, and Colors, a centered white canvas on a light gray workspace, and a status bar with canvas size and zoom. The title bar includes the line "Welcome, everyone is free to draw here," a public-canvas reminder, and a help link. On smaller screens the ribbon scrolls horizontally and the sync status remains visible. The left rail has a size slider and a zoom slider, each with an icon and Windows-style arrow buttons. The size icon follows the brush or tool currently selected.

Tools include pencil, fill, text, eraser, color picker, magnifier, brush styles (brush, marker, calligraphy pen, airbrush, crayon), and shapes (line, curve, rectangle, rounded rectangle, ellipse, triangle, right triangle, diamond, pentagon, hexagon, and arrow). You can choose palette colors or a custom color, change size, undo, redo, clear with New, and save a PNG copy.

Selection lets you drag a rectangle. The Selection buttons are labeled Select and Delete. After an area is selected, it can be dragged to a new place. Ctrl+C or Cmd+C copies the selection, Ctrl+V or Cmd+V pastes it under the pointer, and Delete fills the selected area with Color 2. If the pointer is outside the canvas, paste uses the last pointer position on the canvas, or the top-left corner if the canvas has not been pointed at yet. The same copied selection can be pasted again without a count limit. Image can rotate left or right, flip horizontally or vertically, and resize the drawing to 90% of its current size. A quarter-turn rotates the picture by 90 degrees and swaps the canvas width and height, the same way desktop Paint does, so the drawing keeps its size. Resize keeps the current canvas size so every device stays aligned.

Color 1 is the foreground color and Color 2 is the background color. Left click uses Color 1. Right click uses Color 2. The eraser uses Color 2.

When the server detects a version conflict, the client merges genuinely new local operations with the latest remote board. It does not reinsert operations that another device removed, and will not repeat a conflicting clear or undo on a newer shared board. Workers KV does not provide an atomic compare-and-set for concurrent writes, so this is best-effort synchronization, not a guarantee against every possible simultaneous-write race. A stroke that is still being drawn, or that finished while a save was in flight, stays on the canvas and is saved afterward. Polling is frequent while the page is visible; network and KV consistency affect how quickly other devices see edits. A failed initial read cannot lead to a write; failed saves retry with backoff. The footer indicates unsaved/offline changes and warns when a board is too large to save. Download a PNG copy before leaving if synchronization is unavailable.

A new board is 1600 × 1000 px. After a left or right rotation the shared canvas is 1000 × 1600 px until it is turned back, and every device replays that size from the saved history. Canvas handles and the zoom controls change the view, not the stored canvas size. Zoom scales the canvas equally in both directions and keeps the drawing's proportions. When the zoomed canvas is larger than the window, the workspace scrolls horizontally and vertically.

## First drawing in an isolated local board

Use it for shared doodles and sketches that may be public; use a private drawing tool for confidential work. Requires Node.js 22+ for the regression suite.

```bash
git clone https://github.com/ksda9001/Painter_Online.git
cd Painter_Online
# Select the feature branch while its PR is open; skip after merge
git switch dot/painter-reliability-seo-20261227
npx wrangler pages dev public --kv PAINTER
```

Open the printed local URL in two browser windows. In A, select Pencil, Color 1 and a small size; draw a short line, wait for saved status and confirm B shows it on its next sync. Choose Select and move/copy the line, then undo once. Save a local PNG before experimenting further. Only test clear/rotate/undo conflict scenarios on this simulated board, never the public board or hosted preview.

| Symptom | What to check |
|---|---|
| Canvas does not move when zoom changes | Zoom and canvas handles affect the view, not the stored drawing; scroll the workspace. |
| Other client does not update | Wait for saved status, bring the other tab into view and confirm the same local KV binding. |
| Unsaved, offline, too large or conflict | Export the visible canvas to PNG before leaving; keep local data, check the connection, not New. |
| Touch draws/scales unexpectedly | Verify selected tool, zoom and device browser input. Mobile toolbar scrolls horizontally. |

Source: [HTML](public/index.html), [drawing client](public/app.js), [board API](functions/api/board.js), [tests](tests/).

## Local preview

Shared saving needs Cloudflare Pages Functions and KV. A plain static server can open the page, but it cannot sync to other devices.

For a full local preview, install Node.js and run this from the repository root:

```bash
npx wrangler pages dev public --kv PAINTER
```

Then open the local address printed by the command. `--kv PAINTER` simulates a KV binding named `PAINTER`.

## Deploy to Cloudflare Pages

1. Sign in to the [Cloudflare Dashboard](https://dash.cloudflare.com/) and open **Workers & Pages**.
2. Choose **Create application**, open **Pages**, then **Import an existing Git repository**.
3. Authorize and select this repository, `Painter_Online`.
4. Use these build settings:

| Setting | Value |
| --- | --- |
| Framework preset | None |
| Production branch | `main` |
| Build command | `exit 0` |
| Build output directory | `public` |
| Root directory | Leave empty |

Notes:

- This site has no compile step. An empty build command also works. If the console requires a command, use `exit 0`.
- Site files live in `public/`, so the output directory must be `public`.
- Pages Functions in `functions/` deploy with the project.

### KV binding required

The shared drawing is stored in Workers KV. The binding name must be `PAINTER`. Do not reuse the clipboard site's KV namespace.

This repository's `wrangler.toml` includes `pages_build_output_dir`, so Pages treats that file as the source of truth. Production and preview bindings are declared there:

```toml
[[kv_namespaces]]
binding = "PAINTER"
id = "<your-existing-kv-namespace-id>"

[[env.preview.kv_namespaces]]
binding = "PAINTER"
id = "<your-existing-kv-namespace-id>"

[[env.production.kv_namespaces]]
binding = "PAINTER"
id = "<your-existing-kv-namespace-id>"
```

The preview binding above points to the same KV namespace as production: do not use hosted preview deployments to test destructive changes. Use the isolated local KV simulation below for testing. The code retains the existing `PAINTER` binding, `board` key and existing operation format. No data migration is required.

Adding the binding only in the dashboard is not enough. Production deploys follow `wrangler.toml`. If the namespace changes later, update the `id` values and redeploy.

After a successful deploy, Cloudflare provides a `*.pages.dev` address. Later pushes to `main` redeploy automatically.

## How to use

- Open the page and draw with a mouse, trackpad, finger, or stylus.
- Drawing does not scroll or zoom the page.
- Use the ribbon to choose colors, brushes, eraser, fill, text, or shapes.
- New clears the shared drawing on every device.
- Save as PNG downloads a local copy of the current canvas.

## Regression tests

Run the dependency-free Pages Function and client synchronization tests (DOM/canvas stubs, fake KV) with Node.js 22 or later:

```bash
node --test tests/board.test.mjs tests/client.test.mjs
```

The optional browser smoke test needs Playwright and a local Chromium install. It serves the actual app and function handler against an in-memory fake KV; it never uses your production namespace or preview deployment:

```bash
npm install --no-save playwright
npx playwright install chromium
node tests/browser-smoke.mjs
```

The public home page and help page provide descriptive titles, canonical URLs, static content and sitemap entries. API responses use `X-Robots-Tag: noindex` in addition to the robots.txt API exclusion. The public canvas remains publicly editable, not private; crawler directives are not access controls.
