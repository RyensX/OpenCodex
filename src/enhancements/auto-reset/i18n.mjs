// 全局开关会消耗各实例账号的重置卡。
export const messages = {
  'enhancements.autoReset.title': ['自动重置', 'Auto reset'],
  'enhancements.autoReset.description': ['每 30 分钟检查一次，若重置卡将在下次常规检查前到期，或在该次检查后的 5 分钟内到期，就自动使用。{summary}', 'Check every 30 minutes and automatically use credits that expire by 5 minutes after the next scheduled check. {summary}'],
  'enhancements.autoReset.count': ['已重置{count}次', 'Total resets: {count}'],
  'enhancements.autoReset.unavailable': ['重置次数读取失败', 'Reset count unavailable'],
};

// 次数随持久化快照刷新，独立于开关草稿。
export function describe({ counters }, t) {
  const summary = counters === null
    ? t('enhancements.autoReset.unavailable')
    : t('enhancements.autoReset.count', { count: counters.autoReset ?? 0 });
  return t('enhancements.autoReset.description', { summary });
}
