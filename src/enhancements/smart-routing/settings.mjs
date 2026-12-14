import { EFFORTS } from './logic.mjs';
import { tierPrompt } from './i18n.mjs';
import { panel, dialog as promptDialog } from './settings-template.mjs';
import { settingsModels } from './settings-models.mjs';

// 自定义面板沿用统一开关 ID、草稿和保存队列。
export function routingSettings(context) {
  const { $, element, icon, t, currentSettings, queueSettings } = context;
  $('enhancements').insertAdjacentHTML('beforeend', panel);
  document.body.insertAdjacentHTML('beforeend', promptDialog);
  const models = settingsModels(context);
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

  return {
    show: models.show,
    input(field, group, key, settings) {
      if (group === 'classification') {
        if (field.type === 'number' && (!field.value || !field.validity.valid)) return false;
        settings.classification[key] =
          field.type === 'number'
            ? field.valueAsNumber
            : field.type === 'checkbox'
              ? field.checked
              : field.value.trim();
      } else if (Object.hasOwn(settings.routing, group)) {
        const tier = settings.routing[group];
        tier[key] = field.value.trim();
        // 用户切换模型时，将匹配的强度与模型一起保存。
        if (key === 'model') tier.effort = models.updateEffort(group, tier);
      } else return false;
      return true;
    },
    render({ config }, editing) {
      models.refreshModels();
      if (editing) return;
      models.renderModels(config.settings);
      for (const key of [
        'mode',
        'effort',
        'historyCount',
        'fallbackEffort'
      ])
        $('classification-' + key).value = config.settings.classification[key];
      $('classification-showRoute').checked = config.settings.classification.showRoute;
    }
  };
}
