import { createI18n } from '../i18n.mjs';

// 同一语义键对应简体中文和英文文案。
export const { t } = createI18n({
  'enhancements.release.available': ["有新版本", "Update available"],
  'enhancements.errors.connectionClosed': ["增强连接已关闭", "The enhancement connection is closed"],
  'enhancements.errors.runtimeUnloaded': ["增强运行时已卸载", "The enhancement runtime was unloaded"],
  'enhancements.errors.runtimeClosed': ["增强运行时已关闭", "The enhancement runtime is closed"],
  'enhancements.errors.messagingInterfaceMissing': ["未发现唯一的增强消息接口", "Could not identify the enhancement messaging interface"],
  'enhancements.errors.messageManagerNotReady': ["增强消息管理器尚未就绪", "The enhancement message manager is not ready"],
  'enhancements.errors.resendAfterDisconnect': ["OpenCodex 已断开，请重新发送此消息", "OpenCodex disconnected. Send this message again."],
});
