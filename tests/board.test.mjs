import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../functions/api/board.js', import.meta.url), 'utf8');
const { onRequestGet, onRequestPut } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

function fakeKV(raw = null) {
  const state = { raw, writes: 0 };
  return { state,
    async get(key) { assert.equal(key, 'board'); return state.raw; },
    async put(key, value) { assert.equal(key, 'board'); state.raw = value; state.writes++; },
  };
}
function put(kv, body) {
  return onRequestPut({ env: { PAINTER: kv }, request: new Request('https://test.invalid/api/board',
    { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
}
function get(kv) { return onRequestGet({ env: { PAINTER: kv } }); }

const legacyOp = { id: 'old', t: 'shape', shape: 'rect', x1: 1, y1: 2, x2: 3, y2: 4, size: 2, color: '#000000', fill: '#ffffff', fillMode: 'both' };
test('existing board is read unchanged and accepts compatible operation append', async () => {
  const kv = fakeKV(JSON.stringify({ ops: [legacyOp], version: 7, updatedAt: 123 }));
  const response = await get(kv);
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  assert.deepEqual(await response.json(), { ops: [legacyOp], version: 7 });
  const newer = { id: 'new', t: 'text', text: '你好', x: 10, y: 10, color: '#111111', size: 16 };
  assert.equal((await put(kv, { ops: [legacyOp, newer], baseVersion: 7 })).status, 200);
  assert.deepEqual(JSON.parse(kv.state.raw).ops, [legacyOp, newer]);
  assert.equal(JSON.parse(kv.state.raw).version, 8);
});
test('corrupted or structurally invalid stored boards remain untouched', async () => {
  for (const raw of ['not JSON', '', 'null', '{"version":0}', '{"version":-1,"ops":[]}']) {
    const kv = fakeKV(raw);
    assert.equal((await get(kv)).status, 503);
    assert.equal((await put(kv, { ops: [], baseVersion: 0 })).status, 503);
    assert.equal(kv.state.writes, 0);
    assert.equal(kv.state.raw, raw);
  }
});
test('absent board initializes without a migration', async () => {
  const kv = fakeKV();
  assert.deepEqual(await (await get(kv)).json(), { ops: [], version: 0 });
  assert.equal((await put(kv, { ops: [legacyOp], baseVersion: 0 })).status, 200);
  assert.equal(JSON.parse(kv.state.raw).version, 1);
});
test('stale version returns remote history and never writes', async () => {
  const kv = fakeKV(JSON.stringify({ ops: [legacyOp], version: 8 }));
  const response = await put(kv, { ops: [], baseVersion: 7 });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { conflict: true, ops: [legacyOp], version: 8 });
  assert.equal(kv.state.writes, 0);
});
test('malformed payloads and null base version rejected', async () => {
  const kv = fakeKV();
  for (const body of [null, [], {}, { ops: [], baseVersion: null }, { ops: [], baseVersion: 0.5 }, { ops: [null], baseVersion: 0 }]) {
    assert.equal((await put(kv, body)).status, 400);
  }
  assert.equal(kv.state.writes, 0);
});
test('UTF-8 bytes, not JavaScript characters, enforce the board size limit', async () => {
  const kv = fakeKV();
  const op = { id: 'very-big', t: 'text', text: '界'.repeat(2_700_000) };
  assert.equal((await put(kv, { ops: [op], baseVersion: 0 })).status, 413);
  assert.equal(kv.state.writes, 0);
});
test('KV failure returns recoverable status without a false save acknowledgement', async () => {
  const kv = fakeKV();
  kv.put = async () => { throw new Error('unavailable'); };
  assert.equal((await put(kv, { ops: [], baseVersion: 0 })).status, 503);
  assert.equal(kv.state.writes, 0);
  kv.get = async () => { throw new Error('unavailable'); };
  assert.equal((await get(kv)).status, 503);
});
