import { $, element } from './dom.js';
import { icon } from './icons.js';
import { invoke } from './api.js';
import { state, busy, dirty, savedEnhancements } from './state.js';
import { tierPrompt } from '../src/enhancements/smart-routing/i18n.mjs';
import { AUTO_MODEL, EFFORTS, resolveEffort, supportedEfforts } from '../src/enhancements/smart-routing/logic.mjs';
import { locale, t } from './i18n.js';

const features = [
  ['smartRouting', 'sparkles'],
  ['tokenUsage', 'logs'],
  ['contextDetails', 'logs'],
  ['quotaDisplay', 'logs'],
  ['autoReset', 'logs'],
  ['markdownDisplay', 'logs'],
  ['recentProjects', 'folder'],
  ['localFileDownload', 'folder'],
  ['mobileOptimization', 'monitor'],
  ['iosViewport', 'monitor']
];
// 草稿与保存队列由设置面板独立持有，保持原有合并和提交时机。
export function createSettings({ act, render, notice }) {
  const language = $('language');
  language.onchange = () => act('save', { language: language.value });
  let priceStatus, priceRefresh;
  const renderPriceTime = updatedAt => {
    priceStatus.textContent = updatedAt
      ? t('enhancements.tokenUsage.prices.updatedAt', { date: new Date(updatedAt).toLocaleString(locale()) })
      : t('enhancements.tokenUsage.prices.builtIn');
    priceRefresh.textContent = t(priceRefresh.disabled ? 'enhancements.tokenUsage.prices.refreshing' : 'enhancements.tokenUsage.prices.refresh');
  };
  for (const [id, symbol] of features) {
    // 智能调度开关移到面板标题，继续使用统一保存逻辑。
    if (id === 'smartRouting') continue;
    const row = element('div', 'feature-row'),
      graphic = element('span', 'feature-icon'),
      label = element('label', 'feature-copy');
    graphic.append(icon(symbol));
    label.htmlFor = 'feature-' + id;
    const heading = element('strong'),
      detail = element('span');
    heading.dataset.i18n = `enhancements.${id}.title`;
    detail.dataset.i18n = `enhancements.${id}.description`;
    label.append(heading, detail);
    const toggle = element('input', 'switch');
    toggle.type = 'checkbox';
    toggle.id = 'feature-' + id;
    toggle.setAttribute('data-i18n-aria-label', heading.dataset.i18n);
    toggle.setAttribute('role', 'switch');
    row.append(graphic, label, toggle);
    if (id === 'tokenUsage') {
      // 价格更新独立于增强配置的自动保存，按钮反馈本次下载结果。
      priceStatus = element('span', 'feature-price-status');
      label.append(priceStatus);
      const refresh = priceRefresh = element('button', 'button secondary compact', t('enhancements.tokenUsage.prices.refresh'));
      refresh.type = 'button';
      refresh.onclick = async () => {
        refresh.disabled = true;
        refresh.textContent = t('enhancements.tokenUsage.prices.refreshing');
        try {
          const result = await invoke('action', { action: 'refresh-token-prices' });
          renderPriceTime(result.tokenPricingUpdatedAt);
          notice(t('enhancements.tokenUsage.prices.updated'));
        } catch (error) {
          notice(t('enhancements.tokenUsage.prices.refreshFailed', { error: String(error) }), true);
        } finally {
          refresh.disabled = false;
          refresh.textContent = t('enhancements.tokenUsage.prices.refresh');
        }
      };
      row.insertBefore(refresh, toggle);
    }
    $('features').append(row);
  }
  for (const tier of ['economy', 'balanced', 'deep']) {
    const block = element('div', 'tier');
    const heading = element('h3');
    heading.dataset.i18n = `enhancements.smartRouting.tier.${tier}`;
    const header = element('div', 'tier-heading');
    const edit = element('button', 'icon-button small');
    edit.type = 'button';
    edit.dataset.i18nTitle = edit.dataset.i18nAriaLabel = 'enhancements.smartRouting.prompt.edit';
    edit.setAttribute('aria-haspopup', 'dialog');
    edit.append(icon('edit', 15));
    edit.onclick = () => openPrompt(tier);
    header.append(heading, edit);
    block.append(header);
    const model = element('label'), modelLabel = element('span'), input = element('select');
    input.id = tier + '-model';
    modelLabel.dataset.i18n = 'enhancements.smartRouting.settings.model';
    model.append(modelLabel, input);
    const effort = element('label'), effortLabel = element('span'), select = element('select');
    select.id = tier + '-effort';
    effortLabel.dataset.i18n = 'enhancements.smartRouting.settings.effort';
    effort.append(effortLabel, select);
    block.append(model, effort);
    $('tiers').append(block);
  }
  for (const id of ['classification-effort', 'classification-fallbackEffort']) {
    // 仅自动选项随语言切换，具体强度保持接口原值。
    const automatic = new Option('', 'auto');
    automatic.dataset.i18n = 'enhancements.smartRouting.effort.auto';
    $(id).append(automatic, ...EFFORTS.map(value => new Option(value, value)));
  }
  $('network-form').onsubmit = async (event) => {
    event.preventDefault();
    if (await act('save', { port: Number($('port').value) })) {
      dirty.delete('settings');
      notice(t('launcher.settings.networkSaved'));
    }
  };
  let saveTimer,
    savingEnhancements = false,
    pendingSettings;

  // 同时只发送一次写入；请求期间的编辑合并到下一份快照。
  async function flushEnhancements() {
    clearTimeout(saveTimer);
    if (savingEnhancements || !pendingSettings) return;
    savingEnhancements = true;
    try {
      while (pendingSettings) {
        const settings = pendingSettings;
        pendingSettings = null;
        try {
          const result = await invoke('action', { action: 'save', payload: { settings } });
          savedEnhancements();
          if (!pendingSettings) dirty.delete('enhancements');
          render(result);
        } catch (error) {
          pendingSettings ??= settings;
          notice(String(error), true);
          break;
        }
      }
    } finally {
      savingEnhancements = false;
    }
  }

  let draftSettings;
  const currentSettings = () => dirty.has('enhancements') ? draftSettings : state.config.settings;
  function queueSettings(settings, immediate) {
    dirty.add('enhancements');
    pendingSettings = draftSettings = settings;
    clearTimeout(saveTimer);
    if (immediate) void flushEnhancements();
    else saveTimer = setTimeout(flushEnhancements, 350);
  }

  // 弹窗独立编辑，保存时再合并到最新设置，取消或 Esc 直接丢弃草稿。
  const dialog = $('tier-dialog'), prompt = $('tier-prompt');
  $('tier-close').onclick = $('tier-cancel').onclick = () => dialog.close();
  function openPrompt(tier) {
    $('tier-title').textContent = t('enhancements.smartRouting.prompt.title', {
      tier: t('enhancements.smartRouting.tier.' + tier)
    });
    const defaultText = tierPrompt(tier);
    prompt.value = tierPrompt(tier, currentSettings().routing);
    $('tier-reset').onclick = () => {
      prompt.value = defaultText;
      prompt.focus();
    };
    $('tier-save').onclick = () => {
      const settings = structuredClone(currentSettings());
      const text = prompt.value.trim();
      if (text && text !== defaultText) settings.routing[tier].prompt = text;
      else delete settings.routing[tier].prompt;
      queueSettings(settings, true);
      dialog.close();
    };
    dialog.showModal();
  }

  $('enhancements').addEventListener('input', (event) => {
    const field = event.target;
    if (!state || !field.matches('input, select')) return;
    const [group, key] = field.id.split('-');
    const settings = structuredClone(currentSettings());
    if (group === 'feature') settings.enhancements[key] = field.checked;
    else if (group === 'classification') {
      if (field.type === 'number' && (!field.value || !field.validity.valid)) return;
      settings.classification[key] =
        field.type === 'number'
          ? field.valueAsNumber
          : field.type === 'checkbox'
            ? field.checked
            : field.value.trim();
    } else {
      const tier = settings.routing[group];
      tier[key] = field.value.trim();
      // 用户切换模型时，将匹配的强度与模型一起保存。
      if (key === 'model') tier.effort = renderTierEffort(group, tier, modelCatalog());
    }
    queueSettings(settings, field.matches('select, [type="checkbox"]'));
  });
  // 离开输入框时立即提交最后一次输入，不等延迟计时器。
  $('enhancements').addEventListener('change', flushEnhancements);
  $('network-form').addEventListener('input', () => dirty.add('settings'));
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
    showModels() {
      catalogs.clear();
      refreshModels();
    },
    render(config, tokenPricingUpdatedAt) {
      language.disabled = busy;
      if (!busy) language.value = config.language;
      renderPriceTime(tokenPricingUpdatedAt);
      if (!dirty.has('settings')) {
        $('port').value = config.port;
      }
      refreshModels();
      if (!dirty.has('enhancements')) {
        renderModels(config.settings);
        for (const [id] of features) $('feature-' + id).checked = config.settings.enhancements[id];
        for (const key of [
          'mode',
          'effort',
          'historyCount',
          'fallbackEffort'
        ])
          $('classification-' + key).value = config.settings.classification[key];
        $('classification-showRoute').checked = config.settings.classification.showRoute;
      }
    }
  };
}
