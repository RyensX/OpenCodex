// 设置面板与提示词对话框沿用启动器的元素标识和样式。
export const panel = `<div class="panel"><div class="panel-heading routing-heading"><span class="section-icon" data-icon="sparkles"></span><div><h2 data-i18n="enhancements.smartRouting.title"></h2><p data-i18n="enhancements.smartRouting.description"></p></div><input id="feature-smartRouting" class="switch routing-toggle" type="checkbox" role="switch" data-i18n-aria-label="enhancements.smartRouting.title"></div>
  <div class="panel-body"><div class="form-grid"><label><span data-i18n="enhancements.smartRouting.settings.method"></span><select id="classification-mode"><option data-i18n="enhancements.smartRouting.settings.modelMethod" value="model"></option><option data-i18n="enhancements.smartRouting.settings.localMethod" value="local"></option></select></label>
    <label><span data-i18n="enhancements.smartRouting.settings.classifierModel"></span><select id="classification-model"></select></label>
    <label><span data-i18n="enhancements.smartRouting.settings.classifierEffort"></span><select id="classification-effort"></select></label>
    <label><span data-i18n="enhancements.smartRouting.settings.historyCount"></span><input id="classification-historyCount" type="number" min="1" max="20"></label>
    <label><span data-i18n="enhancements.smartRouting.settings.fallbackModel"></span><select id="classification-fallbackModel"></select></label>
    <label><span data-i18n="enhancements.smartRouting.settings.fallbackEffort"></span><select id="classification-fallbackEffort"></select></label></div><div class="route-display-row"><div class="route-display-copy"><label data-i18n="enhancements.smartRouting.settings.showRoute" for="classification-showRoute"></label><p data-i18n="enhancements.smartRouting.settings.historyHint" class="field-hint"></p></div><input id="classification-showRoute" class="switch" type="checkbox" role="switch"></div><div data-i18n="enhancements.smartRouting.settings.tiers" class="subsection-heading"></div><div id="tiers" class="tier-grid"></div></div></div>`;

export const dialog = `<dialog id="tier-dialog" aria-labelledby="tier-title" aria-describedby="tier-hint">
    <div class="dialog-heading">
      <div><h2 id="tier-title"></h2><p id="tier-hint" data-i18n="enhancements.smartRouting.prompt.hint"></p></div>
      <button type="button" id="tier-close" class="icon-button" data-i18n-aria-label="common.close"><span data-icon="close"></span></button>
    </div>
    <div class="dialog-body">
      <textarea id="tier-prompt" aria-labelledby="tier-title" aria-describedby="tier-hint" autofocus></textarea>
    </div>
    <footer>
      <button type="button" class="button" id="tier-reset" data-i18n="enhancements.smartRouting.prompt.reset"></button>
      <button type="button" class="button secondary" id="tier-cancel" data-i18n="common.cancel"></button>
      <button type="button" class="button primary" id="tier-save" data-i18n="enhancements.smartRouting.prompt.save"></button>
    </footer>
  </dialog>`;
