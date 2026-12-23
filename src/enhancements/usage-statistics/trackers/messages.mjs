import { rememberMessage } from '../shared/deduplication.mjs';

// 启动器合并来自不同窗口的同一消息，消息标识只在本地使用。
export function trackSentMessages(emit) {
  const sent = new Set();
  return ({ key, clientType }) => {
    if (sent.has(key)) return;
    rememberMessage(sent, key);
    emit('message_sent', clientType);
  };
}
