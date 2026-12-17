// Priority 是 Fast 的旧名称。未指定实际档位时沿用标准价并标明估算依据。
export function billingTier(call) {
  const tier = call.service_tier?.toLowerCase();
  if (tier === 'priority') return 'fast';
  if (tier === 'default') return 'standard';
  return tier === 'auto' ? undefined : tier;
}

export function costBreakdown(calls, rates) {
  const amounts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const tokens = { ...amounts };
  let missing = 0;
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
      missing++;
      continue;
    }
    // 缓存读写量包含在输入总量中，按各自的单价结算一次。
    const input = call.input_tokens - cached - written;
    tokens.input += input;
    tokens.output += call.output_tokens;
    tokens.cacheRead += cached;
    tokens.cacheWrite += written;
    amounts.input += input * rate.input;
    amounts.output += call.output_tokens * rate.output;
    amounts.cacheRead += cached * (rate.cache_read ?? 0);
    amounts.cacheWrite += written * (rate.cache_write ?? 0);
  }
  const { input, output, cacheRead, cacheWrite } = amounts;
  const unit = 1_000_000;
  return {
    tokens, missing,
    input: input / unit,
    output: output / unit,
    cacheRead: cacheRead / unit,
    cacheWrite: cacheWrite / unit,
    total: (input + output + cacheRead + cacheWrite) / unit
  };
}

// 单轮统计沿用整轮缺价时显示不可用的规则。
export function estimateCosts(calls, rates) {
  const { missing, tokens, ...costs } = costBreakdown(calls, rates);
  return missing ? null : costs;
}
