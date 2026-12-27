const DEFAULT_BOARD_W = 1600;
const DEFAULT_BOARD_H = 1000;
let boardW = DEFAULT_BOARD_W;
let boardH = DEFAULT_BOARD_H;
const SAVE_DELAY_MS = 100;
const POLL_MS = 400;
const MAX_HISTORY = 60;

const PALETTE = [
  "#000000", "#7f7f7f", "#880015", "#ed1c24", "#ff7f27",
  "#fff200", "#22b14c", "#00a2e8", "#3f48cc", "#a349a4",
  "#ffffff", "#c3c3c3", "#b97a57", "#ffaec9", "#ffc90e",
  "#efe4b0", "#b5e61d", "#99d9ea", "#7092be", "#c8bfe7",
];

const SHAPE_TOOLS = new Set([
  "line", "curve", "rect", "roundrect", "ellipse", "triangle",
  "righttriangle", "diamond", "pentagon", "hexagon", "arrow",
]);

const BRUSH_TOOLS = new Set(["brush", "marker", "calligraphy", "airbrush", "crayon"]);

const board = document.getElementById("board");
const preview = document.getElementById("preview");
const stage = document.getElementById("stage");
const workspace = document.getElementById("workspace");
const ribbon = document.getElementById("ribbon");
const textBox = document.getElementById("textBox");
const statusEl = document.getElementById("status");
const syncStatusEl = document.getElementById("syncStatus") || statusEl;
const sizeSelect = document.getElementById("size");
const sizeSlider = document.getElementById("sizeSlider");
const fillModeSelect = document.getElementById("fillMode");
const paletteEl = document.getElementById("palette");
const customColor = document.getElementById("customColor");
const color1Swatch = document.getElementById("color1Swatch");
const color2Swatch = document.getElementById("color2Swatch");
const zoomSelect = document.getElementById("zoomSelect");
const zoomSlider = document.getElementById("zoomSlider");
const zoomSliderLeft = document.getElementById("zoomSliderLeft");
const canvasSizeEl = document.getElementById("canvasSize");

const ctx = board.getContext("2d", { willReadFrequently: true });
const previewCtx = preview.getContext("2d");

board.width = preview.width = boardW;
board.height = preview.height = boardH;

let tool = "pencil";
let size = 3;
let fillMode = "both";
let color1 = "#000000";
let color2 = "#ffffff";
let activeColorSlot = 1;
let ops = [];
let version = 0;
let baseOpIds = new Set();
let initialized = false;
let nextSaveAt = 0;
let saveRetryMs = 0;
let nextLoadAt = 0;
let loadRetryMs = 0;
let undoStack = [];
let redoStack = [];
let drawing = false;
let activePointerId = null;
let currentOp = null;
let curveStep = 0;
let curveBase = null;
let airbrushTimer = 0;
let saveTimer = 0;
let dirty = false;
let applyingRemote = false;
let saveInFlight = false;
let saveQueued = false;
let loadInFlight = false;
let pendingRemote = null;
let replayDeferred = false;
let pendingText = null;
let zoom = 1;
let zoomMode = "fit";
let handleDrag = null;
let selectionRect = null;
let selectionClipboard = null;
let selectionDrag = null;
let pastePoint = null;
const pasteCanvases = new Map();

function setStatus(text) {
  statusEl.textContent = text;
}

function setSyncStatus(text) {
  if (syncStatusEl.textContent !== text) syncStatusEl.textContent = text;
  syncStatusEl.title = text;
}

function setBaseOps(list) {
  baseOpIds = new Set(list.map((op) => op.id));
}

function cloneOps(list) {
  return JSON.parse(JSON.stringify(list));
}

function pushHistory() {
  undoStack.push(cloneOps(ops));
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack = [];
}

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function currentSize() {
  return Number(sizeSelect.value) || Number(sizeSlider.value) || 3;
}

function updateVerticalKnob(input) {
  const knob = input.parentElement?.querySelector(".vslider-knob");
  if (!knob) return;
  const min = Number(input.min);
  const max = Number(input.max);
  const ratio = (Number(input.value) - min) / Math.max(1, max - min);
  knob.style.top = `${(1 - ratio) * 100}%`;
}

function syncSizeControls(value) {
  const next = String(value);
  if (![...sizeSelect.options].some((option) => option.value === next)) {
    const option = document.createElement("option");
    option.value = next;
    option.textContent = `${next} px`;
    sizeSelect.appendChild(option);
  }
  sizeSelect.value = next;
  sizeSlider.value = next;
  size = Number(next) || 3;
  updateVerticalKnob(sizeSlider);
}

function strokeColor(button) {
  return button === 2 ? color2 : color1;
}

function fillColorFor(button) {
  return button === 2 ? color1 : color2;
}

