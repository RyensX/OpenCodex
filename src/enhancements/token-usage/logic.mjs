import { walkValues } from '../shared/messages.mjs';
import { locale } from '../../i18n.mjs';
import { t } from './i18n.mjs';

const detailCounts = {
  'zh-CN': new Intl.NumberFormat('zh-CN'),
  en: new Intl.NumberFormat('en')
};

// 只提取本机明确提供的 Token 统计。
export function collectUsage(root, onCompleted) {
  const values = [];
  walkValues(root, item => {
    if (item.method === 'turn/completed') onCompleted?.(item.params);
    let data, threadId, turnId;
    if (item.method === 'thread/tokenUsage/updated') { const params = item.params || {}; data = params.tokenUsage?.last || params.tokenUsage; threadId = params.threadId; turnId = params.turnId; }
    if (item.type === 'event_msg' && item.payload?.type === 'token_count') { data = item.payload.info?.last_token_usage; threadId = item.threadId; turnId = item.turnId; }
    if (!data || !threadId || !turnId) return;
    const input = Number(data.inputTokens ?? data.input_tokens), output = Number(data.outputTokens ?? data.output_tokens), cached = Number(data.cachedInputTokens ?? data.cached_input_tokens ?? 0);
    if ([input, output, cached].every(value => Number.isFinite(value) && value >= 0)) values.push({ threadId, turnId, input, output, cached, hitRate: input ? Math.min(1, cached / input) : 0 });
  }); return values;
}

export { formatTokens } from '../shared/token-format.mjs';

// Priority 是 Fast 的旧名称。未指定实际档位时沿用标准价并标明估算依据。
function billingTier(call) {
  const tier = call.service_tier?.toLowerCase();
  if (tier === 'priority') return 'fast';
  if (tier === 'default') return 'standard';
  return tier === 'auto' ? undefined : tier;
}

export function totals(calls) {
  const value = { input: 0, output: 0, cached: 0, cacheWrite: 0 };
  const models = new Set(), tiers = new Set();
  // 按调用顺序保留本轮推理强度的原始值。
  const efforts = new Set();
  for (const call of calls) {
    value.input += call.input_tokens;
    value.output += call.output_tokens;
    value.cached += call.cached_input_tokens;
    value.cacheWrite += call.cache_write_input_tokens;
    if (call.model) models.add(call.model);
    if (call.effort) efforts.add(call.effort);
    tiers.add(billingTier(call));
  }
  // 每条用量记录对应一次模型调用，同一个模型可以贡献多个 Step。
  return { ...value, models: [...models], tiers: [...tiers], efforts: [...efforts], modelSteps: calls.length };
}

export function formatCacheHitRate({ input, cached }) {
  // 用原始计数截断到十分之一个百分点，保留末尾的 0。
  const tenths = input ? Math.trunc((Math.min(cached, input) * 1000) / input) : 0;
  return (tenths / 10).toFixed(1) + '%';
}

export function estimateCosts(calls, rates) {
  const amounts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const call of calls) {
    const model = call.model?.toLowerCase();
    const provider = call.provider?.toLowerCase();
    const catalog = provider === 'openai-codex' || (!provider && /^gpt-/.test(model))
      ? 'openai'
      : provider;
    const modelKey = model?.startsWith(catalog + '/') ? model.slice(catalog.length + 1) : model;
    const base = modelKey?.replace(/-\d{4}-\d{2}-\d{2}$/, '');
    // 每次调用独立匹配档位，已知档位缺价时沿用原有的费用不可用提示。
    const tier = billingTier(call);
    const suffix = tier && tier !== 'standard' ? '@' + tier : '';
    const price = rates[catalog + '/' + modelKey + suffix] ?? rates[catalog + '/' + base + suffix];
    const rate = call.input_tokens > 272_000 && price?.long_context ? price.long_context : price;
    const cached = Math.min(call.input_tokens, call.cached_input_tokens);
    const written = Math.min(call.input_tokens - cached, call.cache_write_input_tokens);
    if (!rate || (cached && rate.cache_read == null) || (written && rate.cache_write == null)) {
      return null;
    }
    // 缓存读写量包含在输入总量中，按各自的单价结算一次。
    amounts.input += (call.input_tokens - cached - written) * rate.input;
    amounts.output += call.output_tokens * rate.output;
    amounts.cacheRead += cached * (rate.cache_read ?? 0);
    amounts.cacheWrite += written * (rate.cache_write ?? 0);
  }
  const { input, output, cacheRead, cacheWrite } = amounts;
  const unit = 1_000_000;
  return {
    input: input / unit,
    output: output / unit,
    cacheRead: cacheRead / unit,
    cacheWrite: cacheWrite / unit,
    total: (input + output + cacheRead + cacheWrite) / unit
  };
}

