import { browserRoutes } from './routes.mjs';
import { locale, onLocaleChange } from '../i18n.mjs';
import { localize, setMessage } from './i18n.mjs';
import { createSyncProgress } from './sync-progress.mjs';

export function recovery(emit, connect) {
  const routes = browserRoutes(emit);
  let panel;
  let timer, countdown, delay = 500, retryAt, checking = false, reconnecting = false, authRequired = false, closed = false;
  const removeLanguageListener = onLocaleChange(() => {
    if (!panel) return;
    panel.lang = locale();
    localize(panel);
  });
  function notice(message, buttonLabel = 'browser.connection.reconnect', action = retry, values) {
    if (closed) return;
    if (!document.body) { document.addEventListener('DOMContentLoaded', () => notice(message, buttonLabel, action, values), { once: true }); return; }
    if (!panel) {
      panel = document.createElement('aside'); panel.setAttribute('role', 'status'); panel.dataset.ocConnection = '';
      // 宽度随内容增长，窄屏只换行文本；操作按钮始终留在右侧。
      panel.style.cssText = 'position:fixed;z-index:2147483647;bottom:20px;left:20px;box-sizing:border-box;width:max-content;max-width:min(640px,calc(100vw - 40px));display:flex;align-items:center;gap:20px;padding:14px 16px;border:1px solid #8b85a5;border-radius:12px;background:#171722;color:#fff;font:14px/1.6 system-ui;box-shadow:0 10px 40px #0004';
      const text = document.createElement('span'), button = document.createElement('button');
      text.style.cssText='flex:1 1 auto;min-width:0;overflow-wrap:anywhere;white-space:normal';
      button.type='button';
      // 明确指定按钮外观，避免本机页面的全局按钮样式使其退化成普通文字。
      button.style.cssText='all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;margin-left:auto;height:32px;padding:0 12px;border:1px solid #fff;border-radius:6px;background:#fff!important;color:#202123!important;font:500 13px/1 system-ui;white-space:nowrap;cursor:pointer';
      button.addEventListener('pointerenter',()=>button.style.setProperty('background','#ececef','important'));
      button.addEventListener('pointerleave',()=>button.style.setProperty('background','#fff','important'));
      button.addEventListener('focus',()=>{button.style.outline='2px solid #fff';button.style.outlineOffset='3px';});
      button.addEventListener('blur',()=>button.style.outline='none');
      panel.append(text, button); document.body.append(panel);
    }
    panel.lang = locale();
    setMessage(panel.firstChild, message, values);
    setMessage(panel.lastChild, buttonLabel);
    panel.lastChild.style.display = buttonLabel ? 'inline-flex' : 'none';
    panel.lastChild.onclick = action;
  }
  function cancelRetry() {
    clearTimeout(timer);
    clearTimeout(countdown);
    timer = countdown = undefined;
  }
  function retryCountdown() {
    const remaining = retryAt - performance.now();
    if (remaining <= 0) return;
    notice('browser.connection.retryCountdown', 'browser.connection.retryNow', retry, { seconds: Math.ceil(remaining / 1000) });
    countdown = setTimeout(retryCountdown, Math.min(remaining, 1000));
  }
  function scheduleRetry() {
    if (closed || authRequired || !reconnecting || timer || document.hidden) return;
    const wait = Math.round(delay * (0.8 + Math.random() * 0.4));
    retryAt = performance.now() + wait;
    timer = setTimeout(() => {
      delay = Math.min(delay * 2, 5000);
      void retry();
    }, wait);
    retryCountdown();
  }
  async function retry() {
    if (closed || authRequired || !reconnecting || checking || document.hidden) return;
    cancelRetry();
    checking = true;
    notice('browser.connection.reconnecting');
    try {
      // 通过受认证保护的状态接口区分普通断线与会话失效。
      const response = await fetch('/oc/status', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      if (closed || !reconnecting) return;
      if (response.status === 401) {
        authRequired = true;
        notice('browser.auth.sessionExpired', 'browser.auth.signInAgain', () => location.reload());
      } else if (response.ok && (await response.json()).phase === 'attached' && !document.hidden && !closed) {
        connect();
      } else scheduleRetry();
    } catch {
      scheduleRetry();
    } finally {
      checking = false;
    }
  }
  function visibilityChanged() {
    if (!reconnecting || authRequired) return;
    if (document.hidden) cancelRetry();
    else void retry();
  }
  // 网络恢复时宿主可能仍在初始化。短暂断线期间保留宿主状态，优先显示网络提示。
  let showHostNotice, sync;
  function renderHostStatus() {
    if (closed || reconnecting || authRequired) return;
    if (showHostNotice) return showHostNotice();
    if (sync) return notice('browser.connection.syncing', '', null, { percent: sync.percent });
    panel?.remove();
    panel = undefined;
  }
  function clearSync() {
    sync?.pause();
    sync = undefined;
  }
  function startSync(backlog) {
    sync ??= createSyncProgress(renderHostStatus, () => {
      clearSync();
      renderHostStatus();
    });
    sync.resume(backlog);
  }
  function fault(message, action) {
    if (authRequired || reconnecting) return;
    clearSync();
    notice('browser.connection.setupFailed', action ? 'browser.connection.retryNow' : '', action, { error: message });
  }
  document.addEventListener('visibilitychange', visibilityChanged);
  window.addEventListener('online', visibilityChanged);
  return {
    ready: routes.ready,
    route: routes.route,
    connected(rebuild, backlog) {
      reconnecting = false;
      delay = 500;
      cancelRetry();
      if (rebuild) {
        clearSync();
        showHostNotice = undefined;
      }
      if (!showHostNotice && (backlog || sync)) startSync(backlog);
      renderHostStatus();
    },
    replayed() { sync?.replayed(); },
    track() { return sync?.track(); },
    observeSync(value, outgoing) { sync?.observe(value, outgoing); },
    restoring() {
      clearSync();
      showHostNotice = () => notice('browser.connection.restoring', '');
      renderHostStatus();
    },
    syncing() {
      showHostNotice = undefined;
      startSync(0);
      renderHostStatus();
    },
    restoreFailed(message, action) {
      clearSync();
      showHostNotice = () => fault(message, action);
      renderHostStatus();
    },
    disconnected() {
      reconnecting = true;
      if (sync?.percent === 100) clearSync();
      else sync?.pause();
      scheduleRetry();
    },
    fault,
    dispose() {
      closed = true;
      clearSync();
      routes.dispose();
      removeLanguageListener();
      cancelRetry();
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('online', visibilityChanged);
      panel?.remove();
    }
  };
}