function updateColorUi() {
  color1Swatch.style.background = color1;
  color2Swatch.style.background = color2;
  customColor.value = activeColorSlot === 1 ? color1 : color2;
  for (const slot of [1, 2]) {
    const button = document.getElementById(`color${slot}Btn`);
    button.classList.toggle("active", activeColorSlot === slot);
    button.setAttribute("aria-pressed", String(activeColorSlot === slot));
  }
  [...paletteEl.children].forEach((button) => {
    const selected = button.dataset.color === (activeColorSlot === 1 ? color1 : color2);
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

function setActiveColor(color) {
  if (activeColorSlot === 1) color1 = color;
  else color2 = color;
  updateColorUi();
}

const BRUSH_LABELS = {
  brush: "Brush",
  marker: "Marker",
  calligraphy: "Calligraphy pen",
  airbrush: "Airbrush",
  crayon: "Crayon",
};

function updateBrushButton(next) {
  const brushMain = document.getElementById("brushMain");
  const option = document.querySelector(`#brushMenu [data-tool="${next}"]`);
  const icon = option?.querySelector("svg");
  if (!brushMain || !icon) return;
  brushMain.innerHTML = icon.outerHTML;
  brushMain.dataset.tool = next;
  brushMain.title = BRUSH_LABELS[next] || "Brush";
  brushMain.setAttribute("aria-label", brushMain.title);
}

function toolIconSource(next) {
  if (BRUSH_TOOLS.has(next)) {
    return document.querySelector(`#brushMenu [data-tool="${next}"] svg`);
  }
  return document.querySelector(`.tool-btn[data-tool="${next}"] svg`);
}

function toolLabel(next) {
  if (BRUSH_LABELS[next]) return BRUSH_LABELS[next];
  const button = document.querySelector(`.tool-btn[data-tool="${next}"]`);
  return button?.getAttribute("title") || next;
}

function updateRailIcon(next) {
  const railIcon = document.getElementById("sizeRailIcon");
  const icon = toolIconSource(next);
  if (!railIcon || !icon) return;
  railIcon.innerHTML = icon.outerHTML;
  railIcon.title = toolLabel(next);
}

function setTool(next) {
  commitText();
  if (next !== tool && (drawing || curveStep)) cancelDraw();
  tool = next;
  if (BRUSH_TOOLS.has(next)) updateBrushButton(next);
  updateRailIcon(next);
  document.querySelectorAll("[data-tool]").forEach((button) => {
    const isBrushMain = button.id === "brushMain";
    const selected = isBrushMain ? BRUSH_TOOLS.has(tool) : button.dataset.tool === tool;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  board.style.cursor = tool === "text" ? "text" : tool === "fill" || tool === "picker" ? "cell" : tool === "magnifier" ? "zoom-in" : "crosshair";
}

function normalizeRect(x1, y1, x2, y2) {
  const left = Math.max(0, Math.min(boardW, Math.min(x1, x2)));
  const top = Math.max(0, Math.min(boardH, Math.min(y1, y2)));
  const right = Math.max(0, Math.min(boardW, Math.max(x1, x2)));
  const bottom = Math.max(0, Math.min(boardH, Math.max(y1, y2)));
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
}

function drawMarquee(rect) {
  if (!rect || rect.w < 1 || rect.h < 1) return;
  previewCtx.save();
  previewCtx.strokeStyle = "#333333";
  previewCtx.lineWidth = 1;
  previewCtx.setLineDash([6, 4]);
  previewCtx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.w, rect.h);
  previewCtx.restore();
}

function showSelection() {
  clearPreview();
  drawMarquee(selectionRect);
}

function snapshotCanvas(target) {
  const copy = document.createElement("canvas");
  copy.width = target.canvas.width;
  copy.height = target.canvas.height;
  copy.getContext("2d").drawImage(target.canvas, 0, 0);
  return copy;
}

function setBoardSize(width, height) {
  const changed = boardW !== width || boardH !== height || board.width !== width || board.height !== height;
  boardW = width;
  boardH = height;
  if (board.width !== width || board.height !== height) {
    board.width = preview.width = width;
    board.height = preview.height = height;
  }
  if (canvasSizeEl) canvasSizeEl.textContent = `${boardW} × ${boardH} px`;
  if (changed) fitStage();
}

function fitZoom() {
  const availW = Math.max(80, workspace.clientWidth - 56);
  const availH = Math.max(80, workspace.clientHeight - 56);
  return Math.min(availW / boardW, availH / boardH, 1);
}

function updateZoomUi() {
  const percent = Math.round(zoom * 100);
  zoomSlider.value = String(percent);
  zoomSliderLeft.value = String(percent);
  let option = [...zoomSelect.options].find((item) => item.value === String(percent));
  if (!option) {
    option = document.createElement("option");
    option.value = String(percent);
    option.textContent = `${percent}%`;
    zoomSelect.appendChild(option);
  }
  zoomSelect.value = String(percent);
  updateVerticalKnob(zoomSliderLeft);
}

function applyZoom() {
  stage.style.width = `${Math.round(boardW * zoom)}px`;
  stage.style.height = `${Math.round(boardH * zoom)}px`;
  updateZoomUi();
}

function setZoom(next, mode = "manual") {
  zoomMode = mode;
  zoom = Math.max(0.25, Math.min(4, next));
  applyZoom();
}

function fitStage() {
  if (zoomMode === "fit") {
    zoom = fitZoom();
    applyZoom();
    // Scrollbars can change the workspace size, so fit again after layout.
    const settled = fitZoom();
    if (Math.abs(settled - zoom) > 0.001) zoom = settled;
  }
  applyZoom();
}

function canvasPoint(event) {
  const rect = board.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * boardW,
    y: ((event.clientY - rect.top) / rect.height) * boardH,
  };
}

function clearCanvas(target) {
  target.save();
  target.setTransform(1, 0, 0, 1, 0, 0);
  target.fillStyle = "#ffffff";
  target.fillRect(0, 0, boardW, boardH);
  target.restore();
}

function clearPreview() {
  previewCtx.save();
  previewCtx.setTransform(1, 0, 0, 1, 0, 0);
  previewCtx.clearRect(0, 0, boardW, boardH);
  previewCtx.restore();
}

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function applyStrokeStyle(target, op) {
  target.lineCap = op.tool === "marker" ? "butt" : "round";
  target.lineJoin = "round";
  target.strokeStyle = op.color;
  target.fillStyle = op.color;
  target.globalAlpha = op.tool === "marker" ? 0.45 : op.tool === "airbrush" ? 0.18 : 1;
  target.lineWidth = op.tool === "pencil" ? Math.max(1, op.size * 0.6) : op.size;
}

function drawFreehand(target, op) {
  const points = op.points || [];
  if (!points.length) return;
  target.save();
  applyStrokeStyle(target, op);

  if (op.tool === "airbrush") {
    target.globalAlpha = 0.16;
    for (const point of points) {
      spray(target, point, op.size, op.color);
    }
    target.restore();
    return;
  }

  if (op.tool === "crayon") {
    target.globalAlpha = 0.55;
    for (let i = 1; i < points.length; i += 1) {
      crayonSegment(target, points[i - 1], points[i], op.size);
    }
    target.restore();
    return;
  }

  if (op.tool === "calligraphy") {
    target.lineCap = "butt";
    for (let i = 1; i < points.length; i += 1) {
      calligraphySegment(target, points[i - 1], points[i], op.size, op.color);
    }
    if (points.length === 1) {
      calligraphySegment(target, points[0], { x: points[0].x + 0.1, y: points[0].y }, op.size, op.color);
    }
    target.restore();
    return;
  }

  if (points.length === 1) {
    target.beginPath();
    target.arc(points[0].x, points[0].y, target.lineWidth / 2, 0, Math.PI * 2);
    target.fill();
    target.restore();
    return;
  }

  target.beginPath();
  target.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i += 1) {
    const mid = midpoint(points[i], points[i + 1]);
    target.quadraticCurveTo(points[i].x, points[i].y, mid.x, mid.y);
  }
  const last = points[points.length - 1];
  target.lineTo(last.x, last.y);
  target.stroke();
  target.restore();
}

function hashNoise(x, y, salt) {
  const n = Math.sin(x * 12.9898 + y * 78.233 + salt * 37.719) * 43758.5453;
  return n - Math.floor(n);
}

function spray(target, point, radius, color) {
  const density = Math.max(8, radius * 2);
  target.fillStyle = color;
  for (let i = 0; i < density; i += 1) {
    const angle = hashNoise(point.x, point.y, i) * Math.PI * 2;
    const dist = hashNoise(point.y, point.x, i + 17) * radius;
    target.fillRect(point.x + Math.cos(angle) * dist, point.y + Math.sin(angle) * dist, 1.2, 1.2);
  }
}

function crayonSegment(target, a, b, width) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const steps = Math.max(1, Math.hypot(dx, dy));
  for (let i = 0; i <= steps; i += 1) {
    const x = a.x + (dx * i) / steps;
    const y = a.y + (dy * i) / steps;
    for (let n = 0; n < 3; n += 1) {
      const jx = (hashNoise(x, y, n) - 0.5) * width;
      const jy = (hashNoise(y, x, n + 9) - 0.5) * width;
      target.fillRect(x + jx, y + jy, 1.4, 1.4);
    }
  }
}

function calligraphySegment(target, a, b, width, color) {
  const angle = Math.PI / 4;
  const ox = Math.cos(angle) * width * 0.5;
  const oy = Math.sin(angle) * width * 0.5;
  target.fillStyle = color;
  target.beginPath();
  target.moveTo(a.x - ox, a.y - oy);
  target.lineTo(a.x + ox, a.y + oy);
  target.lineTo(b.x + ox, b.y + oy);
  target.lineTo(b.x - ox, b.y - oy);
  target.closePath();
  target.fill();
}

function shapePath(target, op) {
  const x1 = op.x1;
  const y1 = op.y1;
  const x2 = op.x2;
  const y2 = op.y2;
  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const w = Math.abs(x2 - x1);
  const h = Math.abs(y2 - y1);
  target.beginPath();

  if (op.shape === "line") {
    target.moveTo(x1, y1);
    target.lineTo(x2, y2);
    return;
  }
  if (op.shape === "curve") {
    const cx = op.cx ?? (x1 + x2) / 2;
    const cy = op.cy ?? (y1 + y2) / 2;
    target.moveTo(x1, y1);
    target.quadraticCurveTo(cx, cy, x2, y2);
    return;
  }
  if (op.shape === "rect") {
    target.rect(left, top, w, h);
    return;
  }
  if (op.shape === "roundrect") {
    const r = Math.min(24, w / 4, h / 4);
    target.moveTo(left + r, top);
    target.arcTo(left + w, top, left + w, top + h, r);
    target.arcTo(left + w, top + h, left, top + h, r);
    target.arcTo(left, top + h, left, top, r);
    target.arcTo(left, top, left + w, top, r);
    target.closePath();
    return;
  }
  if (op.shape === "ellipse") {
    target.ellipse(left + w / 2, top + h / 2, Math.max(w / 2, 0.5), Math.max(h / 2, 0.5), 0, 0, Math.PI * 2);
    return;
  }

  const cx = left + w / 2;
  const cy = top + h / 2;
  let points = [];
  if (op.shape === "triangle") {
    points = [[cx, top], [left + w, top + h], [left, top + h]];
  } else if (op.shape === "righttriangle") {
    points = [[left, top], [left, top + h], [left + w, top + h]];
  } else if (op.shape === "diamond") {
    points = [[cx, top], [left + w, cy], [cx, top + h], [left, cy]];
  } else if (op.shape === "arrow") {
    const head = Math.min(w * 0.4, 36);
    points = [
      [left, cy - h * 0.18],
      [left + w - head, cy - h * 0.18],
      [left + w - head, top],
      [left + w, cy],
      [left + w - head, top + h],
      [left + w - head, cy + h * 0.18],
      [left, cy + h * 0.18],
    ];
  } else {
    const sides = op.shape === "pentagon" ? 5 : 6;
    const rx = w / 2;
    const ry = h / 2;
    for (let i = 0; i < sides; i += 1) {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / sides;
      points.push([cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry]);
    }
  }
  target.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) target.lineTo(points[i][0], points[i][1]);
  target.closePath();
}