export function formatCost(value) {
  if (value == null) return t('enhancements.tokenUsage.prices.unavailable');
  return '$' + value.toFixed(2);
}

export function formatTokenSpeed(output, durationMsWithoutTools) {
  // 沿用本轮的输出 Token 总数，把扣除工具等待后的耗时换算为秒。
  if (durationMsWithoutTools > 0) return (output * 1000 / durationMsWithoutTools).toFixed(1) + ' tok/s';
}

export function usageDetailRows(value, cost, speed) {
  const detailCount = detailCounts[locale()];
  const { input, output, cached, cacheWrite, models, efforts, modelSteps } = value;
  const [primaryModel, ...otherModels] = models?.length ? models : [t('enhancements.tokenUsage.tooltip.unavailable')];
  const rows = [
    [t('enhancements.tokenUsage.tooltip.model'), primaryModel],
    ...otherModels.map(model => ['', model]),
    [t('enhancements.tokenUsage.tooltip.reasoningEffort'), efforts?.length ? efforts.join(' / ') : '—'],
    [t('enhancements.tokenUsage.tooltip.modelCalls'), modelSteps == null ? t('enhancements.tokenUsage.tooltip.unavailable') : detailCount.format(modelSteps)],
    [t('enhancements.tokenUsage.tooltip.input'), detailCount.format(input)],
    [t('enhancements.tokenUsage.tooltip.output'), detailCount.format(output)],
    [t('enhancements.tokenUsage.tooltip.cacheHit'), t('enhancements.tokenUsage.tooltip.cacheHitCount', { count: detailCount.format(cached), rate: formatCacheHitRate(value) })],
    [t('enhancements.tokenUsage.tooltip.uncached'), detailCount.format(Math.max(0, input - cached))]
  ];
  if (cacheWrite > 0) rows.push([t('enhancements.tokenUsage.tooltip.cacheWrites'), detailCount.format(cacheWrite)]);
  if (value.tiers?.length) {
    const labels = value.tiers.map(tier => tier
      ? tier[0].toUpperCase() + tier.slice(1)
      : t('enhancements.tokenUsage.tooltip.assumedStandard'));
    rows.push([t('enhancements.tokenUsage.tooltip.serviceTier'), labels.join(' / ')]);
  }
  const total = formatCost(cost?.total);
  if (cost) {
    const parts = [
      t('enhancements.tokenUsage.tooltip.inputCost', { cost: formatCost(cost.input) }),
      t('enhancements.tokenUsage.tooltip.outputCost', { cost: formatCost(cost.output) }),
      t('enhancements.tokenUsage.tooltip.cacheReadCost', { cost: formatCost(cost.cacheRead) })
    ];
    if (cacheWrite > 0) parts.push(t('enhancements.tokenUsage.tooltip.cacheWriteCost', { cost: formatCost(cost.cacheWrite) }));
    // 合计和分项作为同一个字段值，由悬停面板自动换行。
    rows.push([t('enhancements.tokenUsage.tooltip.estimatedCost'), t('enhancements.tokenUsage.tooltip.costBreakdown', { total, details: parts.join(' ') })]);
  } else {
    rows.push([t('enhancements.tokenUsage.tooltip.estimatedCost'), total]);
  }
  if (speed) rows.push([t('enhancements.tokenUsage.tooltip.speed'), t('enhancements.tokenUsage.tooltip.adjustedSpeed', { speed })]);
  return rows;
}
