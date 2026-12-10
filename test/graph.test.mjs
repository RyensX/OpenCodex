import test from 'node:test';
import assert from 'node:assert/strict';
import { createGraphCodec } from '../src/bridge/graph.mjs';
const codec=createGraphCodec(()=>{throw Error('port not expected');},()=>{throw Error('port not expected');});
const round=value=>codec.unpack(JSON.parse(JSON.stringify(codec.pack(value))));
test('Node Buffer 按 Electron 克隆语义传为 Uint8Array',()=>{
  const source=Buffer.from([4,8,16]).subarray(1),output=round(source);
  assert.equal(output.constructor,Uint8Array);assert.deepEqual([...output],[8,16]);
});
test('对象图保留循环、共享对象与特殊标量',()=>{
  const child={name:'shared'},value={a:child,b:child,empty:undefined,big:12n,nan:NaN,infinite:Infinity,negativeZero:-0};value.self=value;
  const output=round(value);assert.equal(output.a,output.b);assert.equal(output.self,output);assert.equal(output.big,12n);assert.ok(Number.isNaN(output.nan));assert.ok(Object.is(output.negativeZero,-0));assert.equal(output.infinite,Infinity);
});
test('二进制视图共享同一底层缓冲区',()=>{
  const buffer=new ArrayBuffer(16);const bytes=new Uint8Array(buffer);bytes[3]=99;
  const output=round({buffer,bytes,view:new DataView(buffer,2,8)});assert.equal(output.bytes.buffer,output.buffer);assert.equal(output.view.buffer,output.buffer);assert.equal(output.view.getUint8(1),99);
});
test('Map Set Error Date 及特殊属性安全往返',()=>{
  const error=new Error('test');error.cause=error;const value={map:new Map(),set:new Set(),error,date:new Date(42),re:/hello/gi};value.map.set(value,value);value.set.add(value);
  Object.defineProperty(value,'__proto__',{value:{polluted:true},enumerable:true});const output=round(value);
  assert.equal(output.map.get(output),output);assert.ok(output.set.has(output));assert.equal(output.error.cause,output.error);assert.equal(output.date.getTime(),42);assert.equal(output.re.flags,'gi');assert.equal({}.polluted,undefined);assert.equal(Object.getPrototypeOf(output),Object.prototype);
});
test('拒绝非法对象表和不可传输的函数',()=>{
  assert.throws(()=>codec.pack(()=>{}),/函数/);assert.throws(()=>codec.unpack({table:[],value:{node:4}}),/引用/);
  assert.throws(()=>codec.unpack({table:[['view','Function',{},0,1]],value:{node:0}}),/视图/);
});
