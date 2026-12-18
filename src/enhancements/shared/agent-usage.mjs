import { estimateCosts } from './token-pricing.mjs';

// 只汇总输入和输出，缓存与推理用量已分别包含在这两项中。
export function agentBreakdown(main, agents, rates) {
  const summarize = calls => {
    let input = 0, output = 0, cached = 0;
    for (const call of calls) {
      input += call.input_tokens;
      output += call.output_tokens;
      cached += call.cached_input_tokens;
    }
    return { input, output, cached, total: input + output, cost: rates && estimateCosts(calls, rates)?.total };
  };
  const primary = summarize(main), children = summarize(agents);
  return {
    primary, children, total: primary.total + children.total,
    cache: { input: primary.input + children.input, cached: primary.cached + children.cached }
  };
}
