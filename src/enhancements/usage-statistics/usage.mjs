// 所有实例共用启动器的安装标识。仅在本地比较连接数，不传递连接详情。
export function createUsage(measurementId) {
  let frame, unlisten, timer, launched = false;
  let ready = false, pendingActive = false;
  function stop() {
    frame?.remove();
    frame = undefined;
    unlisten?.then(remove => remove());
    unlisten = undefined;
    clearInterval(timer);
    ready = pendingActive = false;
  }
  function send(event) {
    frame.contentWindow.postMessage({ event }, '*');
  }
  function daily(event) {
    const today = new Date().toDateString();
    const key = 'usage.' + event;
    if (localStorage.getItem(key) === today) return;
    send(event);
    localStorage.setItem(key, today);
  }
  function running() {
    daily('app_running');
  }
  function active() {
    if (!frame) return;
    // 沙箱初始化期间的首次操作在配置完成后补发。
    if (!ready) {
      pendingActive = true;
      return;
    }
    // 跨天后的首次操作可能早于后台定时器。
    running();
    daily('app_active');
  }
  async function start(current) {
    const version = await window.__TAURI__.app.getVersion();
    if (current !== frame) return;
    const saved = localStorage.getItem('usage.id');
    const clientId = saved || crypto.randomUUID();
    current.contentWindow.postMessage({ measurementId, clientId, version }, '*');
    if (!saved) {
      localStorage.setItem('usage.id', clientId);
      send('first_launch');
    }
    if (!launched) send('app_launch');
    launched = true;
    ready = true;
    running();
    if (pendingActive) active();
    // 托盘驻留时只在本地检查日期，休眠恢复后按当天统计。
    timer = setInterval(running, 30 * 60 * 1000);
    const counts = new Map();
    unlisten = window.__TAURI__.event.listen('instances-changed', ({ payload }) => {
      if (current !== frame) return;
      for (const [id, runtime] of Object.entries(payload.runtimes)) {
        if (runtime.clients > (counts.get(id) ?? 0)) {
          send('web_connected');
        }
        counts.set(id, runtime.clients);
      }
    });
  }
  function enable(enabled) {
    if (!measurementId || enabled === Boolean(frame)) return;
    if (!enabled) return stop();
    // 沙箱使用独立来源，Google 脚本无法读取主窗口 DOM 和本地存储。
    frame = document.createElement('iframe');
    frame.hidden = true;
    frame.sandbox = 'allow-scripts';
    frame.referrerPolicy = 'no-referrer';
    frame.src = 'usage.html';
    frame.addEventListener('load', event => start(event.target), { once: true });
    document.body.append(frame);
  }
  return { enable, active, stop };
}
