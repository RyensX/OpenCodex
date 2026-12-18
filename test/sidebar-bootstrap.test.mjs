import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import { enhancementPlugin } from '../scripts/enhancements.mjs';
import {createGraphCodec} from '../src/bridge/graph.mjs';

const channel = 'codex_desktop:get-initial-sidebar-bootstrap';
const orderKey = 'unified-sidebar-project-order-v1';
const original = ['codex:project:a', 'codex:project:b'];
const sorted = [...original].reverse();
const prefs = {type:'persisted-atom-sync', state:{
  [orderKey]:original, 'codex-sidebar-sort-mode-v1':'updated_at'
}};
const snapshot = {
  globalStateEntries:[{key:'local-projects', value:{a:{rootPaths:['/a']}, b:{rootPaths:['/b']}}}],
  catalogEntries:[{threadId:'chat', cwd:'/b', sourceRecencyAt:10000}]
};
const codec = createGraphCodec();
const settle = () => new Promise(resolve=>setImmediate(resolve));

async function environment(entry) {
  // 从源码打包正式入口，替身只提供宿主传输和启动阶段所需的 DOM。
  const {outputFiles} = await build({entryPoints:[fileURLToPath(new URL(entry,import.meta.url))],
    plugins:[enhancementPlugin],bundle:true,write:false,format:'iife',globalName:'entry'});
  const messages = [];
  const noop = ()=>{};
  const page = vm.createContext({
    innerHeight:800,URL,crypto,queueMicrotask,setTimeout,clearTimeout,requestAnimationFrame:noop,
    // 模拟桌面宽屏，供移动端设置初始化和订阅媒体查询变化。
    matchMedia:()=>({matches:false,addEventListener:noop,removeEventListener:noop}),
    location:new URL('http://localhost/'),sessionStorage:{getItem:()=>null,setItem:noop},
    Element:class {},DocumentFragment:class {},MutationObserver:class {observe(){} disconnect(){}},
    addEventListener:noop,removeEventListener:noop,postMessage:m=>messages.push(structuredClone(m)),
    document:{addEventListener:noop,removeEventListener:noop,querySelectorAll:()=>[],
      // 网页入口会在侧栏初始化前向 head 添加标签页图标。
      head:{append:noop},
      createElement:()=>({dataset:{},remove:noop}),documentElement:{append:noop,style:{getPropertyValue:()=>'',setProperty:noop}}},
    __ocSettings:{enhancements:{recentProjects:true}}
  });
  page.window=page;
  return {page,messages,start:()=>vm.runInContext(outputFiles[0].text,page)};
}

test('网页启动复用本机同步 IPC 快照，读取一次并按会话活动排序',async()=>{
  const {page,messages,start}=await environment('../src/browser/main.mjs');
  const requests=[];
  let socket;
  page.WebSocket=class {constructor(){socket=this} send(){}};
  page.XMLHttpRequest=class {
    open(method,url,async){assert.equal(async,false)}
    setRequestHeader(){}
    send(body){
      requests.push(JSON.parse(body).channel);
      this.responseText=JSON.stringify({value:codec.pack(snapshot)});
    }
  };
  page.electronBridge={getInitialSidebarBootstrap:()=>page.__ocRequire('electron').ipcRenderer.sendSync(channel)};
  start();
  await settle();
  assert.equal(requests.length,0);
  const returned=page.electronBridge.getInitialSidebarBootstrap();
  assert.deepEqual(structuredClone(returned),snapshot);
  socket.onmessage({data:JSON.stringify({op:'event',channel:'codex_desktop:message-for-view',body:codec.pack([prefs])})});
  await settle();
  assert.deepEqual(requests,[channel]);
  assert.deepEqual(messages.filter(m=>m.key===orderKey).at(-1)?.value,sorted);
});

test('本地中途附着补读一次快照，重复附着后仍使用首次读取的排序数据',async()=>{
  const {page,messages,start}=await environment('../src/enhancements/local.mjs');
  let reads=0, receive;
  page.electronBridge={getInitialSidebarBootstrap:()=>{reads++;return vm.runInContext('('+JSON.stringify(snapshot)+')',page)}};
  const endpoint={getState(){},setState(){},postMessage(){}};
  const hub={interceptHostMessages(fn){receive=fn;return ()=>{}},subscribe(){},dispatchHostMessage(){}};
  start();
  const attach=()=>page.entry.mountLocal([endpoint,hub],page.__ocSettings,'sidebar-test',()=>{});
  const runtime=attach();
  try {
    await settle();
    assert.equal(attach(),runtime);
    receive(vm.runInContext('('+JSON.stringify(prefs)+')',page));
    await settle();
    assert.equal(reads,1);
    assert.deepEqual(messages.filter(m=>m.key===orderKey).at(-1)?.value,sorted);
  } finally {runtime.dispose()}
});

test('新版桌面订阅会话目录，默认按活动排序，切换手动模式后可恢复', async () => {
  const { page, messages, start } = await environment('../src/enhancements/local.mjs');
  start();
  // 用宿主视图信号模拟官方的读、写和订阅接口，不提供旧版启动 IPC。
  const fixture = vm.runInContext(`(() => {
    const subscriptions = new Set();
    function signal(key, value) {
      const listeners = new Set();
      return {key, value$: {
        get: () => value,
        set(next) {value = next; for (const cb of listeners) cb();},
        subscribe(cb) {
          listeners.add(cb); subscriptions.add(cb);
          return () => {listeners.delete(cb); subscriptions.delete(cb)};
        }
      }};
    }
    const order = signal('${orderKey}', ${JSON.stringify(original)});
    const mode = signal('codex-sidebar-sort-mode-v1');
    const query = {queryKey:['renamed-bootstrap'],state:{data:${JSON.stringify(snapshot)}}};
    const cache = {getAll:()=>[query], subscribe(cb){subscriptions.add(cb);return ()=>subscriptions.delete(cb)}};
    const catalog = {current:{
      byConversation:new Map(), keys:['chat'], read:()=>({threadId:'chat',cwd:'/b',sourceRecencyAt:10000}),
      reader:{subscribe(cb){this.notify=cb;subscriptions.add(cb);return ()=>subscriptions.delete(cb)}}
    }};
    const objects = [order, mode, catalog, {queryClient:{getQueryCache:()=>cache}},
      {getState(){},setState(){},postMessage(){}},
      {interceptHostMessages(){return ()=>{}},subscribe(){},dispatchHostMessage(){}}];
    return {objects,order:order.value$,mode:mode.value$,catalog,subscriptions};
  })()`, page);
  const runtime = page.entry.mountLocal(fixture.objects, page.__ocSettings, 'modern', () => {});
  try {
    await settle();
    const current = () => structuredClone(fixture.order.get());
    assert.deepEqual(current(), sorted);
    const stop = runtime.subscribeProjectOrder(event => messages.push(structuredClone(event.value)));
    assert.deepEqual(messages.at(-1), sorted);
    fixture.catalog.current.read = () => ({threadId:'new',cwd:'/a',sourceRecencyAt:20000});
    fixture.catalog.current.reader.notify();
    await settle();
    assert.deepEqual(current(), original);
    assert.deepEqual(messages.at(-1), original);
    fixture.mode.set('manual');
    fixture.order.set(sorted);
    await settle();
    assert.deepEqual(current(), sorted);
    fixture.mode.set('updated_at');
    await settle();
    assert.deepEqual(current(), original);
    stop();
  } finally { runtime.dispose(); }
  assert.deepEqual(structuredClone(fixture.order.get()), sorted);
  assert.equal(fixture.subscriptions.size, 0);
});