function drawShape(target, op) {
  target.save();
  target.lineJoin = "round";
  target.lineCap = "round";
  target.lineWidth = op.size;
  target.strokeStyle = op.color;
  target.fillStyle = op.fill;
  shapePath(target, op);
  if (op.shape !== "line" && op.shape !== "curve") {
    if (op.fillMode === "fill" || op.fillMode === "both") target.fill();
    if (op.fillMode === "outline" || op.fillMode === "both") target.stroke();
  } else {
    target.stroke();
  }
  target.restore();
}

function drawText(target, op) {
  target.save();
  target.fillStyle = op.color;
  target.font = `${op.size}px "Segoe UI", "PingFang SC", sans-serif`;
  target.textBaseline = "top";
  const lines = String(op.text || "").split("\n");
  lines.forEach((line, index) => {
    target.fillText(line, op.x, op.y + index * op.size * 1.3);
  });
  target.restore();
}

function colorsMatch(data, index, r, g, b, a) {
  return data[index] === r && data[index + 1] === g && data[index + 2] === b && data[index + 3] === a;
}

function floodFill(target, x, y, hex) {
  const px = Math.max(0, Math.min(boardW - 1, Math.round(x)));
  const py = Math.max(0, Math.min(boardH - 1, Math.round(y)));
  const image = target.getImageData(0, 0, boardW, boardH);
  const data = image.data;
  const start = (py * boardW + px) * 4;
  const sr = data[start];
  const sg = data[start + 1];
  const sb = data[start + 2];
  const sa = data[start + 3];
  const fill = hexToRgba(hex);
  if (sr === fill.r && sg === fill.g && sb === fill.b && sa === fill.a) return;

  const stack = [[px, py]];
  while (stack.length) {
    const [cx, cy] = stack.pop();
    let left = cx;
    while (left >= 0 && colorsMatch(data, (cy * boardW + left) * 4, sr, sg, sb, sa)) left -= 1;
    left += 1;
    let right = cx;
    while (right < boardW && colorsMatch(data, (cy * boardW + right) * 4, sr, sg, sb, sa)) right += 1;
    right -= 1;
    for (let x2 = left; x2 <= right; x2 += 1) {
      const i = (cy * boardW + x2) * 4;
      data[i] = fill.r;
      data[i + 1] = fill.g;
      data[i + 2] = fill.b;
      data[i + 3] = fill.a;
      if (cy > 0 && colorsMatch(data, ((cy - 1) * boardW + x2) * 4, sr, sg, sb, sa)) stack.push([x2, cy - 1]);
      if (cy < boardH - 1 && colorsMatch(data, ((cy + 1) * boardW + x2) * 4, sr, sg, sb, sa)) stack.push([x2, cy + 1]);
    }
  }
  target.putImageData(image, 0, 0);
}

