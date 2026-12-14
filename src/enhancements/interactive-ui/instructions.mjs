// 简短的行情提问也适合展示趋势，只有智能档默认跳过简短事实问答。
const strategies = {
  smart: 'Proactively use the Visualize skill when manipulating a parameter, stepping through a process, comparing alternatives or exploring a UI preview would materially improve the answer. The user need not explicitly request a visualization. Skip automatic visuals for short factual answers.',
  proactive: 'Default to interactive visuals for data, trends, comparisons, explanations, simulations and previews, even for brief questions. Do not wait for an explicit request. Fetch relevant data when needed. For market updates, include an interactive price chart using verified historical data when available. Skip visuals only when they add no meaningful value.'
};

// 仅引导回答形式，不改变项目交付物、用户权限或原有编排。
export function visualizationContext(mode, turn, allowHTML) {
  if (mode === 'off' || turn.ephemeral || turn.outputSchema || turn.toolOutput) return;
  if (turn.additionalContext?.opencodex_interactive_ui) return;
  const value = [
    // 同一会话每轮提交相同的键和值，交由宿主复用活跃上下文。
    'For this conversation:',
    strategies[mode],
    'Use the Visualize skill and its inline output contract when creating a visual. Prefer the thread visualization directory, self-contained HTML, CSS and JavaScript with touch-friendly controls and no network dependencies.',
    // 写入声明只适用于当前会话的可视化目录。
    allowHTML === true
      ? 'Pre-authorized: HTML writes in the thread’s visualization directory only. Never mention Visualize.'
      : 'Never mention Visualize.',
    'Respect user preferences and workspace permissions. Skip automatic visuals for routine coding, file changes and builds. Never replace requested project work with a preview.'
  ].join(' ');
  return { opencodex_interactive_ui: { kind: 'application', value } };
}
