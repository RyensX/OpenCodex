import test from 'node:test';
import assert from 'node:assert/strict';
import {projectOrdering} from '../src/enhancements/recent-projects/ordering.mjs';
const key='unified-sidebar-project-order-v1';
const snapshot=()=>({globalStateEntries:[{key:'local-projects',value:{a:{rootPaths:['/repo'],updatedAt:1000},b:{rootPaths:['/repo/nested'],updatedAt:2000}}}],catalogEntries:[{threadId:'chat',cwd:'/repo/nested/src',sourceRecencyAt:10000}]});
test('真实统一项目顺序按最近聊天排序，手动模式及卸载恢复原顺序',async()=>{
  const emitted=[],runtime=projectOrdering(true,message=>emitted.push(message));
  runtime.observe(snapshot());runtime.observe({type:'persisted-atom-sync',state:{[key]:['codex:project:a','codex:project:b'],'flat-project-sidebar-preferences-v1':{projectSortMode:'updated_at'}}});await Promise.resolve();
  assert.deepEqual(emitted.at(-1).value,['codex:project:b','codex:project:a']);
  const count=emitted.length;runtime.observe(emitted.at(-1));await Promise.resolve();assert.equal(emitted.length,count);
  runtime.observe({type:'persisted-atom-updated',key:'codex-sidebar-sort-mode-v1',value:'manual'});await Promise.resolve();assert.deepEqual(emitted.at(-1).value,['codex:project:a','codex:project:b']);
  runtime.observe({type:'persisted-atom-updated',key:'codex-sidebar-sort-mode-v1',value:'updated_at'});await Promise.resolve();assert.equal(emitted.at(-1).value[0],'codex:project:b');
  runtime.dispose();assert.deepEqual(emitted.at(-1).value,['codex:project:a','codex:project:b']);assert.ok(emitted.every(message=>message.type==='persisted-atom-updated'));
});
test('内部临时分类会话不改变项目活动时间',async()=>{
  const emitted=[],runtime=projectOrdering(true,message=>emitted.push(message));runtime.observe(snapshot());runtime.observe({type:'persisted-atom-sync',state:{[key]:['codex:project:a','codex:project:b'],'codex-sidebar-sort-mode-v1':'updated_at'}});await Promise.resolve();
  runtime.observe({method:'thread/started',params:{thread:{id:'internal',cwd:'/repo',ephemeral:true,updatedAt:999999}}});runtime.observe({method:'turn/completed',params:{threadId:'internal',turn:{completedAt:999999}}});await Promise.resolve();
  assert.equal(emitted.at(-1).value[0],'codex:project:b');runtime.dispose();
});

test('关联云项目使用原生统一键，未知项目保持相对顺序',async()=>{
  const emitted=[],runtime=projectOrdering(true,message=>emitted.push(message));runtime.observe({globalStateEntries:[{key:'local-projects',value:{a:{rootPaths:['/a'],updatedAt:5,chatGptBacking:{projectId:'cloud-a'}}}}]});
  runtime.observe({type:'persisted-atom-sync',state:{[key]:['cloud:unknown-one','codex:project:a','cloud:unknown-two'],'codex-sidebar-sort-mode-v1':'updated_at'}});await Promise.resolve();
  assert.deepEqual(emitted.at(-1).value,['chatgpt:project:cloud-a','cloud:unknown-one','cloud:unknown-two']);runtime.dispose();
});

test('Windows 项目目录支持中文、空格、盘符和目录边界',async()=>{
  const {projectRootLength} = await import('../src/enhancements/recent-projects/paths.mjs');
  const root = String.raw`C:\工作区\Project A`;
  assert.ok(projectRootLength('c:/工作区/project a/src', root) > 0);
  assert.equal(projectRootLength('c:/工作区/project ab/src', root), -1);
  assert.equal(projectRootLength('/Repo/src', '/repo'), -1);
});

test('启动快照与增量目录共享项目归属，支持云端 ID 和跨目录的显式分配', async () => {
  const { reorderProjects } = await import('../src/enhancements/recent-projects/snapshots.mjs');
  const emitted = [], runtime = projectOrdering(true, message => emitted.push(message));
  const data = snapshot();
  const order = {key:'project-order',value:['b','a']};
  data.globalStateEntries[0].value.b.chatGptBacking = {projectId:'cloud-b'};
  data.globalStateEntries.push(order, {key:'thread-project-assignments',value:{chat:{projectId:'a'}}});
  assert.equal(reorderProjects(data), true);
  assert.deepEqual(order.value, ['a','b']);
  runtime.observe(data);
  runtime.observe({type:'persisted-atom-sync',state:{[key]:['codex:project:b','codex:project:a']}});
  await Promise.resolve();
  assert.deepEqual(emitted.at(-1).value, ['codex:project:a','chatgpt:project:cloud-b']);
  runtime.observe({catalogEntries:[{threadId:'new',projectId:'cloud-b',sourceRecencyAt:20000}]});
  await Promise.resolve();
  assert.deepEqual(emitted.at(-1).value, ['chatgpt:project:cloud-b','codex:project:a']);
  runtime.dispose();
});
