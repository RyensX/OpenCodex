import { t } from './i18n.mjs';
import { decodeMessage, encodeMessage, supportsGzip } from './websocket-codec.mjs';

// 只标记会话换代取消的请求，普通断线和宿主返回的错误仍按原流程处理。
export class SessionReplacedError extends Error {}

// 网页会话独立于 WebSocket。恢复握手按原序号补传，已确认的请求不会重复发送。
export function createSession(id, next, recovery) {
  const pending = new Map(), outbound = new Map();
  let socket, receive, fault, disconnected, generation, ackTimer, connectTimer;
  let received = 0, sent = 0, acknowledged = 0, online = false, closed = false, reset = false;
  const rejectPending = (ErrorType = Error) => {
    for (const request of pending.values()) request.reject(new ErrorType(t('browser.connection.sessionDisconnected')));
    pending.clear();
    outbound.clear();
  };
  const acknowledge = through => {
    if (through <= acknowledged) return;
    acknowledged = through;
    for (const seq of outbound.keys()) {
      if (seq > through) break;
      outbound.delete(seq);
    }
  };
  let write, flush;
  let offerGzip = recovery && supportsGzip() && new URLSearchParams(location.search).get('oc_plain') !== '1';
  function send(frame) {
    if (closed || (!recovery && (!socket || socket.readyState >= 2))) throw Error(t('browser.connection.disconnected'));
    if (!recovery && online) {
      socket.send(JSON.stringify(frame));
      return;
    }
    const seq = ++sent;
    outbound.set(seq, frame);
    if (online) write(seq, frame);
  }
  function replaceSession() {
    reset = generation != null || reset;
    generation = undefined;
    received = sent = acknowledged = 0;
    rejectPending(SessionReplacedError);
  }
  function loseSocket(current, code) {
    if (socket !== current) return;
    socket = undefined;
    write = flush = undefined;
    online = false;
    if (connectTimer !== undefined) clearTimeout(connectTimer);
    if (ackTimer !== undefined) clearTimeout(ackTimer);
    connectTimer = ackTimer = undefined;
    if (code === 4003 && recovery) {
      if (generation) replaceSession();
      id = crypto.randomUUID();
    }
    if (closed || !recovery) rejectPending();
    if (!closed || !recovery) disconnected(code);
  }
  function connect() {
    if (closed || (socket && socket.readyState < 2)) return;
    let query = 'client=' + encodeURIComponent(id);
    if (recovery) {
      query += '&resume=' + received;
      if (offerGzip) query += '&codec=gzip1';
      if (generation) query += '&generation=' + encodeURIComponent(generation);
    }
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const current = socket = new WebSocket(`${protocol}//${location.host}/oc/events?${query}`);
    // 队列只属于本次连接。即使压缩尚未完成，重连也能从原始队列按序补发
    let gzip = false, replayThrough = 0;
    let receiving = Promise.resolve();
    // outbound 等待网关确认，unsent 只保留本连接还未交给 WebSocket 的序列化快照
    const unsent = new Map();
    async function drain() {
      for (const [seq, text] of unsent) {
        const encoded = encodeMessage(text);
        const data = typeof encoded === 'string' ? encoded : await encoded;
        if (socket !== current || closed || current.readyState !== 1) return;
        current.send(data);
        unsent.delete(seq);
      }
    }
    write = (seq, frame) => {
      const text = JSON.stringify({ ...frame, seq, ack: received });
      if (!gzip) return current.send(text);
      const idle = unsent.size === 0;
      unsent.set(seq, text);
      // 同一时间只允许一个发送循环，后来的小消息不能越过正在压缩的大消息
      if (idle) void drain().catch(() => current.close(4000));
    };
    flush = () => {
      // beforeunload 不能等待压缩完成，主动关闭时按序交付剩余原文
      for (const text of unsent.values()) {
        if (current.readyState !== 1) break;
        current.send(text);
      }
      unsent.clear();
    };
    current.onopen = () => {
      if (socket !== current || closed) return;
      if (recovery) {
        // TCP 握手后还要等待网关确认网页会话。
        connectTimer = setTimeout(() => current.close(), 10000);
        return;
      }
      online = true;
      for (const frame of outbound.values()) current.send(JSON.stringify(frame));
      outbound.clear();
    };
    const handlePacket = packet => {
      try {
        // 兼容网关旧版发送的裸事件；可恢复会话仍须等确认后才发送队列。
        if (!recovery || (generation == null && !['session', 'frame', 'ack'].includes(packet.op))) {
          void receive(packet).catch(error => fault(error.message));
          return;
        }
        if (packet.op === 'session') {
          clearTimeout(connectTimer);
          if (reset || (generation && generation !== packet.generation)) replaceSession();
          gzip = offerGzip && Object.hasOwn(packet, 'codec') && packet.codec === 'gzip1';
          generation = packet.generation;
          acknowledge(packet.ack);
          online = true;
          for (const [seq, frame] of outbound) write(seq, frame);
          // 只统计本次握手时积压的下行帧，旧网关仍按原流程恢复。
          replayThrough = Object.hasOwn(packet, 'replayThrough') ? packet.replayThrough : 0;
          recovery.connected(reset, Math.max(0, replayThrough - received));
          reset = false;
        } else if (packet.op === 'ack') {
          acknowledge(packet.ack);
        } else if (packet.op === 'frame' && packet.seq === received + 1 && online) {
          received = packet.seq;
          void receive(packet.value).catch(error => fault(error.message));
          if (received <= replayThrough) recovery.replayed();
          // 合并连续下行帧的确认，空闲网页也会及时释放网关历史。
          ackTimer ??= setTimeout(() => {
            ackTimer = undefined;
            if (online) current.send(JSON.stringify({ op: 'ack', ack: received }));
          }, 25);
        }
      } catch (error) {
        fault(error.message);
      }
    };
    current.onmessage = event => {
      if (socket !== current || closed) return;
      if (!gzip) {
        try {
          handlePacket(JSON.parse(event.data));
        } catch (error) {
          fault(error.message);
        }
        return;
      }
      // 后到的文本帧也必须排队，防止异步解压期间跳过消息序号
      receiving = receiving.then(async () => {
        if (socket !== current || closed) return;
        const text = typeof event.data === 'string' ? event.data : await decodeMessage(event.data);
        // 解压成功但 JSON 无效时也不能跳过这一帧，否则后续序号都无法被接收
        if (socket !== current || closed) return;
        const packet = JSON.parse(text);
        if (!packet || typeof packet !== 'object' || Array.isArray(packet)) {
          throw new TypeError('Invalid WebSocket message');
        }
        handlePacket(packet);
      }).catch(() => {
        if (socket !== current) return;
        // 失败帧尚未确认，下次以文本协议重放
        offerGzip = false;
        loseSocket(current, 4000);
        current.close(4000);
      });
    };
    current.onclose = event => {
      if (socket === current && gzip && event.code === 1007) offerGzip = false;
      loseSocket(current, event.code);
    };
  }
  return {
    send,
    connect,
    interrupt() {
      if (!socket || closed) return;
      const current = socket;
      loseSocket(current, 4000);
      current.close(4000);
    },
    get id() { return id; },
    get generation() { return generation; },
    get readyState() { return online ? 1 : socket?.readyState === 0 ? 0 : 3; },
    request(frame) {
      if (closed || (!recovery && (!socket || socket.readyState >= 2))) return Promise.reject(Error(t('browser.connection.sessionDisconnected')));
      return new Promise((resolve, reject) => {
        const sequence = next();
        pending.set(sequence, { resolve, reject });
        send({ ...frame, id: sequence });
      });
    },
    reply(frame, unpack) {
      const request = pending.get(frame.id);
      if (!request) return;
      pending.delete(frame.id);
      frame.error ? request.reject(Error(frame.error)) : request.resolve(unpack(frame.value));
    },
    listen(onReceive, onFault, onDisconnected) {
      receive = onReceive;
      fault = onFault;
      disconnected = onDisconnected;
      connect();
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        if (online) flush();
      } finally {
        rejectPending();
        socket?.close(1000);
      }
    }
  };
}
