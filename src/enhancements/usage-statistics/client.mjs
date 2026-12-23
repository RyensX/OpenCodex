import { trackInteraction } from './observers/interaction.mjs';
import { trackMessages } from './observers/messages.mjs';
import { webSubmissions } from './observers/web-submissions.mjs';

// 在客户端接收本机及网页共享的真实消息通知，按挂载释放订阅。
export default function usageClient({ id, owner, objects, remember, launcher }) {
  const interaction = trackInteraction(id, () => launcher.notify('active', 'desktop'));
  const manager = objects.find(value =>
    Object.hasOwn(value, 'forHost') && Object.hasOwn(value, 'collectAppStateSnapshot'));
  if (manager) remember?.(manager);
  const messages = trackMessages(manager?.forHost.bind(manager), payload => launcher.notify('message', payload));
  const web = webSubmissions(owner, messages.submitted);
  return {
    provides: {
      usageMessages: messages,
      reportReleasePrompt: payload => launcher.notify('releasePrompt', payload)
    },
    update(settings) {
      interaction.update(settings);
      messages.enable(settings.enhancements[id]);
    },
    dispose() {
      web.dispose();
      messages.enable(false);
      interaction.dispose();
    }
  };
}
