import { $, element } from './dom.js';
import { icon } from './icons.js';
import { invoke } from './api.js';
import { state } from './state.js';
import { locale, t } from './i18n.js';

// 日志视图仅在内容变化时更新，导出使用点击时的快照。
export function createLogs(notice) {
  let logsKey = '';
  // 导出点击时页面显示的日志，保存对话框打开期间的新消息留给下次导出。
  $('export-logs').onclick = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const lines = state.logs.map(
        (log) => `[${new Date(log.time * 1000).toLocaleString(locale())}] ${log.message}`
      );
      if (
        await invoke('export_logs', { contents: [t('launcher.logs.title'), ...lines, ''].join('\n') })
      )
        notice(t('launcher.logs.exported'));
    } catch (error) {
      notice(String(error), true);
    } finally {
      button.disabled = false;
    }
  };
  return {
    render(value) {
      const nextLogs = JSON.stringify([locale(), value.logs]);
      if (nextLogs !== logsKey) {
        logsKey = nextLogs;
        const list = $('log-list');
        list.replaceChildren();
        if (!value.logs.length) {
          const empty = element('div', 'empty-state');
          empty.append(
            icon('logs', 26),
            element('strong', '', t('launcher.logs.empty')),
            element('p', '', t('launcher.logs.emptyHint'))
          );
          list.append(empty);
        }
        for (const log of [...value.logs].reverse()) {
          const row = element('div', 'log-row');
          row.append(
            element('time', '', new Date(log.time * 1000).toLocaleTimeString(locale())),
            element('span', '', log.message)
          );
          list.append(row);
        }
      }
    }
  };
}
