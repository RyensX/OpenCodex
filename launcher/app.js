import { icon, decorateIcons } from './icons.js';
import { $ } from './dom.js';
import { invoke, createActions } from './api.js';
import { busy, pending, applySnapshot, createPolling } from './state.js';
import { createLauncher } from '../src/enhancements/launcher.mjs';
import { connectEnhancements } from './enhancements.js';
import { createSettings } from './settings.js';
import { createInstances } from './instances.js';
import { createLogs } from './logs.js';
import { locale, localize, setLocale, t } from './i18n.js';

// 页面入口只装配视图、导航与系统窗口交互。
const titles = {
  instances: 'launcher.navigation.instances',
  enhancements: 'launcher.navigation.enhancements',
  logs: 'launcher.navigation.logs',
  settings: 'launcher.navigation.settings'
};
let page = 'instances';
// 主窗口的设置扩展和跨实例请求使用同一个插件实例。
const enhancements = createLauncher({ increment: key => invoke('increment_counter', { key }) });
const act = createActions({ render, notice });
const settings = createSettings({ act, render, notice, enhancements });
decorateIcons();
const instances = createInstances({ act, render, notice });
const logs = createLogs(notice);
function notice(message, failed = false) {
  const node = $('instance-dialog').open && failed ? $('dialog-error') : $('notice');
  node.textContent = message;
  node.hidden = !message;
  node.classList.toggle('error', failed);
}
function tickTimes() {
  instances.tickTimes(page);
}
function renderLanguage() {
  document.documentElement.lang = locale();
  localize(document);
  for (const nav of document.querySelectorAll('[data-page]')) {
    nav.title = t(titles[nav.dataset.page]);
    nav.setAttribute('aria-label', nav.title);
  }
  $('crumb').textContent = t(titles[page]);
}
function render(value) {
  if (!applySnapshot(value)) return;
  // 后端快照携带生效语言，先更新文案，再渲染依赖语言的动态视图。
  if (locale() !== value.config.locale) {
    setLocale(value.config.locale);
    renderLanguage();
  }
  enhancements.update(value.config.settings);
  instances.render(value);
  tickTimes();
  settings.render(value);
  logs.render(value);
  for (const node of document.querySelectorAll('form button:not([type="button"]),#add'))
    node.disabled = busy || pending.size > 0;
}
for (const nav of document.querySelectorAll('[data-page]')) {
  nav.onclick = () => {
    page = nav.dataset.page;
    for (const node of document.querySelectorAll('.page')) node.hidden = node.id !== page;
    for (const node of document.querySelectorAll('[data-page]'))
      node.classList.toggle('active', node === nav);
    $('crumb').textContent = t(titles[page]);
    $('header-state').hidden = page !== 'instances';
    $('add').hidden = page !== 'instances';
    $('export-logs').hidden = page !== 'logs';
    notice('');
    if (page === 'enhancements') settings.show();
  };
}
renderLanguage();
function applyTheme() {
  const dark = localStorage.getItem('oc.theme') === 'dark';
  document.body.classList.toggle('dark', dark);
  $('theme').replaceChildren(icon(dark ? 'moon' : 'sun'));
}
$('theme').onclick = () => {
  localStorage.setItem('oc.theme', document.body.classList.contains('dark') ? 'light' : 'dark');
  applyTheme();
};
applyTheme();
$('source-code').onclick = () => act('open-source');
// 设置入口和关于卡片共用更新状态，版本按钮也据此选择发布页。
let updateAvailable = false;
$('open-releases').onclick = () => act('open-releases', { latest: updateAvailable });

// 启动和重新聚焦时检查更新，持续运行期间每隔 24 小时再检查一次。
let checkingRelease = false;
async function checkRelease() {
  if (checkingRelease) return;
  checkingRelease = true;
  try {
    updateAvailable = await invoke('check_release');
    for (const tag of document.querySelectorAll('.update-tag')) tag.hidden = !updateAvailable;
  } catch (error) {
    console.warn('OpenCodex release check:', error);
  } finally {
    checkingRelease = false;
  }
}
void checkRelease();
window.addEventListener('focus', checkRelease);
window.setInterval(checkRelease, 24 * 60 * 60 * 1000);
const syncForeground = createPolling({ invoke, render, renderInstances: instances.render, notice, tickTimes });
// 测试版的提交号仅用于展示，更新检查仍使用应用包版本。
window.__TAURI__.app
  .getVersion()
  .then((version) => {
    const commit = import.meta.previewCommit;
    $('app-version').textContent = commit ? `v${version}-${commit}` : `v${version}`;
  })
  .catch((error) => notice(String(error), true));
try {
  await connectEnhancements(enhancements, notice);
  render(await invoke('status'));
  syncForeground(true);
} catch (error) {
  notice(t('launcher.errors.initialConnection', { error: String(error) }), true);
}

// 标题栏只在非交互区域发起原生拖动；命令权限由 main capability 明确授权。
document.addEventListener('mousedown', (event) => {
  if (
    event.button !== 0 ||
    !event.target.closest('[data-window-drag]') ||
    event.target.closest('button,input,select,textarea,a,summary')
  )
    return;
  event.preventDefault();
  void window.__TAURI__.window
    .getCurrentWindow()
    .startDragging()
    .catch((error) => notice(String(error), true));
});
