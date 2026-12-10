import test from 'node:test';
import assert from 'node:assert/strict';
import {submission,applySubmission,wrapManager} from '../src/enhancements/smart-routing/submissions.mjs';

test('新版新建与续聊统一关联客户端消息 ID，保留 RPC 回调引用',()=>{
  const callback=()=>{},input={input:[[{type:'text',text:'测试'}]],clientUserMessageId:'first',collaborationMode:{mode:'default',settings:{model:'before',reasoning_effort:'max'}}};
  const args=[input,{afterConversationCreated:callback}],info=submission('startConversation',args,true);
  assert.equal(info.text,'测试');assert.equal(info.clientId,'first');
  const next=applySubmission(args,info,{model:'actual',effort:'low'});
  assert.equal(next[0].collaborationMode.settings.model,'actual');assert.equal(next[0].collaborationMode.settings.reasoning_effort,'low');assert.equal(next[1],args[1]);assert.equal(input.collaborationMode.settings.model,'before');
  const follow=[{conversationId:'chat',message:{id:'second',text:'续聊',context:{firstTurnReasoningEffort:'max',collaborationMode:{settings:{model:'before'}}}}}];
  const following=submission('sendMessage',follow);assert.equal(following.clientId,'second');assert.equal(following.threadId,'chat');
  assert.equal(applySubmission(follow,following,{model:'actual',effort:'low'})[0].message.context.firstTurnReasoningEffort,'low');
  assert.equal(submission('subscribe',args),null);
});

test('RPC 可调用引用原样保留，分类前取消不会派发任务',async()=>{
  let calls=0,release;const remote=()=>Promise.resolve('ok');remote.dup=()=>remote;
  remote.bind=()=>{throw Error('不能调用远端 bind');};
  const manager={sendRequest:remote,startConversation(){calls++;return Promise.resolve('started');}};
  const proxy=wrapManager(manager,'local',()=>new Promise(r=>{release=r}),()=>true);
  assert.equal(proxy.sendRequest,remote);assert.equal(await proxy.sendRequest(),'ok');
  const pending=proxy.startConversation({input:[{type:'text',text:'test'}]});
  await Promise.resolve();pending[Symbol.dispose]();release([]);
  await assert.rejects(pending,/断开/);assert.equal(calls,0);
});

test('RPC 调用只准备一次，并转交释放与失联通知',async()=>{
  let preparations=0,disposals=0,listener;
  const operation=Promise.resolve('accepted');operation[Symbol.dispose]=()=>{disposals++;};operation.onRpcBroken=fn=>{listener=fn;};
  const proxy=wrapManager({startTurn:()=>operation},'local',async(_method,args)=>{preparations++;return args},()=>true);
  const call=proxy.startTurn('chat',{}),broken=()=>{};call.onRpcBroken(broken);
  assert.equal(await call,'accepted');call[Symbol.dispose]();assert.equal(preparations,1);assert.equal(disposals,1);assert.equal(listener,broken);
});

test('卸载后已缓存的 RPC 引用继续执行原始调用',async()=>{
  let active=true,prepared=0,calls=0;
  const proxy=wrapManager({startTurn:async()=>{calls++;return 'native'}},'local',async(_method,args)=>{prepared++;return args},()=>active);
  const cached=proxy.startTurn;active=false;
  assert.equal(await cached('chat',{}),'native');assert.equal(calls,1);assert.equal(prepared,0);
});
