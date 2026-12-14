// 已安装版本缺少策略字段时，沿用智能模式并尊重原有总开关。
export const triggerMode = settings => settings.interactiveUIMode ?? 'smart';

// 启动器和提交管线共用默认值，保留用户明确关闭的选择。
export const htmlWritesEnabled = settings => settings.interactiveUIAllowHTML ?? true;

// 只在切档时保存上一档的截止时间，桌面、网页和重启后的会话共用同一份配置。
export function changeTriggerMode(settings, mode) {
  const previous = triggerMode(settings);
  if (previous === mode) return;
  settings.interactiveUIModeHistory ??= [];
  settings.interactiveUIModeHistory.push({ until: Date.now(), mode: previous });
  settings.interactiveUIMode = mode;
}

// Codex 的 UUIDv7 会话 ID 前 48 位是创建时间。新建请求还没有正式 ID 时用当前档位。
export function threadMode(settings, threadId) {
  if (!threadId) return triggerMode(settings);
  const id = threadId.toLowerCase();
  const migrated = settings.interactiveUILegacyModes?.[id];
  if (migrated) return migrated;
  const timestamp = /^([a-f\d]{8})-([a-f\d]{4})-7/.exec(id);
  if (!timestamp) return triggerMode(settings);
  const created = parseInt(timestamp[1] + timestamp[2], 16);
  return settings.interactiveUIModeHistory?.find(entry => created < entry.until)?.mode ?? triggerMode(settings);
}
