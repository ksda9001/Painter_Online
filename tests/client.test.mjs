import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const backend = await readFile(new URL('../functions/api/board.js', import.meta.url), 'utf8');
const { onRequestGet, onRequestPut } = await import(`data:text/javascript;base64,${Buffer.from(backend).toString('base64')}`);

function element(id='') {
  return {
    id, textContent:'', title:'', value: id.includes('zoom') ? '100' :'3',
    options: [{value:'3'},{value:'100'}], children: [], hidden:false,
    style:{}, dataset:{}, clientHeight:700,clientWidth:1100,
    min:'1',max:'100',classList:{toggle(){}},
    setAttribute(){}, getAttribute(){return null;},
    appendChild(child){this.children.push(child);this.options.push(child);},
    addEventListener(){}, querySelector(){return null;},focus(){},
    getBoundingClientRect(){return {left:0,top:0,width:800,height:500}},
    setPointerCapture(){},
    getContext(){
      return new Proxy({canvas:this}, {get(obj,key) {
        if (key in obj) return obj[key];
        if(key==='getImageData') return ()=>({data:new Uint8ClampedArray(4)});
        return ()=>{};
      }});
    },
  };
}
const op=(id)=>({id,t:'stroke',tool:'pencil',color:'#000000',size:3,points:[{x:10,y:20}]});
const plain=value=>JSON.parse(JSON.stringify(value));
async function harness(initial, canRead=true) {
  let state={ board:initial,canRead, puts:0,writes:0,failWrite:false,failRead:false };
  const stored = {
    async get(key) { assert.equal(key,'board');return JSON.stringify(state.board); },
    async put(key,raw) { assert.equal(key,'board');if(state.failWrite)throw Error('offline');state.board=JSON.parse(raw);state.writes++; },
  };
  const elements=new Map();
  const doc={
    getElementById(id){ if(!elements.has(id))elements.set(id,element(id));return elements.get(id);},
    querySelectorAll(){return [];},querySelector(){return null;},
    createElement:()=>element(),addEventListener(){},hidden:false,
  };
  const context=vm.createContext({
    document:doc,window:{addEventListener(){}},HTMLCanvasElement:class{},Image:class{},
    requestAnimationFrame(fn){fn();},setTimeout(){return 1;},clearTimeout(){},setInterval(){return 1;},clearInterval(){},
    fetch:async (path,opts={})=>{
      assert.equal(path,'/api/board');
      if(opts.method==='PUT'){
        state.puts++;
        return onRequestPut({env:{PAINTER:stored},request:new Request('https://local.invalid'+path,opts)});
      }
      if(!state.canRead||state.failRead) return new Response('{}',{status:503});
      return onRequestGet({env:{PAINTER:stored}});
    }
  });
  vm.runInContext(app,context);
  await new Promise(resolve=>setImmediate(resolve));
  const run=expression=>vm.runInContext(expression,context);
  return {state,run,doc};
}
test('initial version zero board is authoritative, including nonempty legacy history',async()=>{
  const h=await harness({version:0,ops:[op('existing')]});
  assert.equal(h.run('initialized'),true);
  assert.deepEqual(plain(h.run('ops')),[op('existing')]);
  assert.equal(h.state.puts,0);
});
test('failed initial read blocks writes until authoritative board arrives, then preserves original ops',async()=>{
  const h=await harness({version:7,ops:[op('existing')]},false);
  assert.equal(h.run('initialized'),false);
  h.run(`commitOp(${JSON.stringify(op('local'))})`);
  await h.run('saveBoard()');
  assert.equal(h.state.puts,0);
  h.state.canRead=true;
  h.run('nextLoadAt=0');
  await h.run('loadBoard()');
  await h.run('saveBoard()');
  assert.deepEqual(h.state.board.ops,[op('existing'),op('local')]);
  assert.equal(h.run('dirty'),false);
});
test('remote undo/clear is not resurrected; conflicting local clear is skipped',async()=>{
  const h=await harness({version:2,ops:[op('old')]});
  h.run(`commitOp(${JSON.stringify(op('added'))})`);
  h.state.board={version:3,ops:[{id:'remote-clear',t:'clear'},op('remote')]};
  await h.run('saveBoard()');
  await h.run('saveBoard()');
  assert.deepEqual(h.state.board.ops,[{id:'remote-clear',t:'clear'},op('remote'),op('added')]);
  assert.equal(h.run('undoStack.length'),0);
  // Simulate a user-approved local New conflicting with an intervening write.
  h.run("ops=[{id:'local-clear',t:'clear'}];markDirty()");
  h.state.board={version:5,ops:h.state.board.ops.concat(op('another-remote'))};
  const before=JSON.stringify(h.state.board);
  await h.run('saveBoard()');
  await h.run('saveBoard()');
  assert.equal(JSON.stringify(h.state.board),before);
  assert.match(h.doc.getElementById('status').textContent,/was not repeated/);
});
test('temporary KV failure backs off writes; stale conflict cannot regress local version',async()=>{
  const h=await harness({version:3,ops:[op('old')]});
  h.run(`commitOp(${JSON.stringify(op('new'))})`);
  h.state.failWrite=true;
  await h.run('saveBoard()');
  assert.ok(h.run('nextSaveAt > Date.now()'));
  assert.equal(h.state.puts,1);
  await h.run('saveBoard()');
  assert.equal(h.state.puts,1);
  h.state.failWrite=false;
  h.state.board={version:2,ops:[]};
  h.run('nextSaveAt=0');
  await h.run('saveBoard()');
  assert.equal(h.run('version'),3);
  assert.equal(h.run('dirty'),true);
  assert.equal(h.state.writes,0);
});
test('pointer cancellation discards partial operation and releases deferred remote sync',async()=>{
  const h=await harness({version:3,ops:[op('old')]});
  h.run(`drawing=true;activePointerId=1;currentOp=${JSON.stringify(op('draft'))};curveStep=1;curveBase=currentOp`);
  h.state.board={version:4,ops:[op('remote')]};
  await h.run('loadBoard()');
  assert.equal(h.run('version'),3);
  h.run("cancelDraw({pointerId:1,preventDefault(){}})");
  assert.equal(h.run('drawing'),false);
  assert.equal(h.run('curveStep'),0);
  assert.deepEqual(plain(h.run('ops')),[op('remote')]);
  assert.equal(h.state.writes,0);
});
test('new paste keeps its invisible source asset when an intervening remote edit removed it',async()=>{
  const h=await harness({version:3,ops:[{id:'asset',t:'paste-image',image:'data:image/png;base64,test'}]});
  const result=h.run("mergeOps([{id:'remote',t:'clear'}], [{id:'asset',t:'paste-image',image:'data:image/png;base64,test'},{id:'new-paste',t:'paste',imageId:'asset'}])");
  assert.deepEqual(plain(result.ops).map(x=>x.id),['remote','asset','new-paste']);
});
