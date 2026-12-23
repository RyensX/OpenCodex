import { observeReleasePrompt } from './observers/release-prompt.mjs';

// 旧版 IPC 和新版通知都交给同一个客户端观察器，网页不重复计数。
export default function usageStatistics({ id, settings, usageMessages, reportReleasePrompt }) {
  if (!usageMessages) return {};
  const prompt = observeReleasePrompt(reportReleasePrompt);
  function update(next) {
    prompt.update(next.enhancements[id] ? next.pendingRelease : undefined);
  }
  update(settings);
  return {
    update,
    render: prompt.render,
    dispose: prompt.dispose,
    outgoing: usageMessages.outgoing,
    observe: usageMessages.observe
  };
}