function hexToRgba(hex) {
  const value = hex.replace("#", "");
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
    a: 255,
  };
}

function applyClearRect(target, op) {
  const rect = normalizeRect(op.x, op.y, op.x + op.w, op.y + op.h);
  target.save();
  target.fillStyle = op.color || "#ffffff";
  target.fillRect(rect.x, rect.y, rect.w, rect.h);
  target.restore();
}

function applyCrop(target, op) {
  const rect = normalizeRect(op.x, op.y, op.x + op.w, op.y + op.h);
  if (rect.w < 1 || rect.h < 1) return;
  const src = snapshotCanvas(target);
  clearCanvas(target);
  target.drawImage(src, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
}

function applyMove(target, op) {
  const src = snapshotCanvas(target);
  target.save();
  target.fillStyle = op.color || "#ffffff";
  target.fillRect(op.x, op.y, op.w, op.h);
  target.drawImage(src, op.x, op.y, op.w, op.h, op.x + op.dx, op.y + op.dy, op.w, op.h);
  target.restore();
}

function pasteSource(op) {
  if (op.image) return op.image;
  if (!op.imageId) return null;
  const source = ops.find((item) => item.id === op.imageId && item.image);
  return source ? source.image : null;
}

function transparentPasteCanvas(image, width, height) {
  const piece = document.createElement("canvas");
  piece.width = Math.max(1, Math.round(width));
  piece.height = Math.max(1, Math.round(height));
  const pieceCtx = piece.getContext("2d");
  pieceCtx.drawImage(image, 0, 0, piece.width, piece.height);
  const pixels = pieceCtx.getImageData(0, 0, piece.width, piece.height);
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 250 && data[i + 1] > 250 && data[i + 2] > 250) data[i + 3] = 0;
  }
  pieceCtx.putImageData(pixels, 0, 0);
  return piece;
}

function pasteCanvas(op) {
  const key = op.imageId || op.id;
  const cached = pasteCanvases.get(key);
  if (cached instanceof HTMLCanvasElement) return cached;
  if (cached === "loading") return null;
  const source = pasteSource(op);
  if (!source) return null;
  const image = new Image();
  pasteCanvases.set(key, "loading");
  image.onload = () => {
    pasteCanvases.set(key, transparentPasteCanvas(image, op.w, op.h));
    refreshCanvas();
  };
  image.onerror = () => {
    pasteCanvases.delete(key);
    setStatus("A pasted image could not be loaded.");
  };
  image.src = source;
  if (image.complete && image.naturalWidth) {
    const canvas = transparentPasteCanvas(image, op.w, op.h);
    pasteCanvases.set(key, canvas);
    return canvas;
  }
  return null;
}

function applyPaste(target, op) {
  const piece = pasteCanvas(op);
  if (!piece) return;
  target.drawImage(piece, op.x, op.y, op.w, op.h);
}

function applyTransform(target, op) {
  if (op.kind === "rotate-right" || op.kind === "rotate-left") {
    const src = snapshotCanvas(target);
    setBoardSize(src.height, src.width);
    clearCanvas(target);
    target.save();
    target.translate(boardW / 2, boardH / 2);
    target.rotate(op.kind === "rotate-right" ? Math.PI / 2 : -Math.PI / 2);
    target.drawImage(src, -src.width / 2, -src.height / 2);
    target.restore();
    return;
  }
  const src = snapshotCanvas(target);
  clearCanvas(target);
  target.save();
  if (op.kind === "flip-h") {
    target.translate(boardW, 0);
    target.scale(-1, 1);
    target.drawImage(src, 0, 0);
  } else if (op.kind === "flip-v") {
    target.translate(0, boardH);
    target.scale(1, -1);
    target.drawImage(src, 0, 0);
  } else if (op.kind === "resize") {
    const scale = Number(op.scale) || 0.9;
    const width = boardW * scale;
    const height = boardH * scale;
    target.drawImage(src, (boardW - width) / 2, (boardH - height) / 2, width, height);
  }
  target.restore();
}

function applyOp(target, op) {
  if (op.t === "clear") {
    setBoardSize(DEFAULT_BOARD_W, DEFAULT_BOARD_H);
    clearCanvas(target);
    return;
  }
  if (op.t === "stroke" || op.t === "erase") {
    drawFreehand(target, op);
    return;
  }
  if (op.t === "fill") {
    floodFill(target, op.x, op.y, op.color);
    return;
  }
  if (op.t === "shape") {
    drawShape(target, op);
    return;
  }
  if (op.t === "text") {
    drawText(target, op);
    return;
  }
  if (op.t === "clear-rect") {
    applyClearRect(target, op);
    return;
  }
  if (op.t === "crop") {
    applyCrop(target, op);
    return;
  }
  if (op.t === "move") {
    applyMove(target, op);
    return;
  }
  if (op.t === "paste-image") {
    return;
  }
  if (op.t === "paste") {
    applyPaste(target, op);
    return;
  }
  if (op.t === "transform") {
    applyTransform(target, op);
  }
}

function replay(list = ops) {
  setBoardSize(DEFAULT_BOARD_W, DEFAULT_BOARD_H);
  clearCanvas(ctx);
  clearPreview();
  for (const op of list) applyOp(ctx, op);
  drawMarquee(selectionRect);
  fitStage();
}

function markDirty() {
  dirty = true;
  nextSaveAt = 0;
  saveRetryMs = 0;
  setSyncStatus(initialized ? "Unsaved" : "Local only · waiting for board");
  scheduleSave();
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveBoard, SAVE_DELAY_MS);
}

function sameOps(left, right) {
  if (left.length !== right.length) return false;
  return left.every((op, index) => op.id === right[index].id);
}

function validRemote(payload) {
  return payload && Number.isInteger(payload.version) && payload.version >= 0 &&
    Array.isArray(payload.ops) && payload.ops.every((op) => op && typeof op.id === "string");
}

function mergeOps(remoteOps, localOps) {
  const remoteIds = new Set(remoteOps.map((op) => op.id));
  const localIds = new Set(localOps.map((op) => op.id));
  // Only add genuinely new local operations. Re-adding old base operations
  // could undo another device's deliberate clear or undo.
  const additions = localOps.filter((op) =>
    !baseOpIds.has(op.id) && !remoteIds.has(op.id) && op.t !== "clear");
  // A new paste may reference an image stored in the old base. Keep that
  // invisible dependency if the remote draft no longer contains it.
  const imageIds = new Set(additions.filter((op) => op.t === "paste").map((op) => op.imageId));
  const restoredImages = localOps.filter((op) =>
    op.t === "paste-image" && imageIds.has(op.id) &&
    baseOpIds.has(op.id) && !remoteIds.has(op.id));
  const skippedDestructive = localOps.some((op) => op.t === "clear" && !baseOpIds.has(op.id)) ||
    [...baseOpIds].some((id) => !localIds.has(id) && remoteIds.has(id));
  return { ops: remoteOps.concat(restoredImages, additions), skippedDestructive };
}

