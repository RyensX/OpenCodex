// 显示位数与金额计算分开，估价使用日志里的完整用量。
export function formatTokens(value) {
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(1) + 'M';
  if (value > 1000) return (value / 1000).toFixed(1) + 'k';
  return String(value);
}
