import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const source = await readFile(new URL('../functions/api/board.js', import.meta.url), 'utf8');
const { onRequestGet, onRequestPut } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const legacy = { id: 'existing', t: 'shape', shape: 'rect', x1: 50, y1: 50, x2: 150, y2: 150, fill: '#d02020', color: '#111111', size: 2, fillMode: 'both' };
let board = { version: 5, ops: [legacy] };
let writes = 0, puts = 0;
let readsAvailable = true;
const kv = {
  async get(key) { assert.equal(key, 'board'); return JSON.stringify(board); },
  async put(key, value) { assert.equal(key, 'board'); board = JSON.parse(value); writes++; },
};
const staticFiles = new Map();
for (const [name, type] of [['index.html','text/html'], ['app.js','text/javascript'], ['styles.css','text/css'], ['help.html','text/html'], ['sitemap.xml','application/xml'], ['robots.txt','text/plain']]) {
  staticFiles.set('/' + name, { data: await readFile(new URL('../public/' + name, import.meta.url)), type });
}
staticFiles.set('/', staticFiles.get('/index.html'));
const server = createServer(async (req, res) => {
  try {
    if (req.url === '/api/board') {
      if (req.method === 'GET' && !readsAvailable) {
        res.writeHead(503, { 'content-type': 'application/json' }); return res.end('{"error":"test offline"}');
      }
      let result;
      if (req.method === 'GET') result = await onRequestGet({ env: { PAINTER: kv } });
      else {
        puts++;
        const chunks = [];
        for await (const part of req) chunks.push(part);
        result = await onRequestPut({ env: { PAINTER: kv }, request: new Request('http://localhost/api/board', {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: Buffer.concat(chunks) }) });
      }
      res.writeHead(result.status, Object.fromEntries(result.headers.entries()));
      return res.end(await result.text());
    }
    const file = staticFiles.get(req.url);
    if (!file) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': file.type }); return res.end(file.data);
  } catch (error) {
    res.writeHead(500); return res.end(String(error));
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/`;
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
    args: ['--no-sandbox'],
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => document.getElementById('syncStatus').textContent === 'Synced');
  assert.equal(await page.title(), 'Painter Online — Free Shared Drawing Board');
  assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), 'https://painter-online.pages.dev/');
  assert.equal(await page.locator('h1').innerText(), 'Painter Online');
  assert.deepEqual(await page.evaluate(() => Array.from(document.getElementById('board').getContext('2d').getImageData(100,100,1,1).data)), [208,32,32,255]);
  assert.equal(board.ops.length, 1);
  console.log('PASS existing board loads and renders unchanged; semantic SEO present');

  async function clickAt(p, x, y) {
    const bounds = await p.locator('#board').boundingBox();
    await p.mouse.click(bounds.x + bounds.width*x, bounds.y + bounds.height*y);
  }
  async function waitFor(condition, timeout=6000) {
    const deadline = Date.now()+timeout;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error('timed out waiting for expected mock KV');
      await new Promise(resolve => setTimeout(resolve, 40));
    }
  }
  await clickAt(page, .45, .5);
  await waitFor(() => board.ops.length === 2);
  assert.deepEqual(board.ops[0], legacy);
  await page.waitForFunction(() => document.getElementById('syncStatus').textContent === 'Synced');
  console.log('PASS real canvas click appends a stroke without altering prior data');

  const mobile = await context.newPage({ viewport: {width: 390,height: 700} });
  await mobile.setViewportSize({ width:390, height:700 });
  await mobile.goto(url);
  await mobile.waitForFunction(() => document.getElementById('syncStatus').textContent === 'Synced');
  assert.ok((await mobile.locator('#board').boundingBox()).height > 100);
  assert.ok(await mobile.locator('#syncStatus').isVisible());
  assert.ok(await mobile.evaluate(() => {
    const ribbon = document.getElementById('ribbon');
    return ribbon.scrollWidth > ribbon.clientWidth && document.documentElement.scrollWidth === window.innerWidth;
  }));
  console.log('PASS mobile toolbar scrolls without clipping drawing or sync status');

  // The second device's first GET fails; its edits must not be written using
  // a guess at the remote state. Reconnection merges them into the shared board.
  await mobile.close();
  readsAvailable = false;
  const second = await context.newPage();
  await second.goto(url);
  await second.waitForFunction(() => document.getElementById('syncStatus').textContent.includes('Offline'));
  const firstWrites = writes, firstPuts = puts;
  await clickAt(second,.65,.6);
  await second.waitForFunction(() => document.getElementById('syncStatus').textContent.includes('waiting'));
  await second.waitForTimeout(850);
  assert.equal(writes, firstWrites);
  assert.equal(puts, firstPuts);
  readsAvailable = true;
  await waitFor(() => board.ops.length === 3);
  assert.deepEqual(board.ops[0], legacy);
  await second.waitForFunction(() => document.getElementById('syncStatus').textContent === 'Synced');
  await page.waitForFunction(() => ops.length === 3 && document.getElementById('syncStatus').textContent === 'Synced');
  await second.close();
  console.log('PASS offline initial draw waits for read, then merges and persists without erasing existing ops');

  // Simulate a simultaneous remote clear from another client. The original
  // browser hasn't received the new GET but receives the real API's 409.
  readsAvailable = false;
  const remoteClear = {id:'remote-clear',t:'clear'};
  const remoteStroke = { id: 'remote-mark', t:'stroke', tool:'pencil', color:'#00aa00', size:3, points:[{x:15,y:15}] };
  board = { version: board.version + 1, ops:[remoteClear,remoteStroke] };
  const beforeConflictPuts = puts;
  await clickAt(page,.7,.4);
  await waitFor(() => puts >= beforeConflictPuts+2 && board.ops.length === 3);
  assert.deepEqual(board.ops.slice(0,2), [remoteClear,remoteStroke]);
  assert.equal(board.ops.some(op => op.id === 'existing'), false);
  await page.waitForFunction(() => document.getElementById('syncStatus').textContent === 'Synced');
  assert.equal(await page.evaluate(() => undoStack.length), 0);
  console.log('PASS 409 preserves remote clear, retains new local stroke, invalidates stale undo history');

  const latestOp = { id:'new-remote', t:'stroke', tool:'pencil',color:'#123456',size:3,points:[{x:45,y:45}] };
  board = {version:board.version+1, ops:board.ops.concat(latestOp)};
  const remoteBeforeClear=JSON.stringify(board);
  page.once('dialog', dialog=>dialog.accept());
  await page.getByRole('button',{name:'File',exact:true}).click();
  await page.getByRole('button',{name:'New',exact:true}).click();
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('was not repeated'));
  assert.equal(JSON.stringify(board),remoteBeforeClear);
  console.log('PASS conflicting local New cannot clear a newer remote drawing');

  readsAvailable = true;
  const beforeCancel = writes;
  const bounds = await page.locator('#board').boundingBox();
  await page.mouse.move(bounds.x + bounds.width*.6, bounds.y + bounds.height*.5);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width*.65,bounds.y+bounds.height*.55);
  await page.locator('#board').dispatchEvent('pointercancel',{pointerId:1,pointerType:'mouse',isPrimary:true});
  await page.mouse.up();
  await page.waitForTimeout(500);
  assert.equal(writes,beforeCancel);
  assert.equal(await page.evaluate(() => drawing),false);
  console.log('PASS pointer cancellation does not commit partial drawing');

  const help = await context.newPage();
  await help.goto(url+'help.html');
  assert.ok(await help.getByRole('heading',{name:'How to use Painter Online'}).isVisible());
  assert.ok(await help.locator('main').innerText().then(value=>value.includes('public, shared board')));
  const sitemap = await (await context.request.get(url+'sitemap.xml')).text();
  assert.ok(sitemap.includes('/help.html'));
  assert.deepEqual(pageErrors,[]);
  console.log('PASS public help page, sitemap, and no app exceptions');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
