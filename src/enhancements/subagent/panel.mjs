import { isUsageId } from '../shared/threads.mjs';

// React 复用节点时，以当前 DOM 已提交的 props 选择对应组件树。
function currentFiber(node) {
  const keys = Object.keys(node);
  const fiber = node[keys.find(key => key.startsWith('__reactFiber$'))];
  const props = node[keys.find(key => key.startsWith('__reactProps$'))];
  return props && fiber?.alternate?.memoizedProps === props ? fiber.alternate : fiber;
}

// 列表按钮和详情返回按钮都从原生组件取得名称与线程 ID，避免同名任务串用数据。
function targetOf(button) {
  for (let fiber = currentFiber(button)?.return; fiber; fiber = fiber.return) {
    const props = fiber.memoizedProps;
    const agent = props?.trailing?.props?.subagent;
    if (props?.action?.type === 'select' && isUsageId(agent?.conversationId)) {
      const title = [...button.querySelectorAll('span')].find(node =>
        currentFiber(node)?.memoizedProps?.children === props.label);
      if (title) return { title, threadId: agent.conversationId, status: agent.status, list: true };
    }
    if (props?.backAriaLabel && isUsageId(props.seed) && typeof props.onBack === 'function') {
      const title = [...button.parentElement.children].find(node =>
        currentFiber(node)?.memoizedProps?.children === props.label);
      if (title) return { title, threadId: props.seed };
    }
    if (!button.hasAttribute('aria-label') && fiber.stateNode === button.parentElement) break;
  }
}

export function panelTargets() {
  const targets = new Map();
  for (const button of document.querySelectorAll('[data-app-shell-tab-panel-controller="right"] button')) {
    const target = targetOf(button);
    if (target) targets.set(target.title, target);
  }
  return targets;
}

export function composerIndicator() {
  // 直接取得输入框正在使用的组件类型，同时兼容增强后变为 button 的图标。
  for (const node of document.querySelectorAll('span.icon-xs[aria-label]')) {
    if (node.closest('[data-oc-agent-context]')) continue;
    for (let fiber = currentFiber(node); fiber; fiber = fiber.return) {
      if (fiber.memoizedProps?.contextUsage?.contextWindow > 0) return fiber;
    }
  }
}
