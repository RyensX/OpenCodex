import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { gzipSync, gunzipSync } from 'node:zlib';
import { decodeMessage, encodeMessage } from '../src/browser/websocket-codec.mjs';
import { loadModule, settle } from './fixtures/module.mjs';

const large = '你好，OpenCodex 🪟'.repeat(500);

test('按 UTF-8 字节选择压缩，拒绝截断数据和超出解压上限的消息', async () => {
  const short = '中'.repeat(341);
  assert.equal(await encodeMessage(short), short);
  const packed = await encodeMessage(short + 'x');
  assert.equal(gunzipSync(packed).toString(), short + 'x');
  const data = gzipSync(large);
  assert.equal(await decodeMessage(new Blob([data]), Buffer.byteLength(large)), large);
  await assert.rejects(decodeMessage(new Blob([data]), Buffer.byteLength(large) - 1), RangeError);
  await assert.rejects(decodeMessage(new Blob([data.subarray(0, -1)])));
});

// 模拟浏览器的默认二进制事件类型 Blob，直接运行正式会话模块
async function browser(t, overrides = {}) {
  let socket;
  const received = [];
  const disconnected = [];
  class Socket {
    frames = [];
    closes = [];
    readyState = 1;
    constructor(url) {
      this.url = new URL(url);
      socket = this;
    }
    send(frame) {
      assert.equal(this.readyState, 1);
      this.frames.push(frame);
    }
    close(code) {
      this.closes.push(code);
      this.readyState = 3;
      this.onclose({ code });
    }
    deliver(data) { this.onmessage({ data }); }
    handshake(codec) {
      this.onopen();
      this.deliver(JSON.stringify({ op: 'session', generation: 'first', ack: 0, codec }));
    }
  }
  const { module, context } = await loadModule('../../src/browser/session.mjs', {
    WebSocket: Socket, location: new URL('http://localhost/'), setTimeout, clearTimeout,
    Blob, Response, CompressionStream, DecompressionStream, TextDecoder, URLSearchParams, ...overrides
  });
  const session = module.createSession('web', null, { connected() {} });
  // 正式网页的 fault 只展示提示，不会抛异常触发重连
  const faults = [];
  session.listen(async value => received.push(value), message => faults.push(message), code => disconnected.push(code));
  t.after(() => assert.deepEqual(faults, []));
  t.after(() => session.close());
  return { session, received, disconnected, context, get socket() { return socket; } };
}

async function until(predicate) {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() > deadline) assert.fail('等待网页传输超时');
    await settle();
  }
}

test('旧浏览器或网关未协商时继续使用文本，压缩失败也回退到文本', async t => {
  const legacy = await browser(t, { DecompressionStream: undefined });
  assert.equal(legacy.socket.url.searchParams.has('codec'), false);
  const plain = await browser(t, { location: new URL('http://localhost/?oc_plain=1') });
  assert.equal(plain.socket.url.searchParams.has('codec'), false);
  const page = await browser(t);
  assert.equal(page.socket.url.searchParams.get('codec'), 'gzip1');
  page.socket.handshake();
  page.session.send({ value: large });
  assert.equal(JSON.parse(page.socket.frames[0]).value, large);

  const broken = await browser(t, { CompressionStream: class { constructor() { throw Error(); } } });
  broken.socket.handshake('gzip1');
  broken.session.send({ value: large });
  await until(() => broken.socket.frames.length);
  assert.equal(JSON.parse(broken.socket.frames[0]).value, large);
});

test('旧网关没有明确确认 codec 时忽略原型上的同名属性', async t => {
  const page = await browser(t);
  vm.runInContext("Object.prototype.codec = 'gzip1'", page.context);
  page.socket.handshake();
  page.session.send({ value: large });
  await until(() => page.socket.frames.length);
  assert.equal(typeof page.socket.frames[0], 'string');
});

test('已协商连接按序收发混合帧，重连后只补发未确认消息', async t => {
  const page = await browser(t);
  const { socket, session } = page;
  session.send({ value: large });
  socket.handshake('gzip1');
  session.send({ value: 'second' });
  socket.deliver(new Blob([gzipSync(JSON.stringify({ op: 'frame', seq: 1, value: large }))]));
  socket.deliver(JSON.stringify({ op: 'ack', ack: 1 }));
  socket.deliver(JSON.stringify({ op: 'frame', seq: 2, value: 'second' }));
  const messages = () => socket.frames.filter(data => typeof data !== 'string' || JSON.parse(data).seq);
  await until(() => page.received.length === 2 && messages().length === 2);
  assert.deepEqual(page.received, [large, 'second']);
  const sent = messages().map(data => JSON.parse(typeof data === 'string' ? data : gunzipSync(data)));
  assert.deepEqual(sent.map(frame => frame.seq), [1, 2]);
  assert.equal(sent[0].value, large);
  assert.equal(typeof messages()[0], 'object');
  assert.equal(typeof messages()[1], 'string');

  session.interrupt();
  session.connect();
  assert.equal(page.socket.url.searchParams.get('resume'), '2');
  page.socket.handshake();
  assert.deepEqual(page.socket.frames.map(data => JSON.parse(data).seq), [2]);
});

test('损坏的压缩帧不推进确认位置，重连时降级并重放', async t => {
  const page = await browser(t);
  page.socket.handshake('gzip1');
  page.socket.deliver(new Blob(['invalid']));
  page.socket.deliver(JSON.stringify({ op: 'frame', seq: 1, value: 'stale' }));
  await until(() => page.disconnected.length);
  page.session.connect();
  assert.equal(page.socket.url.searchParams.has('codec'), false);
  assert.equal(page.socket.url.searchParams.get('resume'), '0');
  page.socket.handshake();
  page.socket.deliver(JSON.stringify({ op: 'frame', seq: 1, value: 'replayed' }));
  await settle();
  assert.deepEqual(page.received, ['replayed']);
});

