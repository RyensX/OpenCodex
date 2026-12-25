import { dotTyping } from './adapter.mjs';

// 补丁只在网页端生效，卸载时恢复原订阅入口。
export default function create({ id, subscribeClient }) {
  globalThis.__ocDotTyping = dotTyping((room, notify) => subscribeClient(id, room, notify));
  return {
    dispose() {
      delete globalThis.__ocDotTyping;
    }
  };
}
