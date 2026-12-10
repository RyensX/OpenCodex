import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, settle } from './fixtures/module.mjs';

test('网页传输保留排队顺序、请求关联以及断开时的拒绝顺序', async () => {
  let socket;
  const sent = [],
    lifecycle = [];
  class Socket {
    readyState = 0;
    constructor() {
      socket = this;
    }
    send(text) {
      sent.push(JSON.parse(text));
    }
    close() {
      this.readyState = 3;
      this.onclose({ code: 1012 });
    }
  }
  const { module } = await loadModule('../../src/browser/session.mjs', {
    WebSocket: Socket,
    location: { protocol: 'http:', host: 'localhost' }
  });
  let sequence = 0;
  const session = module.createSession('web', () => ++sequence);
  session.listen(
    async (frame) => session.reply(frame, (value) => value),
    assert.fail,
    (code) => lifecycle.push(['closed', code])
  );
  session.send({ op: 'route' });
  const first = session.request({ op: 'ipc', channel: 'first' });
  const second = session.request({ op: 'ipc', channel: 'second' });
  assert.equal(sent.length, 0);
  socket.readyState = 1;
  socket.onopen();
  assert.deepEqual(
    sent.map((frame) => frame.channel || frame.op),
    ['route', 'first', 'second']
  );
  socket.onmessage({ data: JSON.stringify({ op: 'reply', id: 2, value: 'second-result' }) });
  assert.equal(await second, 'second-result');
  socket.onmessage({ data: JSON.stringify({ op: 'reply', id: 1, value: 'first-result' }) });
  assert.equal(await first, 'first-result');
  const waiting = session.request({ op: 'ipc' });
  const rejected = assert.rejects(waiting, /连接会话已断开/);
  session.close();
  await rejected;
  assert.deepEqual(lifecycle, [['closed', 1012]]);
  await assert.rejects(session.request({ op: 'ipc' }), /连接会话已断开/);
  assert.throws(() => session.send({ op: 'route' }), /连接已断开/);
});

test('端口分类等待期间后续帧保持顺序，关闭会释放全部注册端口', async () => {
  const allPorts = [],
    sent = [],
    observed = [],
    jobs = [];
  class Port {
    constructor() {
      allPorts.push(this);
    }
    start() {}
    close() {
      this.closed = true;
    }
    postMessage(value, transfers) {
      this.received = { value, transfers };
    }
  }
  class Channel {
    constructor() {
      this.port1 = new Port();
      this.port2 = new Port();
    }
  }
  const { module } = await loadModule('../../src/browser/ports.mjs', {
    MessagePort: Port,
    MessageChannel: Channel
  });
  let sequence = 0;
  const ports = module.createPorts({
    next: () => ++sequence,
    effects: {
      rpcOutgoing: (value) => new Promise((resolve) => jobs.push(() => resolve(value))),
      observe: (value) => observed.push(value)
    },
    send: (frame) => sent.push(frame),
    fault: assert.fail
  });
  const port = new Port();
  ports.codec.pack(port);
  port.onmessage({ data: 'first', ports: [] });
  port.onmessage({ data: 'second', ports: [] });
  await settle();
  assert.equal(jobs.length, 1);
  assert.equal(sent.length, 0);
  jobs.shift()();
  await settle();
  assert.equal(jobs.length, 1);
  assert.deepEqual(
    sent.map((frame) => ports.codec.unpack(frame.body)),
    ['first']
  );
  jobs.shift()();
  await settle();
  assert.deepEqual(
    sent.map((frame) => ports.codec.unpack(frame.body)),
    ['first', 'second']
  );
  assert.deepEqual(observed, ['first', 'second']);
  const remote = ports.lookup('native:1');
  assert.equal(ports.lookup('native:1'), remote);
  ports.receive({ key: 'web:1', body: ports.codec.pack('reply'), transfers: ['native:1'] });
  assert.equal(port.received.value, 'reply');
  assert.equal(port.received.transfers[0], remote);
  ports.dispose();
  assert.equal(port.closed, true);
  assert.equal(allPorts[1].closed, true);
});
