import test from 'node:test';
import assert from 'node:assert/strict';
// 功能拆分后仍使用原有用例验证调度、统计和排序行为。
import { AutoRouter, AUTO_MODEL, taskTier, chooseRoute } from '../src/enhancements/smart-routing/logic.mjs';
import { collectUsage } from '../src/enhancements/token-usage/logic.mjs';
import { reorderProjects } from '../src/enhancements/recent-projects/snapshots.mjs';
const settings={enhancements:{smartRouting:true},routing:{economy:{model:'small',effort:'low'},balanced:{model:'standard',effort:'medium'},deep:{model:'large',effort:'high'}}};
const request=(id,method,params)=>({type:'mcp-request',hostId:'local',request:{id,method,params}});
const response=(id,result)=>({type:'mcp-response',hostId:'local',message:{id,result}});
test('任务分档及模型推理能力匹配',()=>{
  assert.equal(taskTier('修复一处拼写'),'economy');assert.equal(taskTier('设计跨模块并发架构'),'deep');assert.equal(taskTier('实现普通功能'),'balanced');
  const route=chooseRoute('架构',settings.routing,[{model:'large',supportedReasoningEfforts:[{reasoningEffort:'medium'}],defaultReasoningEffort:'medium'}]);assert.equal(route.model,'large');assert.equal(route.effort,'medium');
});
test('Auto 展示与真实请求分离，不向本机保存虚拟模型',()=>{
  const router=new AutoRouter(settings);
  router.before(request(1,'model/list',{}));const models=router.after(response(1,{data:[{model:'standard',id:'standard'}]}));assert.equal(models.message.result.data[0].model,AUTO_MODEL);
  const selection=router.before(request(2,'config/batchWrite',{edits:[{keyPath:'model',value:AUTO_MODEL}]}));assert.ok(selection.response);assert.equal(selection.message,undefined);
  const started=router.before(request(3,'thread/start',{model:AUTO_MODEL}));assert.equal(started.message.request.params.model,'standard');
  assert.equal(router.after(response(3,{thread:{id:'t'},model:'standard'})).message.result.model,AUTO_MODEL);
  const turn=router.before(request(4,'turn/start',{threadId:'t',model:AUTO_MODEL,input:[{type:'text',text:'重构这个并发架构'}]}));assert.equal(turn.message.request.params.model,'large');assert.equal(turn.message.request.params.effort,'high');
});
test('禁用智能调度撤销虚拟展示，普通消息保持原样',()=>{
  const router=new AutoRouter(settings);router.update({...settings,enhancements:{smartRouting:false}});const msg={type:'other',data:7};assert.equal(router.before(msg).message,msg);
  router.before(request('x','model/list',{}));assert.deepEqual(router.after(response('x',{data:[{model:'small'}]})).message.result.data,[{model:'small'}]);
});
test('热关闭后的旧 Auto 选择不会写入本机，手动选择撤销默认 Auto',()=>{
  const router=new AutoRouter(settings);
  router.before(request(1,'config/value/write',{keyPath:'model',value:AUTO_MODEL}));assert.equal(router.defaultAuto,true);
  router.before(request(2,'config/value/write',{keyPath:'model',value:'small'}));assert.equal(router.defaultAuto,false);
  router.update({...settings,enhancements:{smartRouting:false}});
  assert.ok(router.before(request(3,'config/value/write',{keyPath:'model',value:AUTO_MODEL})).response);
  const batch=router.before(request(4,'config/batchWrite',{edits:[{keyPath:'model',value:AUTO_MODEL},{keyPath:'theme',value:'light'}]}));
  assert.deepEqual(batch.message.request.params.edits,[{keyPath:'theme',value:'light'}]);assert.equal(router.defaultAuto,false);
});
test('Token 消耗仅采用本机明确提供的统计',()=>{
  const result=collectUsage({nested:[{method:'thread/tokenUsage/updated',params:{threadId:'t',turnId:'u',tokenUsage:{last:{inputTokens:100,outputTokens:40,cachedInputTokens:60}}}}]});
  assert.deepEqual(result,[{threadId:'t',turnId:'u',input:100,output:40,cached:60,hitRate:.6}]);assert.deepEqual(collectUsage({text:'100 tokens'}),[]);
});
test('最近活动排序包含会话活动并保持手动模式',()=>{
  const value={globalStateEntries:[{key:'project-order',value:['a','b']},{key:'local-projects',value:{a:{rootPaths:['/a'],updatedAt:10},b:{rootPaths:['/b'],updatedAt:20}}},{key:'flat-project-sidebar-preferences-v1',value:{projectSortMode:'updated_at'}}],catalogSnapshot:{entries:[{cwd:'/b',recencyAt:900}]}};
  assert.equal(reorderProjects(value),true);assert.deepEqual(value.globalStateEntries[0].value,['b','a']);
  value.globalStateEntries[2].value.projectSortMode='manual';value.globalStateEntries[0].value=['a','b'];assert.equal(reorderProjects(value),false);assert.deepEqual(value.globalStateEntries[0].value,['a','b']);
});

test('同号请求按主机隔离，响应不会跨主机应用 Auto',()=>{
  const router=new AutoRouter(settings);
  router.before(request(7,'model/list',{}));
  router.before({...request(7,'thread/start',{model:'standard'}),hostId:'remote'});
  const remote=router.after({type:'mcp-response',hostId:'remote',message:{id:7,result:{model:'standard'}}});
  assert.equal(remote.message.result.model,'standard');
  const local=router.after(response(7,{data:[{model:'standard'}]}));
  assert.equal(local.message.result.data[0].model,AUTO_MODEL);
});

test('新版手动排序优先于旧版最近更新设置',()=>{
  const snapshot={globalStateEntries:[{key:'codex-sidebar-sort-mode-v1',value:'manual'},{key:'flat-project-sidebar-preferences-v1',value:{projectSortMode:'updated_at'}},{key:'local-projects',value:{a:{updatedAt:1},b:{updatedAt:9}}},{key:'project-order',value:['a','b']}]};
  assert.equal(reorderProjects(snapshot),false);
  assert.deepEqual(snapshot.globalStateEntries[3].value,['a','b']);
  snapshot.globalStateEntries[0].value='updated_at';
  assert.equal(reorderProjects(snapshot),true);
  assert.deepEqual(snapshot.globalStateEntries[3].value,['b','a']);
});

test('本机当前启动快照和 RPC 数组编码均采用真实聊天活动时间',()=>{
  const plain={globalStateEntries:[{key:'codex-sidebar-sort-mode-v1',value:'updated_at'},{key:'local-projects',value:{a:{rootPaths:['/a'],updatedAt:1},b:{rootPaths:['/b'],updatedAt:2}}},{key:'project-order',value:['b','a']}],catalogEntries:[{cwd:'/a/sub',sourceRecencyAt:100}]};
  assert.equal(reorderProjects(plain),true);assert.deepEqual(plain.globalStateEntries[2].value,['a','b']);
  const encoded={globalStateEntries:[[{key:'codex-sidebar-sort-mode-v1',value:'updated_at'},{key:'local-projects',value:{a:{rootPaths:[['/a']],updatedAt:1},b:{rootPaths:[['/b']],updatedAt:2}}},{key:'project-order',value:[['b','a']]}]],catalogEntries:[[{cwd:'/a/sub',sourceRecencyAt:100}]]};
  assert.equal(reorderProjects(encoded),true);assert.deepEqual(encoded.globalStateEntries[0][2].value,[['a','b']]);
});
