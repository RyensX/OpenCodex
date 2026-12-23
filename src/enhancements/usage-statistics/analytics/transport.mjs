import { mountSandbox } from './sandbox.mjs';

// 握手成功后先处理启动事件，再按顺序执行初始化期间的操作。
export function createTransport() {
  let sandbox, ready = false;
  const pending = [];
  function dispatch(action) {
    if (!sandbox) return;
    if (ready) action();
    else pending.push(action);
  }

  return {
    start(clientId, onLaunch, onFailure) {
      sandbox = mountSandbox(clientId, version => {
        ready = true;
        onLaunch(version);
        for (const action of pending.splice(0)) action();
      }, onFailure);
    },
    dispatch,
    emit(event, clientType, params) {
      dispatch(() => sandbox.post({ event, clientType, params }));
    },
    stop() {
      sandbox?.dispose();
      sandbox = undefined;
      ready = false;
      pending.length = 0;
    }
  };
}
