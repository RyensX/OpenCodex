// 只比较正式发布的数字版本，按数值区分 3.10.0 和 3.9.0。
function newer(version, previous) {
  const release = /^\d+\.\d+\.\d+$/;
  if (!release.test(version) || !release.test(previous)) return false;
  const before = previous.split('.').map(Number);
  const after = version.split('.').map(Number);
  const index = after.findIndex((value, i) => value !== before[i]);
  return index >= 0 && after[index] > before[index];
}

export function trackUpgrades(emit) {
  let installed;
  return {
    launch(version) {
      installed = version;
      const previous = localStorage.getItem('usage.version');
      if (previous === version) return;
      // 首次采集建立基线，降级时只更新本机版本。
      localStorage.setItem('usage.version', version);
      if (!previous || !newer(version, previous)) return;
      const state = localStorage.getItem('usage.release.' + version);
      emit('version_upgraded', 'desktop', {
        previous_version: previous,
        target_version: version,
        update_shown: String(!!state),
        update_clicked: String(state === 'clicked')
      });
    },
    prompt({ version, clicked }) {
      if (!newer(version, installed)) return;
      // 启动器统一去重，跨窗口、跨实例和重启共享同一目标版本的状态。
      const key = 'usage.release.' + version;
      const state = localStorage.getItem(key);
      const params = { previous_version: installed, target_version: version };
      if (!state) {
        localStorage.setItem(key, 'shown');
        emit('update_shown', 'desktop', params);
      }
      if (clicked && state !== 'clicked') {
        localStorage.setItem(key, 'clicked');
        emit('update_clicked', 'desktop', params);
      }
    }
  };
}
