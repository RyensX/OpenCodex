import { moduleCache } from '../../bridge/desktop-adapter.mjs';

// 使用页面已经加载的 React 和渲染器，确保原生组件的 hooks 属于同一运行时。
export async function renderer() {
  for (const script of document.scripts) {
    if (script.type !== 'module' || !script.src || new URL(script.src).host !== location.host) continue;
    const cache = moduleCache(await import(script.src));
    if (!cache) continue;
    let createElement, createRoot;
    for (const record of Object.values(cache)) {
      const api = record?.exports;
      if (typeof api?.createElement === 'function' && api.useContext) createElement = api.createElement;
      if (typeof api?.createRoot === 'function') createRoot = api.createRoot;
      if (createElement && createRoot) return { createElement, createRoot };
    }
  }
}

// 只传递已有的 Context 值，不重建输入框或执行它的业务组件。
export function indicatorTemplate(fiber) {
  const providers = new Map();
  for (let parent = fiber.return; parent; parent = parent.return) {
    const type = parent.type;
    if (type && type.Provider === type && !providers.has(type) && Object.hasOwn(parent.memoizedProps, 'value')) {
      providers.set(type, parent.memoizedProps.value);
    }
  }
  return { type: fiber.elementType, providers };
}

export function mountRing({ title, threadId, list }, { createElement, createRoot }, template) {
  const slot = document.createElement('span');
  slot.dataset.ocAgentContext = '';
  slot.style.cssText = 'display:inline-flex;vertical-align:middle;margin-inline-start:7px;-webkit-app-region:no-drag';
  // 浮层在捕获阶段接收点击，阻止事件继续冒泡到列表行的打开详情操作。
  if (list) slot.addEventListener('click', event => event.stopPropagation());
  title.append(slot);
  const root = createRoot(slot);
  let previous;
  return {
    slot,
    render({ usedTokens, contextWindow }) {
      if (previous?.usedTokens === usedTokens && previous.contextWindow === contextWindow) return;
      const contextUsage = {
        usedTokens, contextWindow, percent: usedTokens / contextWindow * 100,
        remainingTokens: contextWindow - usedTokens
      };
      // 在原生环自身标明所属线程，避免侧栏继承主会话路由。
      let element = createElement(template.type, { contextUsage, conversationId: threadId, hostId: 'local' });
      for (const [provider, value] of template.providers) {
        element = createElement(provider, { value }, element);
      }
      root.render(element);
      previous = contextUsage;
    },
    dispose() {
      root.unmount();
      slot.remove();
    }
  };
}
