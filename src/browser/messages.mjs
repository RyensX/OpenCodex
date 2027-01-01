import { appHostChannel } from './app-host/connection.mjs';

// 消息适配保留窗口拦截、增强转换和同步 IPC 的执行次序。
export function createMessages({
  appHost,
  effects,
  session,
  windows,
  transport,
  ports,
  emit,
  dispatch
}) {
  const { codec } = ports;
  const send = transport.send;
  function request(method, channel, args, sync, bypass = false) {
    if (channel === 'codex_desktop:start-file-drag') return windows.startDrag(args[0]);
    if (channel === 'codex_desktop:message-from-view' && !sync && !bypass) {
      const message = args[0];
      if (message?.type === 'ready') session.ready();
      if (['electron-window-focus-request', 'open-current-main-window'].includes(message?.type))
        return Promise.resolve();
      if (message?.type === 'open-in-main-window') {
        emit({ type: 'navigate-to-route', path: message.path || '/' });
        return Promise.resolve();
      }
      if (message?.type === 'open-in-new-window')
        return windows.perform('new-window', { path: message.path || '/' });
      if (['open-in-browser', 'open-browser-in-main-window'].includes(message?.type))
        return windows.perform('external', { url: message.url });
      // 旧版页面通过 IPC 区分表单选目录和直接添加项目。
      if (message?.type === 'electron-pick-workspace-root-option')
        return windows.perform('project-directories', {
          allowMultiple: message.allowMultiple ?? message.params?.allowMultiple
        }).then(roots => {
          for (const root of roots) emit({ type: 'workspace-root-option-picked', root });
        });
      if (message?.type === 'electron-add-new-workspace-root-option' && !message.root)
        return windows.perform('project-directories').then(([root]) => {
          if (!root) return emit({ type: 'workspace-root-option-add-canceled' });
          return request(method, channel, [{ ...message, root }, ...args.slice(1)], false);
        });
      return effects.outgoing(message).then((transformed) => {
        if (transformed.response) {
          queueMicrotask(() => emit(transformed.response));
          return;
        }
        return request(method, channel, [transformed.message, ...args.slice(1)], false, true);
      });
    }
    if (method === 'postMessage' && channel === appHostChannel)
      return appHost.connect(args);
    const frame = { op: 'ipc', method, channel, body: codec.pack(args) };
    if (sync) {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/oc/ipc?client=' + transport.id, false);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.send(JSON.stringify(frame));
      const reply = JSON.parse(xhr.responseText);
      if (reply.error) throw Error(reply.error);
      const value = codec.unpack(reply.value);
      effects.observe(value);
      return value;
    }
    return transport.request(frame);
  }
  async function receive(frame) {
    if (frame.op === 'route') {
      effects.acceptRoute(frame.value);
      return;
    }
    if (frame.op === 'routes') {
      for (const record of frame.value) effects.acceptRoute(record);
      return;
    }
    if (frame.op === 'settings') {
      effects.update(frame.value);
      return;
    }
    if (frame.op === 'reply') {
      transport.reply(frame, codec.unpack);
      return;
    }
    if (frame.op === 'port') {
      ports.receive(frame);
      return;
    }
    if (frame.op === 'event') {
      const args = codec.unpack(frame.body);
      if (frame.channel === 'codex_desktop:message-for-view') {
        args[0] = effects.incoming(args[0]);
        if (args[0] === null) return;
      } else effects.observe(args);
      const event = { ports: (frame.transfers || []).map(ports.lookup) };
      dispatch(frame.channel, event, args);
      return;
    }
    if (frame.op === 'ui') {
      if (frame.kind === 'fault') {
        session.fault(frame.data.message);
        return;
      }
      const pageSession = transport.generation;
      try {
        let value;
        if (frame.kind === 'route') {
          session.route(frame.data.path);
          value = true;
        } else if (frame.kind === 'navigate') {
          emit({ ...frame.data, type: 'navigate-to-route' });
          value = true;
        } else value = await windows.perform(frame.kind, frame.data);
        if (transport.generation === pageSession) send({ op: 'ui-result', id: frame.id, value });
      } catch (error) {
        if (transport.generation === pageSession)
          send({ op: 'ui-result', id: frame.id, error: error.message });
      }
    }
  }
  return { request, receive };
}