function localBusy() {
  return drawing || Boolean(pendingText) || curveStep > 0 || Boolean(selectionDrag);
}

function refreshCanvas() {
  if (localBusy()) {
    replayDeferred = true;
    return;
  }
  replayDeferred = false;
  replay();
}

function applyRemote(payload) {
  applyingRemote = true;
  initialized = true;
  ops = payload.ops;
  version = payload.version;
  setBaseOps(ops);
  undoStack = [];
  redoStack = [];
  selectionRect = null;
  pendingRemote = null;
  replay();
  applyingRemote = false;
  setSyncStatus("Synced");
}

function mergeRemote(payload) {
  const merged = mergeOps(payload.ops, ops);
  ops = merged.ops;
  version = payload.version;
  setBaseOps(payload.ops);
  initialized = true;
  dirty = !sameOps(ops, payload.ops);
  // Stale whole-board undo snapshots must not remove newly merged changes.
  undoStack = [];
  redoStack = [];
  if (!localBusy()) selectionRect = null;
  if (pendingRemote && pendingRemote.version <= version) pendingRemote = null;
  refreshCanvas();
  setSyncStatus(dirty ? "Merged · unsaved" : "Synced");
  if (merged.skippedDestructive) {
    setStatus("Board changed elsewhere. Clear or undo was not repeated on the newer drawing.");
  }
  nextSaveAt = 0;
  saveRetryMs = 0;
}

function releaseSync() {
  if (localBusy()) return;
  if (replayDeferred) {
    replayDeferred = false;
    replay();
  }
  absorbPendingRemote();
}

function absorbPendingRemote() {
  if (!pendingRemote || localBusy() || saveInFlight) return;
  if (!initialized) {
    const payload = pendingRemote;
    pendingRemote = null;
    if (dirty) {
      mergeRemote(payload);
      if (dirty) scheduleSave();
    } else {
      applyRemote(payload);
    }
    return;
  }
  if (pendingRemote.version <= version) {
    pendingRemote = null;
    return;
  }
  if (dirty) return;
  applyRemote(pendingRemote);
}

function deferSave(text, blocked = false) {
  setSyncStatus(text);
  if (blocked) {
    nextSaveAt = Infinity;
    return;
  }
  saveRetryMs = Math.min(30_000, saveRetryMs ? saveRetryMs * 2 : 1000);
  nextSaveAt = Date.now() + saveRetryMs;
}

async function saveBoard() {
  if (saveInFlight) {
    saveQueued = true;
    return;
  }
  // Never write an empty base while the first shared read is pending/failed.
  if (!dirty || !initialized || Date.now() < nextSaveAt) return;
  saveInFlight = true;
  setSyncStatus("Saving…");
  const payloadOps = cloneOps(ops);
  const baseVersion = version;
  try {
    const response = await fetch("/api/board", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ops: payloadOps, baseVersion }),
    });

    if (response.status === 409) {
      const payload = await response.json();
      if (!validRemote(payload)) throw new Error("Invalid conflict payload");
      if (payload.version < version) {
        deferSave("Waiting for sync · unsaved");
        return;
      }
      mergeRemote(pendingRemote && pendingRemote.version > payload.version ? pendingRemote : payload);
      saveQueued = dirty;
      return;
    }

    if (response.status === 413) {
      deferSave("Board full · save a PNG", true);
      return;
    }
    if (response.status === 400) {
      deferSave("Cannot save · export PNG", true);
      return;
    }
    if (!response.ok) {
      deferSave("Sync unavailable · unsaved");
      return;
    }
    const payload = await response.json();
    if (!validRemote(payload) || payload.version <= baseVersion ||
        !sameOps(payload.ops, payloadOps)) {
      throw new Error("Invalid save acknowledgement");
    }
    version = payload.version;
    setBaseOps(payloadOps);
    nextSaveAt = 0;
    saveRetryMs = 0;
    if (sameOps(ops, payloadOps)) {
      dirty = false;
      setSyncStatus("Synced");
    } else {
      dirty = true;
      saveQueued = true;
    }
  } catch {
    deferSave("Offline · unsaved");
  } finally {
    saveInFlight = false;
    absorbPendingRemote();
    if (saveQueued) {
      saveQueued = false;
      if (dirty) scheduleSave();
    }
  }
}

async function loadBoard() {
  if (loadInFlight || Date.now() < nextLoadAt) return;
  loadInFlight = true;
  try {
    const response = await fetch("/api/board", { cache: "no-store" });
    if (!response.ok) throw new Error("Shared board unavailable");
    let payload = await response.json();
    if (!validRemote(payload)) throw new Error("Invalid shared board");
    if (pendingRemote && pendingRemote.version > payload.version) payload = pendingRemote;
    nextLoadAt = 0;
    loadRetryMs = 0;
    if (!initialized) {
      pendingRemote = payload;
      absorbPendingRemote();
      return;
    }
    const remoteVersion = payload.version;
    if (remoteVersion <= version) {
      if (remoteVersion === version && !dirty && !saveInFlight) setSyncStatus("Synced");
      return;
    }
    if (localBusy() || dirty || saveInFlight) {
      pendingRemote = payload;
      return;
    }
    applyRemote(payload);
  } catch {
    loadRetryMs = Math.min(30_000, loadRetryMs ? loadRetryMs * 2 : 1000);
    nextLoadAt = Date.now() + loadRetryMs;
    if (!dirty && !saveInFlight) setSyncStatus(initialized ? "Offline · showing last board" : "Offline · board unavailable");
    else if (!initialized) setSyncStatus("Local only · waiting for board");
  } finally {
    loadInFlight = false;
  }
}

function commitOp(op) {
  commitOps([op]);
}

function commitOps(nextOps) {
  pushHistory();
  for (const op of nextOps) {
    ops.push(op);
    applyOp(ctx, op);
  }
  markDirty();
}

function startText(point) {
  commitText();
  pendingText = point;
  const rect = board.getBoundingClientRect();
  const scaleX = rect.width / boardW;
  const scaleY = rect.height / boardH;
  textBox.hidden = false;
  textBox.value = "";
  textBox.style.left = `${point.x * scaleX}px`;
  textBox.style.top = `${point.y * scaleY}px`;
  textBox.style.color = color1;
  textBox.style.fontSize = `${Math.max(14, currentSize() * 4) * scaleY}px`;
  textBox.focus();
}