test('gzip 解压后不是 JSON 时，从最后成功接收的位置恢复文本传输', async t => {
  const page = await browser(t);
  page.socket.handshake('gzip1');
  page.socket.deliver(JSON.stringify({ op: 'frame', seq: 1, value: 'first' }));
  page.socket.deliver(new Blob([gzipSync('invalid json')]));
  page.socket.deliver(JSON.stringify({ op: 'frame', seq: 3, value: 'later' }));
  await until(() => page.disconnected.length);
  page.session.connect();
  assert.equal(page.socket.url.searchParams.get('resume'), '1');
  assert.equal(page.socket.url.searchParams.has('codec'), false);
  assert.deepEqual(page.received, ['first']);
});

// 暂停压缩结果的返回，确保关闭动作发生在 WebSocket.send 之前
async function duringCompression(t) {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  class DelayedResponse extends Response {
    async arrayBuffer() {
      const data = await super.arrayBuffer();
      started.resolve();
      await release.promise;
      return data;
    }
  }
  const page = await browser(t, { Response: DelayedResponse });
  page.socket.handshake('gzip1');
  return { page, started: started.promise, release: release.resolve };
}

test('小消息立即提交，主动关闭不重复发送已提交但未确认的消息', async t => {
  const { session, socket } = await browser(t);
  socket.handshake('gzip1');
  session.send({ value: 'small' });
  assert.equal(socket.frames.length, 1);
  session.close();
  session.close();
  await settle();
  assert.deepEqual(socket.frames.map(text => JSON.parse(text).seq), [1]);
  assert.deepEqual(socket.closes, [1000]);
});

test('压缩未完成时主动关闭，按序同步发送尚未提交的原文且不重复发送', async t => {
  const { page, started, release } = await duringCompression(t);
  const { session, socket } = page;
  session.send({ value: 'first' });
  session.send({ value: large });
  await started;
  const last = { value: 'last' };
  session.send(last);
  last.value = 'changed';
  assert.equal(socket.frames.length, 1);
  session.close();
  assert.equal(socket.frames.length, 3);
  assert.deepEqual(socket.closes, [1000]);
  release();
  await settle();
  assert.deepEqual(socket.frames.map(text => {
    const { seq, value } = JSON.parse(text);
    return [seq, value];
  }), [[1, 'first'], [2, large], [3, 'last']]);
  assert.deepEqual(page.disconnected, []);
});

test('主动关闭不重发已经交给 WebSocket 的压缩消息', async t => {
  const { session, socket } = await browser(t);
  socket.handshake('gzip1');
  session.send({ value: large });
  await until(() => socket.frames.length);
  session.close();
  assert.equal(socket.frames.length, 1);
  assert.equal(JSON.parse(gunzipSync(socket.frames[0])).value, large);
});

test('压缩期间离线只在恢复握手后补发，不向原连接强制提交', async t => {
  const { page, started, release } = await duringCompression(t);
  const old = page.socket;
  page.session.send({ value: large });
  await started;
  page.session.send({ value: 'last' });
  page.session.interrupt();
  assert.deepEqual(old.closes, [4000]);
  page.session.connect();
  assert.deepEqual(page.socket.frames, []);
  page.socket.handshake();
  release();
  await settle();
  assert.deepEqual(old.frames, []);
  assert.deepEqual(page.socket.frames.map(text => JSON.parse(text).seq), [1, 2]);
});

test('握手前或连接已开始关闭时不强制发送', async t => {
  const waiting = await browser(t);
  waiting.session.send({ value: 'waiting' });
  waiting.session.close();
  assert.deepEqual(waiting.socket.frames, []);
  const { page, started, release } = await duringCompression(t);
  page.session.send({ value: large });
  await started;
  page.socket.readyState = 2;
  page.session.close();
  release();
  await settle();
  assert.deepEqual(page.socket.frames, []);
});

test('压缩期间断线，旧任务不能越过新握手或重复发送', async t => {
  const { page, started, release } = await duringCompression(t);
  const old = page.socket;
  page.session.send({ value: large });
  await started;
  old.close(1007);
  page.session.connect();
  assert.equal(page.socket.url.searchParams.has('codec'), false);
  page.socket.handshake();
  release();
  await settle();
  assert.deepEqual(old.frames, []);
  assert.deepEqual(page.socket.frames.map(data => JSON.parse(data).seq), [1]);
});

test('重连后旧连接的解压错误不会使新连接降级', async t => {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  class DelayedBlob extends Blob {
    stream() {
      started.resolve();
      return new ReadableStream({
        async start(controller) {
          await release.promise;
          controller.error(new Error('stale'));
        }
      });
    }
  }
  const page = await browser(t);
  page.socket.handshake('gzip1');
  page.socket.deliver(new DelayedBlob(['stale']));
  await started.promise;
  page.session.interrupt();
  page.session.connect();
  page.socket.handshake('gzip1');
  release.resolve();
  page.socket.deliver(new Blob([gzipSync(JSON.stringify({ op: 'frame', seq: 1, value: large }))]));
  await until(() => page.received.length);
  assert.deepEqual(page.received, [large]);
  assert.deepEqual(page.disconnected, [4000]);
  page.session.interrupt();
  page.session.connect();
  assert.equal(page.socket.url.searchParams.get('codec'), 'gzip1');
  assert.equal(page.socket.url.searchParams.get('resume'), '1');
});
