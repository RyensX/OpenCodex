import { sdkCache } from './sdk-cache.mjs';

function operatingSystem() {
  const platform = navigator.platform;
  if (platform.startsWith('Mac')) return 'macos';
  if (platform.startsWith('Win')) return 'windows';
  return 'linux';
}

// 每次启用创建独立沙箱，第三方脚本只能在不透明来源内执行。
export function mountSandbox(clientId, onReady, onFailure) {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.sandbox = 'allow-scripts';
  frame.referrerPolicy = 'no-referrer';
  frame.src = 'usage.html';
  let version, disposed = false;

  function post(payload) {
    frame.contentWindow.postMessage(payload, '*');
  }

  function onStatus({ source, data }) {
    if (source !== frame.contentWindow) return;
    if (data?.type === 'usage-failed') {
      sdkCache.clear();
      onFailure();
    } else if (data?.type === 'usage-ready') {
      window.removeEventListener('message', onStatus);
      if (data.sdk) sdkCache.save(data.sdk);
      onReady(version);
    }
  }

  window.addEventListener('message', onStatus);
  frame.addEventListener('load', async () => {
    version = await window.__TAURI__.app.getVersion();
    if (disposed) return;
    post({ clientId, version, isRelease: import.meta.isRelease, os: operatingSystem(), sdk: sdkCache.read() });
  }, { once: true });
  document.body.append(frame);
  return {
    post,
    dispose() {
      disposed = true;
      window.removeEventListener('message', onStatus);
      frame.remove();
    }
  };
}
