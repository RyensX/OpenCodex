import { formatTokens } from '../shared/token-format.mjs';
import {
  formatCacheHitRate, formatCost, formatTokenSpeed, totals, usageDetailRows
} from './logic.mjs';
import { locale } from '../../i18n.mjs';
import { t } from './i18n.mjs';

export const USAGE_LOADING = 'enhancements.tokenUsage.badge.loading';

// 只精简标签中的模型名，详情保留原始标识。
function formatModelName(model) {
  return model
    .replace(/^gpt-(?=\d)/i, '')
    .replace(/-([a-z])/gi, (_, letter) => ' ' + letter.toUpperCase());
}

// 标签和浮层共用同一份用量及速度，悬停时才构造明细。
export function renderBadge(view, badge, entry, cost, canQuery) {
  const value = entry.calls ? totals(entry.calls) : entry.live;
  // 子线程并行生成，速度只使用与当前线程计时对应的输出。
  const speed = value && formatTokenSpeed(entry.agents?.primary.output ?? value.output, entry.durationMsWithoutTools);
  const text = value
    ? [
      t('enhancements.tokenUsage.badge.input', { count: formatTokens(value.input) }),
      t('enhancements.tokenUsage.badge.output', { count: formatTokens(value.output) }),
      t('enhancements.tokenUsage.badge.cache', { rate: formatCacheHitRate(value) }),
      formatCost(cost?.total)
    ].join('  ')
    : t(canQuery && (entry.next < Infinity || entry.pending) ? USAGE_LOADING : 'enhancements.tokenUsage.badge.empty');
  // 标签沿用详情中的首个模型，实时数据缺少模型时只显示统计文字。
  const model = value?.models?.[0];
  if (model) {
    const label = formatModelName(model);
    if (badge.dataset.ocUsageModel !== label) badge.dataset.ocUsageModel = label;
  } else if (badge.dataset?.ocUsageModel) delete badge.dataset.ocUsageModel;
  const display = '  ' + (entry.missingAgents ? '≈ ' : '') + text + (speed ? '  ' + speed : '');
  if (badge.textContent !== display) badge.textContent = display;
  badge.lang = locale();
  if (value && view.isHovered(badge)) {
    // 仅有子线程的轮次需要解释合并范围，关闭合并时保留“仅当前会话”。
    const scope = entry.threads?.length ? entry.includeSubagents : undefined;
    const rows = usageDetailRows(value, cost, speed, entry.agents, scope);
    if (entry.missingAgents) rows.push(['', t('enhancements.tokenUsage.incomplete')]);
    return rows;
  }
}
