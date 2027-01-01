import { createGraphCodec } from '../bridge/graph.mjs';

// 每个网页独立管理端口身份，每个端口继续串行执行增强与发送。
export function createPorts({ next, effects, send, fault, observeSync }) {
  const ports = new Map(), endpoints = new Map();
  let identities = new WeakMap(), appHost;
  const codec = createGraphCodec(register, lookup);
  function register(port, supplied) {
    if (identities.has(port)) return identities.get(port);
    const key = supplied || 'web:' + next();
    identities.set(port, key);
    ports.set(key, port);
    // 同一 RPC 端口保持发送顺序，分类期间不让依赖该调用的后续帧抢先发送。
    let queue = Promise.resolve();
    port.onmessage = (event) => {
      queue = queue
        .then(async () => {
          // 回调编号只在当前端口内唯一。端口重建后即使 key 相同也属于新的 RPC 会话。
          const value = await effects.rpcOutgoing(event.data, port);
          // 宿主换代后，旧端口异步完成的分类结果不能发到新会话里。
          if (ports.get(key) !== port) return;
          if (port === appHost) observeSync(value, true);
          effects.observe(value);
          send({
            op: 'port',
            key,
            body: codec.pack(value),
            transfers: event.ports.map((value) => register(value))
          });
        })
        .catch((error) => fault(error.message));
    };
    port.start();
    return key;
  }
  function lookup(key) {
    if (!endpoints.has(key)) {
      const pair = new MessageChannel();
      register(pair.port1, key);
      endpoints.set(key, pair.port2);
    }
    return endpoints.get(key);
  }
  return {
    codec,
    lookup,
    appHost(port) { appHost = port; },
    receive(frame) {
      const port = ports.get(frame.key);
      if (port) {
        const value = codec.unpack(frame.body);
        if (port === appHost) observeSync(value, false);
        effects.observe(value, port);
        port.postMessage(value, (frame.transfers || []).map(lookup));
      }
    },
    dispose() {
      for (const port of ports.values()) port.close();
      ports.clear();
      endpoints.clear();
      identities = new WeakMap();
      appHost = undefined;
    },
    reset() {
      // 仅结束旧的下游 RPC，页面侧端口由服务代理持有。
      appHost?.postMessage(null);
      this.dispose();
    }
  };
}
