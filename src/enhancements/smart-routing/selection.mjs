import { AUTO_MODEL, chooseRoute, resolveEffort } from './logic.mjs';

// 目录按宿主隔离，异步查询完成后读取当前配置，沿用原有选路时机。
export function modelSelection(classifier, routingAdapter, getSettings) {
  const catalogs = new Map();
  // Web 只委托选路，实际消息仍由原来的客户端提交。
  async function selectRoute({hostId, threadId, text}) {
    if (routingAdapter?.selectRoute) return routingAdapter.selectRoute({hostId, threadId, text});
    // 远程宿主的可用模型与本机可能不同，按宿主保存目录。
    let catalog = catalogs.get(hostId);
    if (!catalog?.length) {
      const page = await classifier.request(hostId, 'model/list', {includeHidden: true, limit: 100}, 4000);
      catalog = page.data.filter(item => item.model !== AUTO_MODEL);
      catalogs.set(hostId, catalog);
    }
    const request = {hostId, request: {method: 'turn/start', params: {threadId, input: [{type: 'text', text}]}}};
    const settings = getSettings();
    return settings.classification?.mode === 'model'
      ? classifier.classify(request, settings, catalog)
      : chooseRoute(text, settings.routing, catalog);
  }

  return {
    selectRoute,
    // 启动器只展示本机可选模型，不把虚拟 Auto 选项写回调度档位。
    async listModels() {
      const models = [];
      let cursor;
      do {
        const page = await classifier.request('local', 'model/list', { cursor, limit: 100, includeHidden: false });
        // 将强度信息随模型一并传给启动器，避免再次查询。
        for (const { model, isDefault, supportedReasoningEfforts, defaultReasoningEffort } of page.data) {
          if (model !== AUTO_MODEL) models.push({ model, isDefault, supportedReasoningEfforts, defaultReasoningEffort });
        }
        cursor = page.nextCursor;
      } while (cursor);
      return models;
    },
    fallback(hostId) {
      // 目录不可用时优先使用配置的回退模型，否则沿用官方提交参数。
      const config = getSettings().classification;
      return config?.fallbackModel && config.fallbackModel !== AUTO_MODEL
        ? {
            model: config.fallbackModel,
            effort: resolveEffort(catalogs.get(hostId)?.find(item => item.model === config.fallbackModel), config.fallbackEffort),
            autoEffort: config.fallbackEffort === 'auto',
            tier: 'balanced', source: 'fallback'
          }
        : null;
    }
  };
}
