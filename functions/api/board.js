const KEY = "board";
const MAX_OPS = 4000;
const MAX_BYTES = 8_000_000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function emptyBoard() {
  return { version: 0, ops: [] };
}

function parseBoard(raw) {
  if (!raw) return emptyBoard();
  try {
    const parsed = JSON.parse(raw);
    return {
      version: Number.isInteger(parsed.version) ? parsed.version : 0,
      ops: Array.isArray(parsed.ops) ? parsed.ops : [],
    };
  } catch {
    return emptyBoard();
  }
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
  return json(await readBoard(env.PAINTER));
}

export async function onRequestPut({ request, env }) {
  if (!env.PAINTER) {
    return json({ error: "Missing PAINTER KV binding" }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const ops = body.ops;
  const baseVersion = Number(body.baseVersion);
  if (!validOps(ops)) {
    return json({ error: "Invalid ops" }, 400);
  }
  if (!Number.isInteger(baseVersion) || baseVersion < 0) {
    return json({ error: "Invalid base version" }, 400);
  }

  const encoded = JSON.stringify({ ops, version: baseVersion });
  if (encoded.length > MAX_BYTES) {
    return json({ error: "Board too large" }, 413);
  }

  const current = await readBoard(env.PAINTER);
  if (current.version !== baseVersion) {
    return json({ conflict: true, ops: current.ops, version: current.version }, 409);
  }

  const next = {
    ops,
    version: current.version + 1,
    updatedAt: Date.now(),
  };
  await env.PAINTER.put(KEY, JSON.stringify(next));
  return json({ ops: next.ops, version: next.version });
}
