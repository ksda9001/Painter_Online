const KEY = "board";
const MAX_OPS = 4000;
const MAX_BYTES = 8_000_000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow, noarchive",
    },
  });
}

function emptyBoard() {
  return { version: 0, ops: [] };
}

function parseBoard(raw) {
  // Only an absent KV key is a new board. An unreadable existing record must
  // never become an empty board that a client can accidentally overwrite.
  if (raw === null) return emptyBoard();
  const parsed = JSON.parse(raw);
  if (!isPlainObject(parsed) || !Number.isInteger(parsed.version) ||
      parsed.version < 0 || !Array.isArray(parsed.ops) ||
      !parsed.ops.every((op) => isPlainObject(op) && typeof op.id === "string" && typeof op.t === "string")) {
    throw new Error("Invalid stored board");
  }
  return { version: parsed.version, ops: parsed.ops };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validOps(ops) {
  if (!Array.isArray(ops) || ops.length > MAX_OPS) return false;
  return ops.every((op) => isPlainObject(op) && typeof op.id === "string" && typeof op.t === "string");
}

async function readBoard(kv) {
  return parseBoard(await kv.get(KEY));
}

export async function onRequestGet({ env }) {
  if (!env.PAINTER) {
    return json({ error: "Missing PAINTER KV binding" }, 500);
  }
  try {
    return json(await readBoard(env.PAINTER));
  } catch {
    return json({ error: "Shared board unavailable; existing data has been preserved" }, 503);
  }
}

export async function onRequestPut({ request, env }) {
  if (!env.PAINTER) {
    return json({ error: "Missing PAINTER KV binding" }, 500);
  }

  if (Number(request.headers.get("content-length")) > MAX_BYTES) {
    return json({ error: "Board too large" }, 413);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  if (!isPlainObject(body)) {
    return json({ error: "Invalid board payload" }, 400);
  }
  const ops = body.ops;
  const baseVersion = body.baseVersion;
  if (!validOps(ops)) {
    return json({ error: "Invalid ops" }, 400);
  }
  if (!Number.isInteger(baseVersion) || baseVersion < 0) {
    return json({ error: "Invalid base version" }, 400);
  }

  const encoded = JSON.stringify({ ops, version: baseVersion });
  if (new TextEncoder().encode(encoded).byteLength > MAX_BYTES) {
    return json({ error: "Board too large" }, 413);
  }

  let current;
  try {
    current = await readBoard(env.PAINTER);
  } catch {
    return json({ error: "Shared board unavailable; existing data has been preserved" }, 503);
  }
  if (current.version !== baseVersion) {
    return json({ conflict: true, ops: current.ops, version: current.version }, 409);
  }

  const next = {
    ops,
    version: current.version + 1,
    updatedAt: Date.now(),
  };
  try {
    await env.PAINTER.put(KEY, JSON.stringify(next));
  } catch {
    return json({ error: "Could not save shared board" }, 503);
  }
  return json({ ops: next.ops, version: next.version });
}
