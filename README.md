# Painter_Online

An online Paint-style drawing board. Open the page and start drawing immediately. There is no account or password. Anyone who opens the same page sees and can continue the same drawing. The picture is stored on Cloudflare and syncs across devices.

The layout follows Windows 11 Paint: File, Edit, and View menus, a ribbon grouped into Selection, Image, Tools, Brushes, Shapes, and Colors, a centered white canvas on a light gray workspace, and a status bar with canvas size and zoom. The title bar includes the line "Welcome, everyone is free to draw here." The left rail has a size slider and a zoom slider, each with an icon and Windows-style arrow buttons. The size icon follows the brush or tool currently selected.

Tools include pencil, fill, text, eraser, color picker, magnifier, brush styles (brush, marker, calligraphy pen, airbrush, crayon), and shapes (line, curve, rectangle, rounded rectangle, ellipse, triangle, right triangle, diamond, pentagon, hexagon, and arrow). You can choose palette colors or a custom color, change size, undo, redo, clear with New, and save a PNG copy.

Selection lets you drag a rectangle. The Selection buttons are labeled Select and Delete. After an area is selected, it can be dragged to a new place. Ctrl+C or Cmd+C copies the selection, Ctrl+V or Cmd+V pastes it under the pointer, and Delete fills the selected area with Color 2. If the pointer is outside the canvas, paste uses the last pointer position on the canvas, or the top-left corner if the canvas has not been pointed at yet. The same copied selection can be pasted again without a count limit. Image can rotate left or right, flip horizontally or vertically, and resize the drawing to 90% of its current size. A quarter-turn rotates the picture by 90 degrees and swaps the canvas width and height, the same way desktop Paint does, so the drawing keeps its size. Resize keeps the current canvas size so every device stays aligned.

Color 1 is the foreground color and Color 2 is the background color. Left click uses Color 1. Right click uses Color 2. The eraser uses Color 2.

If two devices save at the same time, a version conflict merges the new strokes from both devices instead of silently replacing the other device's work. A stroke that is still being drawn, or that finished while a save was in flight, stays on the canvas and is saved afterward. Other devices pick up new strokes within about half a second.

A new board is 1600 × 1000 px. After a left or right rotation the shared canvas is 1000 × 1600 px until it is turned back, and every device replays that size from the saved history. Canvas handles and the zoom controls change the view, not the stored canvas size. Zoom scales the canvas equally in both directions and keeps the drawing's proportions. When the zoomed canvas is larger than the window, the workspace scrolls horizontally and vertically.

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
id = "a4132dbf430a47f1b790d6ecff91509e"

[[env.preview.kv_namespaces]]
binding = "PAINTER"
id = "a4132dbf430a47f1b790d6ecff91509e"

[[env.production.kv_namespaces]]
binding = "PAINTER"
id = "a4132dbf430a47f1b790d6ecff91509e"
```

Adding the binding only in the dashboard is not enough. Production deploys follow `wrangler.toml`. If the namespace changes later, update the `id` values and redeploy.

After a successful deploy, Cloudflare provides a `*.pages.dev` address. Later pushes to `main` redeploy automatically.

## How to use

- Open the page and draw with a mouse, trackpad, finger, or stylus.
- Drawing does not scroll or zoom the page.
- Use the ribbon to choose colors, brushes, eraser, fill, text, or shapes.
- New clears the shared drawing on every device.
- Save as PNG downloads a local copy of the current canvas.
