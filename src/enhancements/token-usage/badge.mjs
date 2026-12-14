import { formatTokens } from '../shared/token-format.mjs';
import {
  formatCacheHitRate, formatCost, formatTokenSpeed, totals, usageDetailRows
} from './logic.mjs';
import { locale } from '../../i18n.mjs';
import { t } from './i18n.mjs';

export const USAGE_LOADING = 'enhancements.tokenUsage.badge.loading';

// 标签和浮层共用同一份用量及速度，悬停时才构造明细。
export function renderBadge(view, badge, entry, cost, canQuery) {
  const value = entry.calls ? totals(entry.calls) : entry.live;
  const speed = value && formatTokenSpeed(value.output, entry.durationMsWithoutTools);
  const text = value
    ? [
      t('enhancements.tokenUsage.badge.input', { count: formatTokens(value.input) }),
      t('enhancements.tokenUsage.badge.output', { count: formatTokens(value.output) }),
      t('enhancements.tokenUsage.badge.cache', { rate: formatCacheHitRate(value) }),
      formatCost(cost?.total)
    ].join('  ')
    : t(canQuery && (entry.next < Infinity || entry.pending) ? USAGE_LOADING : 'enhancements.tokenUsage.badge.empty');
  const display = '  ' + text + (speed ? '  ' + speed : '');
  if (badge.textContent !== display) badge.textContent = display;
  badge.lang = locale();
  if (value && view.isHovered(badge)) return usageDetailRows(value, cost, speed);
}
