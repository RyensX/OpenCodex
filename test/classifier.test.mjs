import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelClassifier } from '../src/enhancements/smart-routing/classifier.mjs';
import { defaultConfig } from './fixtures/settings.mjs';

const input=text=>({hostId:'local',request:{method:'turn/start',params:{threadId:'user-thread',input:[{type:'text',text}]}}});
const catalog=[{model:'standard',isDefault:true}];
function fixture(options={}){
  const sent=[];let count=0,classifier;
  classifier=new ModelClassifier(async message=>{
    sent.push(message.request);const {id,method,params}=message.request;
    if(options.silent)return;
    queueMicrotask(()=>{
      let result={};if(method==='thread/start')result={thread:{id:'classifier-'+(++count),ephemeral:true}};
      if(method==='turn/start')result={turn:{id:'turn-'+count}};
      classifier.accept({type:'mcp-response',message:{id,result}});
      if(method==='turn/start'){
        classifier.accept({type:'mcp-notification',message:{method:'item/completed',params:{threadId:params.threadId,item:{type:'agentMessage',text:options.invalid?'invalid':'{"tier":"deep"}'}}}});
        classifier.accept({type:'mcp-notification',message:{method:'turn/completed',params:{threadId:params.threadId,turn:{id:'turn-'+count,status:'completed'}}}});
      }
    });
  },options.timeout || 1000);
  return {classifier,sent};
}
test('模型分类使用临时只读会话，历史有界且不泄露内部响应',async()=>{
  const {classifier,sent}=fixture(),settings=defaultConfig();settings.routing.deep.model='large';settings.classification.historyCount=1;
  try{
    const route=await classifier.classify(input('第一轮'),settings,catalog);assert.equal(route.model,'large');assert.equal(route.source,'model');
    await classifier.classify(input('第二轮'),settings,catalog);
    const start=sent.find(item=>item.method==='thread/start');assert.equal(start.params.ephemeral,true);assert.equal(start.params.sandbox,'read-only');assert.equal(start.params.approvalPolicy,'never');assert.deepEqual(start.params.dynamicTools,[]);
    const prompt=JSON.parse(sent.filter(item=>item.method==='turn/start')[1].params.input[0].text);assert.deepEqual(prompt.history,['第一轮']);
    assert.ok(sent.some(item=>item.method==='thread/unsubscribe'));assert.equal(classifier.jobs.size,0);
    assert.equal(classifier.accept({type:'mcp-response',message:{id:'oc-classifier-other-window-1',result:{}}}),false);
    assert.equal(classifier.accept({method:'item/completed',params:{threadId:'user-thread'}}),false);
  }finally{classifier.dispose();}
});
test('模型输出无效或超时走已配置回退，断开拒绝在途分类',async()=>{
  const settings=defaultConfig();settings.classification.fallbackModel='fallback';settings.classification.fallbackEffort='low';
  for(const options of [{invalid:true},{silent:true,timeout:10}]){
    const {classifier}=fixture(options);try{const route=await classifier.classify(input('任务'),settings,catalog);assert.equal(route.model,'fallback');assert.equal(route.effort,'low');assert.equal(route.source,'fallback');}finally{classifier.dispose();}
  }
  const {classifier}=fixture({silent:true});const pending=classifier.classify(input('任务'),settings,catalog);classifier.dispose();await assert.rejects(pending,/关闭/);
});
