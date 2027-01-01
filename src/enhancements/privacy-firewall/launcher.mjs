import { firewallSettings } from './settings.mjs';

// 计数由宿主持久化，生效状态只跟随当前挂载，断开后立即移除。
export default function privacyLauncher({ id, increment }) {
  const states = new Map();
  return {
    methods: {
      blocked: () => increment(id),
      status(installed, owner) {
        states.set(owner, installed);
      }
    },
    disconnect(owner) {
      states.delete(owner);
    },
    update(settings) {
      if (!settings.enhancements[id]) states.clear();
    },
    mountSettings: import.meta.headless ? undefined :
      context => firewallSettings(context, id, states)
  };
}
