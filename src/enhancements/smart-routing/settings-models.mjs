import { AUTO_MODEL, resolveEffort, supportedEfforts } from './logic.mjs';

// 目录与强度选项只由调度面板管理，异步回执读取最新的设置草稿。
export function settingsModels({ $, t, invoke, notice, currentSettings, snapshot }) {
  // 调度配置全局共享，合并所有已连接实例的可选模型。
  const catalogs = new Map();
  function modelCatalog() {
    // 同名模型优先采用在线实例的能力信息。
    const entries = [...catalogs.values()];
    return entries.flatMap(entry => entry.live ?? [])
      .concat(entries.flatMap(entry => entry.live ? [] : entry.cached));
  }
  function renderTierEffort(group, tier, catalog) {
    const item = tier.model
      ? catalog.find(entry => entry.model === tier.model)
      : catalog.find(entry => entry.isDefault) ?? catalog[0];
    const efforts = supportedEfforts(item);
    // 目录尚未就绪时保留已保存的值，刷新目录只更新显示。
    if (!efforts.length && tier.effort !== 'auto') efforts.push(tier.effort);
    const field = $(group + '-effort');
    const options = [[t('enhancements.smartRouting.effort.auto'), 'auto'], ...efforts.map(value => [value, value])];
    const key = JSON.stringify(options);
    if (field.dataset.options !== key) {
      field.replaceChildren(...options.map(([label, value]) => new Option(label, value)));
      field.dataset.options = key;
    }
    field.value = tier.effort === 'auto' ? 'auto' : resolveEffort(item, tier.effort);
    return field.value;
  }
  function renderModels(settings) {
    const catalog = modelCatalog();
    for (const [group, tier] of Object.entries(settings.routing)) {
      renderTierEffort(group, tier, catalog);
    }
    const fields = [
      ['classification-model', settings.classification.model],
      ['classification-fallbackModel', settings.classification.fallbackModel],
      ...['economy', 'balanced', 'deep'].map(tier => [tier + '-model', settings.routing[tier].model])
    ];
    for (const [id, selected] of fields) {
      const field = $(id);
      const models = new Set(catalog.map(entry => entry.model));
      models.delete(AUTO_MODEL);
      // 已保存的模型即使暂时离线也保留在原字段中。
      if (selected) models.add(selected);
      const key = JSON.stringify([...models]);
      if (field.dataset.options !== key) {
        field.replaceChildren(...Array.from(models, model => new Option(model, model)));
        field.dataset.options = key;
      }
      field.value = selected;
    }
  }
  // 各实例独立加载，实时目录到达后仅替换该实例的缓存。
  async function loadModels(id, entry, live) {
    const action = live ? 'list-models' : 'cached-models';
    if (live) entry.retryAt = Infinity;
    try {
      const models = await invoke('action', { action, payload: { id } });
      if (catalogs.get(id) !== entry || !models.length) return;
      if (live) entry.live = models;
      else entry.cached = models;
      renderModels(currentSettings());
    } catch (error) {
      if (catalogs.get(id) === entry && !$('enhancements').hidden && !entry.cached.length)
        notice(String(error), true);
    } finally {
      // 借用已有状态轮询重试空结果和失败的在线查询。
      if (live && !entry.live) entry.retryAt = Date.now() + 10000;
    }
  }
  function refreshModels() {
    const state = snapshot();
    if (!state || $('enhancements').hidden) return;
    for (const id of catalogs.keys()) if (!state.runtimes[id]) catalogs.delete(id);
    for (const { id, home } of state.config.instances) {
      const runtime = state.runtimes[id];
      const connected = runtime.connection.phase === 'attached';
      const key = JSON.stringify([home, connected, runtime.startedAt]);
      let entry = catalogs.get(id);
      if (entry?.key !== key) {
        entry = { key, cached: [], retryAt: 0 };
        catalogs.set(id, entry);
        void loadModels(id, entry, false);
      }
      if (connected && Date.now() >= entry.retryAt) void loadModels(id, entry, true);
    }
  }
  return {
    renderModels,
    refreshModels,
    updateEffort(group, tier) {
      return renderTierEffort(group, tier, modelCatalog());
    },
    show() {
      catalogs.clear();
      refreshModels();
    }
  };
}
