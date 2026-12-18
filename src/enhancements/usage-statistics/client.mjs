import { trackInteraction } from './interaction.mjs';

// 桌面端通过现有增强功能通道通知启动器。
export default function usageClient({ id, launcher }) {
  return trackInteraction(id, () => launcher.notify('active'));
}
