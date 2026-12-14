import styles from './styles.mjs';

// 宿主会重新写入占位高度，也可能将组件移到新的锚点。只让本地组件按内容撑开。
export const frameLayout = `
  [data-visualization-frame-anchor]:has(iframe[data-oc-fragment]) {
    height: auto !important;
    min-height: 0 !important;
  }
`;

const sessions = new WeakMap();

// 绑定标识随元素保留，切换会话时同一个元素可能加载全新的隔离文档。
function attach(frame) {
  const session = { token: crypto.randomUUID(), port: null };
  sessions.set(frame, session);
  // 使用查询参数，重新绑定同一元素时也会加载新文档并触发 load。
  frame.src = '/oc/fragment-frame?mount=' + session.token;
  return () => {
    session.port?.close();
    sessions.delete(frame);
  };
}

function mount(frame, fragment) {
  const session = sessions.get(frame);
  if (!session) return;
  session.port?.close();
  const { port1, port2 } = new MessageChannel();
  session.port = port1;
  // 不透明来源只能用 * 发送握手。隔离页确认标识后才通过专属端口接收内容。
  port1.onmessage = ({ data }) => {
    if (session.port !== port1 || data !== session.token) return;
    port1.onmessage = ({ data: height }) => {
      // 隐藏期间的零高度不应覆盖上一次可见时的尺寸。
      if (session.port === port1 && Number.isFinite(height) && height > 0) {
        frame.style.height = Math.min(10000, Math.ceil(height)) + 'px';
      }
    };
    port1.postMessage({ fragment, styles, theme: getComputedStyle(frame).colorScheme });
  };
  frame.contentWindow.postMessage('oc-fragment-connect', '*', [port2]);
}

export function inlineVisualization({ visualizationSource, fragment, title, sandboxId, fragmentData }) {
  if (visualizationSource !== 'chat_inline' || typeof fragment !== 'string') return;
  return ['iframe', {
    ref: attach,
    'data-oc-fragment': '',
    sandbox: 'allow-scripts',
    referrerPolicy: 'no-referrer',
    title,
    style: { display: 'block', width: '100%', border: 0 },
    onLoad: event => mount(event.currentTarget, fragment)
  }, sandboxId + ':' + (fragmentData?.revision ?? '')];
}
