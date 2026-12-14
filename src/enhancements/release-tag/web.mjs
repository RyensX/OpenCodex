// 在点击事件内打开新标签页，保留当前网页会话。
export default function releaseWeb({ transmit }) {
  return {
    provides: {
      openRelease(url, version) {
        window.open(url, '_blank', 'noopener,noreferrer');
        transmit({ op: 'release-opened', version });
      }
    }
  };
}
