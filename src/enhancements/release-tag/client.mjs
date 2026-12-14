// 桌面端通过原始消息通道调用系统浏览器。
export default function releaseClient({ send }) {
  return {
    provides: {
      openRelease(url, version) {
        send({ type: 'open-in-browser', url, useExternalBrowser: true });
        globalThis.__ocReleaseOpened(version);
      }
    }
  };
}
