import { locale } from '../i18n.mjs';
import { t } from './i18n.mjs';

// 大小使用 1024 进制；日期格式跟随启动器，时间值按浏览器时区显示。
export function formatFileSize(size, language = locale()) {
  if (size == null || !Number.isFinite(size) || size < 0) return t('common.unknown');
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index =
    size === 0 ? 0 : Math.min(Math.floor(Math.log(size) / Math.log(1024)), units.length - 1);
  return `${new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(size / 1024 ** index)} ${units[index]}`;
}

export function formatModifiedAt(value, language = locale()) {
  if (value == null) return t('common.unknown');
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return t('common.unknown');
  return date.toLocaleString(language, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
}

// 使用文本节点展示宿主路径，保留特殊字符并允许用户选中复制。
export function appendDownloadDetails(element, file) {
  const details = document.createElement('dl');
  details.className = 'download-details';
  const fields = [
    ['path', 'browser.files.path', () => file.path],
    ['size', 'browser.files.size', () => formatFileSize(file.size)],
    ['modifiedAt', 'browser.files.modifiedAt', () => formatModifiedAt(file.modifiedAt)]
  ].map(([key, label, value]) => {
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    description.dataset.downloadField = key;
    details.append(term, description);
    return () => {
      term.textContent = t(label);
      description.textContent = value() ?? t('common.unknown');
    };
  });
  const refresh = () => fields.forEach(update => update());
  refresh();
  element.append(details);
  return refresh;
}
