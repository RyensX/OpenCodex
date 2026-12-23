import { createTransport } from './analytics/transport.mjs';
import { createDaily, watchDay } from './shared/daily.mjs';
import { trackApplication } from './trackers/application.mjs';
import { trackConnections } from './trackers/connections.mjs';
import { trackEnhancements } from './trackers/enhancements.mjs';
import { trackInstances } from './trackers/instances.mjs';
import { trackSentMessages } from './trackers/messages.mjs';
import { trackUpgrades } from './trackers/upgrades.mjs';

// 启动器级状态跨开关复用，快照基线和订阅随每次启用重建。
export function createUsage(id) {
  const transport = createTransport();
  const { emit, dispatch } = transport;
  const application = trackApplication(emit);
  const upgrades = trackUpgrades(emit);
  const message = trackSentMessages(emit);
  let session, enabled = false;

  function stop() {
    session?.dispose();
    session = undefined;
    transport.stop();
  }

  function enable(next) {
    if (enabled === next) return;
    enabled = next;
    if (!enabled) return stop();
    transport.start(application.clientId, version => {
      application.launch();
      upgrades.launch(version);
    }, stop);
    session = observeSession(id, transport);
  }

  return {
    enable, stop,
    snapshot: value => session?.snapshot(value),
    active(clientType) {
      if (session) application.active(clientType, session.onceToday);
    },
    message: payload => dispatch(() => message(payload)),
    releasePrompt: payload => dispatch(() => upgrades.prompt(payload))
  };
}

function observeSession(id, { emit, dispatch }) {
  const onceToday = createDaily(dispatch);
  const enhancements = trackEnhancements(id, emit, onceToday);
  const instances = trackInstances(emit, onceToday);
  const connections = trackConnections(emit);
  const stopClock = watchDay(() => {
    enhancements.daily();
    instances.daily();
  });
  let disposed = false;
  const unlisten = window.__TAURI__.event.listen('instances-changed', ({ payload }) => {
    if (disposed) return;
    instances.updateRuntimes(payload.runtimes);
    connections(payload.runtimes);
  });

  return {
    onceToday,
    snapshot({ config, runtimes }) {
      enhancements.update(config.settings.enhancements);
      instances.update(config.instances, runtimes);
    },
    dispose() {
      disposed = true;
      stopClock();
      unlisten.then(remove => remove());
    }
  };
}
