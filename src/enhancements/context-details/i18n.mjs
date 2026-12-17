import { createI18n } from '../../i18n.mjs';

// 同一语义键对应简体中文和英文文案。
export const messages = {
  'enhancements.contextDetails.title': ["上下文信息详情", "Context details"],
  'enhancements.contextDetails.description': ["悬停或点击输入框旁的上下文图标，查看占用、分项、缓存用量和会话金额（需开启Token统计）", "Hover over or click the context indicator to see usage, categories, and cache statistics. Enable Token usage to see estimated session costs."],
  'enhancements.contextDetails.legend.messages': ["消息", "Messages"],
  'enhancements.contextDetails.legend.systemPrompt': ["系统提示", "System prompt"],
  'enhancements.contextDetails.legend.systemTools': ["系统工具", "System tools"],
  'enhancements.contextDetails.legend.subagents': ["子智能体", "Subagents"],
  'enhancements.contextDetails.legend.skills': ["技能", "Skills"],
  'enhancements.contextDetails.legend.plugins': ["插件", "Plugins"],
  'enhancements.contextDetails.legend.rules': ["规则", "Rules"],
  'enhancements.contextDetails.legend.mcpTools': ["MCP 工具", "MCP tools"],
  'enhancements.contextDetails.legend.uncategorized': ["未归类", "Uncategorized"],
  'enhancements.contextDetails.legend.remaining': ["剩余空间", "Available"],
  'enhancements.contextDetails.panel.loading': ["loading...", "loading..."],
  'enhancements.contextDetails.legend.used': ["已使用", "Used"],
  'enhancements.contextDetails.panel.compactions': ["已压缩 {count} 次", "Compactions: {count}"],
  'enhancements.contextDetails.panel.usedPercent': ["已使用 {rate}", "{rate} used"],
  'enhancements.contextDetails.panel.tokenCount': ["{used} / {capacity} Token", "{used} / {capacity} tokens"],
  'enhancements.contextDetails.cost.title': ["当前会话预估费用", "Estimated session cost"],
  'enhancements.contextDetails.cost.partial': ["已计价小计", "Priced subtotal"],
  'enhancements.contextDetails.cost.missing': ["部分请求缺少价格，仅统计已计价请求", "Some rates are missing. Only priced requests are included."],
  'enhancements.contextDetails.cost.unavailable': ["缺少价格，无法估算费用", "Rates unavailable"],
  'enhancements.contextDetails.cost.input': ["未缓存输入", "Uncached input"],
  'enhancements.contextDetails.cost.output': ["输出", "Output"],
  'enhancements.contextDetails.cost.cacheRead': ["缓存读取", "Cache read"],
  'enhancements.contextDetails.cost.cacheWrite': ["缓存写入", "Cache write"],
  'enhancements.contextDetails.cache.uncached': ["缓存未命中", "Cache misses"],
  'enhancements.contextDetails.cache.sessionTotal': ["当前会话输入统计", "Session input statistics"],
  'enhancements.contextDetails.speed.unavailable': ["暂无数据", "No data"],
  'enhancements.contextDetails.speed.coverage': ["{speed}（{timed}/{total} 轮）", "{speed} ({timed}/{total} turns)"],
  'enhancements.contextDetails.speed.estimate': ["已扣除工具执行时间，包含等待首 Token 的时间", "Excludes tool execution time and includes time to first token"],
  'enhancements.contextDetails.speed.title': ["会话平均速度（估算）", "Chat average speed (estimated)"],
  'enhancements.contextDetails.cache.hit': ["缓存命中", "Cache hits"],
};

export const { t } = createI18n(messages);
