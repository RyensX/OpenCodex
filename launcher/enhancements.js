import { invoke } from './api.js';

// 主窗口负责共享服务。通道与页面导航、前台状态轮询相互独立。
export async function connectEnhancements(launcher, notice) {
  const channel = new window.__TAURI__.core.Channel();
  channel.onmessage = async ({ instance, owner, request, disconnected }) => {
    if (disconnected) return launcher.disconnect(owner);
    const { id } = request;
    let reply;
    try {
      reply = { value: await launcher.dispatch(request, owner) };
    } catch (error) {
      if (!id) return notice(String(error), true);
      reply = { error: String(error) };
    }
    if (id) await invoke('enhancement_reply', { instance, owner, id, reply });
  };
  await invoke('connect_enhancements', { channel });
  window.addEventListener('unload', () => launcher.dispose(), { once: true });
}
