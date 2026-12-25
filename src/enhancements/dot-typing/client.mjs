import { currentDesktopStore } from '../../bridge/desktop.mjs';
import { subscribeTyping } from './subscription.mjs';

// 订阅跟随网页会话，重试复用桌面心跳。
export default function create({ scheduler }) {
  return {
    subscribeWeb: (room, notify) => subscribeTyping(currentDesktopStore, scheduler, room, notify)
  };
}
