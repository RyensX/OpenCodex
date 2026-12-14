import { releaseView } from './view.mjs';

// 仅在当前挂载中隐藏已点击的版本，新版本到达时恢复显示。
export default function releaseTag({ settings, openRelease }) {
  let version = settings.pendingRelease;
  let opened;
  const view = releaseView(url => {
    opened = version;
    openRelease(url, opened);
  });
  return {
    update(next) {
      version = next.pendingRelease;
    },
    render() {
      view.render(version === opened ? undefined : version);
    },
    dispose: view.dispose
  };
}