function commitText() {
  if (!pendingText) return;
  const text = textBox.value.trim();
  const point = pendingText;
  pendingText = null;
  textBox.hidden = true;
  if (!text) {
    releaseSync();
    return;
  }
  commitOp({
    id: uid(),
    t: "text",
    x: point.x,
    y: point.y,
    text,
    color: color1,
    size: Math.max(14, currentSize() * 4),
  });
  releaseSync();
}

function pickColor(point, button) {
  const pixel = ctx.getImageData(Math.round(point.x), Math.round(point.y), 1, 1).data;
  const hex = `#${[pixel[0], pixel[1], pixel[2]].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  if (button === 2) {
    color2 = hex;
  } else {
    color1 = hex;
    activeColorSlot = 1;
  }
  updateColorUi();
}

function beginDraw(event) {
  if (drawing || event.isPrimary === false) return;
  if (event.pointerType === "mouse" && event.button !== 0 && event.button !== 2) return;
  event.preventDefault();
  commitText();
  const point = canvasPoint(event);
  const button = event.button === 2 ? 2 : 0;

  if (tool === "picker") {
    pickColor(point, button);
    return;
  }
  if (tool === "magnifier") {
    setZoom(button === 2 ? zoom / 1.25 : zoom * 1.25);
    return;
  }
  if (tool === "fill") {
    commitOp({ id: uid(), t: "fill", x: point.x, y: point.y, color: strokeColor(button) });
    return;
  }
  if (tool === "text") {
    startText(point);
    return;
  }

  drawing = true;
  activePointerId = event.pointerId;
  board.setPointerCapture(event.pointerId);

  if (tool === "select") {
    if (selectionRect && pointInSelection(point, selectionRect)) {
      currentOp = { t: "move-selection" };
      selectionDrag = startSelectionDrag(point);
      return;
    }
    currentOp = { t: "select", x1: point.x, y1: point.y, x2: point.x, y2: point.y };
    selectionRect = null;
    clearPreview();
    return;
  }

  if (SHAPE_TOOLS.has(tool)) {
    if (tool === "curve" && curveStep === 1 && curveBase) {
      currentOp = { ...curveBase, cx: point.x, cy: point.y };
    } else {
      currentOp = {
        id: uid(),
        t: "shape",
        shape: tool,
        x1: point.x,
        y1: point.y,
        x2: point.x,
        y2: point.y,
        color: strokeColor(button),
        fill: fillColorFor(button),
        size: currentSize(),
        fillMode,
      };
    }
    return;
  }

  const drawTool = tool === "eraser" ? "eraser" : tool;
  currentOp = {
    id: uid(),
    t: tool === "eraser" ? "erase" : "stroke",
    tool: drawTool,
    color: tool === "eraser" ? color2 : strokeColor(button),
    size: tool === "eraser" ? Math.max(8, currentSize() * 2) : currentSize(),
    points: [point],
  };
  applyOp(previewCtx, currentOp);

  if (tool === "airbrush") {
    airbrushTimer = setInterval(() => {
      if (!currentOp) return;
      const last = currentOp.points[currentOp.points.length - 1];
      currentOp.points.push(last);
      clearPreview();
      applyOp(previewCtx, currentOp);
    }, 40);
  }
}

function moveDraw(event) {
  if (!drawing || event.pointerId !== activePointerId || !currentOp) return;
  event.preventDefault();
  const point = canvasPoint(event);
  if (currentOp.t === "select") {
    currentOp.x2 = point.x;
    currentOp.y2 = point.y;
    clearPreview();
    drawMarquee(normalizeRect(currentOp.x1, currentOp.y1, currentOp.x2, currentOp.y2));
    return;
  }
  if (currentOp.t === "move-selection" && selectionDrag) {
    previewSelectionDrag(point);
    return;
  }
  if (currentOp.t === "shape") {
    if (tool === "curve" && curveStep === 1) {
      currentOp.cx = point.x;
      currentOp.cy = point.y;
    } else {
      currentOp.x2 = point.x;
      currentOp.y2 = point.y;
    }
    clearPreview();
    applyOp(previewCtx, currentOp);
    return;
  }

  const events = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
  for (const item of events.length ? events : [event]) {
    const next = canvasPoint(item);
    const last = currentOp.points.at(-1);
    if (!last || next.x !== last.x || next.y !== last.y) currentOp.points.push(next);
  }
  clearPreview();
  applyOp(previewCtx, currentOp);
}

function cancelDraw(event) {
  if (event && (!drawing || event.pointerId !== activePointerId)) return;
  if (event) event.preventDefault();
  drawing = false;
  activePointerId = null;
  clearInterval(airbrushTimer);
  airbrushTimer = 0;
  currentOp = null;
  curveStep = 0;
  curveBase = null;
  if (selectionDrag) {
    ctx.drawImage(selectionDrag.boardSnapshot, 0, 0);
    selectionRect = selectionDrag.rect;
    selectionDrag = null;
  }
  showSelection();
  releaseSync();
  setStatus("Drawing cancelled");
}

function endDraw(event) {
  if (!drawing || (event && event.pointerId !== activePointerId)) return;
  if (event) {
    event.preventDefault();
    moveDraw(event);
  }
  drawing = false;
  activePointerId = null;
  clearInterval(airbrushTimer);
  airbrushTimer = 0;
  clearPreview();

  if (!currentOp) return;
  const op = currentOp;
  currentOp = null;

  if (op.t === "select") {
    const rect = normalizeRect(op.x1, op.y1, op.x2, op.y2);
    selectionRect = rect.w >= 2 && rect.h >= 2 ? rect : null;
    showSelection();
    setStatus(selectionRect ? "Selection ready. Drag to move it, or use Ctrl+C, Ctrl+V, and Delete." : "No selection");
    releaseSync();
    return;
  }

  if (op.t === "move-selection") {
    finishSelectionDrag();
    releaseSync();
    return;
  }

  if (op.t === "shape" && op.shape === "curve") {
    if (curveStep === 0) {
      curveStep = 1;
      curveBase = op;
      currentOp = op;
      applyOp(previewCtx, op);
      drawing = false;
      setStatus("Drag again to bend the curve");
      return;
    }
    curveStep = 0;
    curveBase = null;
  }

  commitOp(op);
  releaseSync();
}

function undo() {
  if (drawing || curveStep) { cancelDraw(); return; }
  if (!undoStack.length) return;
  redoStack.push(cloneOps(ops));
  ops = undoStack.pop();
  selectionRect = null;
  replay();
  markDirty();
}

function redo() {
  if (drawing || curveStep) { cancelDraw(); return; }
  if (!redoStack.length) return;
  undoStack.push(cloneOps(ops));
  ops = redoStack.pop();
  selectionRect = null;
  replay();
  markDirty();
}

function pointInSelection(point, rect) {
  return point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h;
}

function startSelectionDrag(point) {
  const rect = selectionRect;
  const piece = document.createElement("canvas");
  piece.width = Math.max(1, Math.round(rect.w));
  piece.height = Math.max(1, Math.round(rect.h));
  piece.getContext("2d").drawImage(board, rect.x, rect.y, rect.w, rect.h, 0, 0, piece.width, piece.height);
  return {
    rect: { ...rect },
    startX: point.x,
    startY: point.y,
    dx: 0,
    dy: 0,
    boardSnapshot: snapshotCanvas(ctx),
    piece,
  };
}

function clampSelectionMove(rect, dx, dy) {
  const nextX = Math.max(0, Math.min(boardW - rect.w, rect.x + dx));
  const nextY = Math.max(0, Math.min(boardH - rect.h, rect.y + dy));
  return { dx: nextX - rect.x, dy: nextY - rect.y };
}

function previewSelectionDrag(point) {
  const drag = selectionDrag;
  const moved = clampSelectionMove(drag.rect, point.x - drag.startX, point.y - drag.startY);
  drag.dx = moved.dx;
  drag.dy = moved.dy;
  ctx.drawImage(drag.boardSnapshot, 0, 0);
  ctx.save();
  ctx.fillStyle = color2;
  ctx.fillRect(drag.rect.x, drag.rect.y, drag.rect.w, drag.rect.h);
  ctx.drawImage(drag.piece, drag.rect.x + drag.dx, drag.rect.y + drag.dy, drag.rect.w, drag.rect.h);
  ctx.restore();
  clearPreview();
  drawMarquee({
    x: drag.rect.x + drag.dx,
    y: drag.rect.y + drag.dy,
    w: drag.rect.w,
    h: drag.rect.h,
  });
}

function finishSelectionDrag() {
  const drag = selectionDrag;
  selectionDrag = null;
  if (!drag) return;
  ctx.drawImage(drag.boardSnapshot, 0, 0);
  if (!drag.dx && !drag.dy) {
    showSelection();
    return;
  }
  commitOp({
    id: uid(),
    t: "move",
    x: drag.rect.x,
    y: drag.rect.y,
    w: drag.rect.w,
    h: drag.rect.h,
    dx: drag.dx,
    dy: drag.dy,
    color: color2,
  });
  selectionRect = {
    x: drag.rect.x + drag.dx,
    y: drag.rect.y + drag.dy,
    w: drag.rect.w,
    h: drag.rect.h,
  };
  showSelection();
  setStatus("Moved selection");
}

function copySelection() {
  if (tool !== "select" || !selectionRect) return false;
  const rect = selectionRect;
  const piece = document.createElement("canvas");
  piece.width = Math.max(1, Math.round(rect.w));
  piece.height = Math.max(1, Math.round(rect.h));
  piece.getContext("2d").drawImage(board, rect.x, rect.y, rect.w, rect.h, 0, 0, piece.width, piece.height);
  selectionClipboard = {
    w: rect.w,
    h: rect.h,
    image: piece.toDataURL("image/png"),
    imageId: null,
    canvas: piece,
  };
  setStatus("Copied selection");
  return true;
}

function pasteSelection() {
  if (tool !== "select" || !selectionClipboard) return false;
  const width = selectionClipboard.w;
  const height = selectionClipboard.h;
  const cursor = pastePoint || { x: 0, y: 0 };
  const x = Math.max(0, Math.min(boardW - width, cursor.x));
  const y = Math.max(0, Math.min(boardH - height, cursor.y));
  const nextOps = [];
  if (!selectionClipboard.imageId ||
      !ops.some((op) => op.id === selectionClipboard.imageId && op.t === "paste-image")) {
    selectionClipboard.imageId = uid();
    nextOps.push({
      id: selectionClipboard.imageId,
      t: "paste-image",
      image: selectionClipboard.image,
    });
  }
  const pasteOp = {
    id: uid(),
    t: "paste",
    imageId: selectionClipboard.imageId,
    x,
    y,
    w: width,
    h: height,
  };
  if (selectionClipboard.canvas) {
    pasteCanvases.set(selectionClipboard.imageId, transparentPasteCanvas(selectionClipboard.canvas, width, height));
  }
  nextOps.push(pasteOp);
  commitOps(nextOps);
  selectionRect = { x, y, w: width, h: height };
  showSelection();
  setStatus("Pasted under the pointer. Drag to move it.");
  return true;
}

function deleteSelection() {
  if (!selectionRect) {
    setStatus("Select an area first");
    return;
  }
  const rect = selectionRect;
  selectionRect = null;
  commitOp({
    id: uid(),
    t: "clear-rect",
    x: rect.x,
    y: rect.y,
    w: rect.w,
    h: rect.h,
    color: color2,
  });
  clearPreview();
}

function applyImageAction(kind) {
  commitText();
  selectionRect = null;
  const op = { id: uid(), t: "transform", kind };
  if (kind === "resize") op.scale = 0.9;
  commitOp(op);
}

function newBoard() {
  if (!window.confirm("Clear the canvas? This removes the drawing on every device.")) return;
  commitText();
  pushHistory();
  ops = [{ id: uid(), t: "clear" }];
  selectionRect = null;
  replay();
  markDirty();
}

PALETTE.forEach((color) => {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.color = color;
  button.style.background = color;
  button.title = color;
  button.setAttribute("aria-label", `Color ${color}`);
  button.addEventListener("click", () => setActiveColor(color));
  button.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    color2 = color;
    updateColorUi();
  });
  paletteEl.appendChild(button);
});

document.querySelectorAll("[data-tool]").forEach((button) => {
  button.addEventListener("click", () => setTool(button.dataset.tool));
});

function closeMenus() {
  document.querySelectorAll(".menu-panel").forEach((panel) => {
    panel.hidden = true;
  });
  document.querySelectorAll("[data-menu], #brushMenuBtn").forEach((button) => {
    button.setAttribute("aria-expanded", "false");
  });
}

function positionBrushMenu() {
  const button = document.getElementById("brushMenuBtn");
  const menu = document.getElementById("brushMenu");
  const rect = button.getBoundingClientRect();
  const menuWidth = Math.max(168, menu.offsetWidth || 168);
  const left = Math.min(rect.left, window.innerWidth - menuWidth - 8);
  menu.style.top = `${Math.round(rect.bottom + 4)}px`;
  menu.style.left = `${Math.round(Math.max(8, left))}px`;
}

function savePng() {
  const link = document.createElement("a");
  link.download = "paint.png";
  link.href = board.toDataURL("image/png");
  link.click();
}

document.querySelectorAll("[data-menu]").forEach((button) => {
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    const panel = document.querySelector(`[data-panel="${button.dataset.menu}"]`);
    const open = panel.hidden;
    closeMenus();
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  });
});

document.getElementById("brushMenuBtn").addEventListener("click", (event) => {
  event.stopPropagation();
  const menu = document.getElementById("brushMenu");
  const open = menu.hidden;
  closeMenus();
  if (open) {
    menu.hidden = false;
    positionBrushMenu();
    document.getElementById("brushMenuBtn").setAttribute("aria-expanded", "true");
  }
});


document.addEventListener("click", closeMenus);

document.querySelectorAll("[data-action='new']").forEach((button) => button.addEventListener("click", newBoard));
document.querySelectorAll("[data-action='undo']").forEach((button) => button.addEventListener("click", undo));
document.querySelectorAll("[data-action='redo']").forEach((button) => button.addEventListener("click", redo));
document.querySelectorAll("[data-action='save']").forEach((button) => button.addEventListener("click", savePng));
document.querySelectorAll("[data-action='zoom-in']").forEach((button) => button.addEventListener("click", () => setZoom(zoom * 1.25)));
document.querySelectorAll("[data-action='zoom-out']").forEach((button) => button.addEventListener("click", () => setZoom(zoom / 1.25)));
document.querySelectorAll("[data-action='zoom-100']").forEach((button) => button.addEventListener("click", () => setZoom(1)));
document.querySelectorAll("[data-action='zoom-fit']").forEach((button) => button.addEventListener("click", () => {
  zoomMode = "fit";
  fitStage();
}));
document.querySelectorAll("[data-action='delete-selection']").forEach((button) => button.addEventListener("click", deleteSelection));
document.querySelectorAll("[data-action='rotate-right']").forEach((button) => button.addEventListener("click", () => applyImageAction("rotate-right")));
document.querySelectorAll("[data-action='rotate-left']").forEach((button) => button.addEventListener("click", () => applyImageAction("rotate-left")));
document.querySelectorAll("[data-action='flip-h']").forEach((button) => button.addEventListener("click", () => applyImageAction("flip-h")));
document.querySelectorAll("[data-action='flip-v']").forEach((button) => button.addEventListener("click", () => applyImageAction("flip-v")));
document.querySelectorAll("[data-action='resize']").forEach((button) => button.addEventListener("click", () => applyImageAction("resize")));

document.getElementById("color1Btn").addEventListener("click", () => {
  activeColorSlot = 1;
  updateColorUi();
});
document.getElementById("color2Btn").addEventListener("click", () => {
  activeColorSlot = 2;
  updateColorUi();
});

customColor.addEventListener("input", () => setActiveColor(customColor.value));
sizeSelect.addEventListener("change", () => {
  syncSizeControls(sizeSelect.value);
});
sizeSlider.addEventListener("input", () => {
  syncSizeControls(sizeSlider.value);
});
zoomSelect.addEventListener("change", () => setZoom(Number(zoomSelect.value) / 100));
zoomSlider.addEventListener("input", () => setZoom(Number(zoomSlider.value) / 100));
zoomSliderLeft.addEventListener("input", () => setZoom(Number(zoomSliderLeft.value) / 100));

document.querySelectorAll("[data-rail]").forEach((button) => {
  button.addEventListener("click", () => {
    const step = Number(button.dataset.step) || 0;
    if (button.dataset.rail === "size") {
      syncSizeControls(Math.max(1, Math.min(32, currentSize() + step)));
      return;
    }
    setZoom(zoom + step * 0.1);
  });
});

document.querySelectorAll("[data-handle]").forEach((handle) => {
  handle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    handleDrag = { x: event.clientX, y: event.clientY, zoom };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (!handleDrag) return;
    const delta = ((event.clientX - handleDrag.x) + (event.clientY - handleDrag.y)) / 240;
    setZoom(handleDrag.zoom + delta);
  });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
    handle.addEventListener(name, () => { handleDrag = null; });
  }
});
fillModeSelect.addEventListener("change", () => {
  fillMode = fillModeSelect.value;
});

board.addEventListener("pointerdown", beginDraw);
board.addEventListener("pointermove", (event) => {
  pastePoint = canvasPoint(event);
  moveDraw(event);
});
board.addEventListener("pointerup", endDraw);
board.addEventListener("pointercancel", cancelDraw);
board.addEventListener("lostpointercapture", cancelDraw);
board.addEventListener("contextmenu", (event) => event.preventDefault());

textBox.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    commitText();
  }
  if (event.key === "Escape") {
    pendingText = null;
    textBox.hidden = true;
    releaseSync();
  }
});
textBox.addEventListener("blur", commitText);

window.addEventListener("keydown", (event) => {
  // Leave native text editing and IME shortcuts intact in the editor.
  if (event.isComposing || event.target?.matches?.("input, textarea, select, [contenteditable='true']")) return;
  if (event.key === "Escape") {
    closeMenus();
    if (drawing || curveStep) {
      event.preventDefault();
      cancelDraw();
      return;
    }
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
    event.preventDefault();
    redo();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
    if (pendingText || event.target === textBox) return;
    if (!copySelection()) return;
    event.preventDefault();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") {
    if (pendingText || event.target === textBox) return;
    if (!pasteSelection()) return;
    event.preventDefault();
    return;
  }
  if (event.key === "Delete" || event.key === "Backspace") {
    if (pendingText || event.target === textBox) return;
    if (tool !== "select" || !selectionRect) return;
    event.preventDefault();
    deleteSelection();
  }
  if (event.key === "Escape" && selectionRect) {
    selectionRect = null;
    clearPreview();
  }
});

window.addEventListener("resize", () => {
  closeMenus();
  fitStage();
});
window.addEventListener("online", () => {
  if (Number.isFinite(nextSaveAt)) nextSaveAt = 0;
  nextLoadAt = 0;
  loadBoard();
  if (dirty) saveBoard();
});
window.addEventListener("beforeunload", (event) => {
  if (!dirty && !saveInFlight && !localBusy()) return;
  event.preventDefault();
  event.returnValue = "";
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    nextLoadAt = 0;
    loadBoard();
    if (dirty) saveBoard();
  }
});

updateColorUi();
setTool("pencil");
syncSizeControls(sizeSelect.value);
replay();
fitStage();
requestAnimationFrame(() => fitStage());
loadBoard();
setInterval(() => {
  if (dirty) saveBoard();
  if (!document.hidden) loadBoard();
  absorbPendingRemote();
}, POLL_MS);
