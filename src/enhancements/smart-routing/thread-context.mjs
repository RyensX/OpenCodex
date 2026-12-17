import { currentThreadId, isUsageId } from '../shared/threads.mjs';

// 地址栏可能把冒号编码。保留完整临时 ID，与 startConversation 的 clientThreadId 对齐。
function draftKey(value) {
  const id = typeof value === 'string' && value.match(/(?:^|:)client-new-thread(?::|%3A)([^/]+)$/i)?.[1];
  return id ? 'client-new-thread:' + id : undefined;
}

// 历史会话的侧栏键可以一直是临时 ID，归档操作使用的则是同一行的正式 ID。
function rowIdentity(row) {
  const clientId = draftKey(row?.dataset.appActionSidebarThreadId);
  const threadId = row?.dataset.sidebarArchiveThreadId;
  if (isUsageId(threadId)) return { clientId, threadId: threadId.toLowerCase() };
}

// 侧栏折叠后会话行可能已卸载。沿当前输入框查找原生组件提供的会话字段，
// 只接受同一份属性中的 ID 对，避免把相邻会话或父会话的标识拼在一起。
function composerIdentity() {
  const root = [...document.querySelectorAll('[data-codex-composer-root]')]
    .find(node => node.getBoundingClientRect().width > 0);
  if (!root) return;
  const keys = Object.keys(root);
  let fiber = root[keys.find(key => key.startsWith('__reactFiber$'))];
  const current = root[keys.find(key => key.startsWith('__reactProps$'))];
  if (current && fiber?.alternate?.memoizedProps === current) fiber = fiber.alternate;
  let threadId;
  for (; fiber; fiber = fiber.return) {
    const props = fiber.memoizedProps;
    const id = props?.conversationId ?? props?.threadId;
    if (!isUsageId(id)) continue;
    threadId ??= id.toLowerCase();
    const clientId = draftKey(props.clientThreadId);
    if (clientId && threadId === id.toLowerCase()) return { clientId, threadId };
  }
  if (threadId) return { threadId };
}

// 后台提交只查询请求指定的会话，不能借用当前选中的侧栏项。
export function submittedIdentity(threadId) {
  if (!isUsageId(threadId)) return;
  const identity = rowIdentity(document.querySelector(`[data-sidebar-archive-thread-id="${threadId}"]`)) ?? composerIdentity();
  if (identity?.clientId && identity.threadId === threadId) return identity;
}

// null 只表示没有临时 ID 的新建页，undefined 表示当前会话尚未识别。
export function routingThreadId(onIdentity) {
  const path = location.pathname;
  const row = document.querySelector('[data-app-action-sidebar-thread-active="true"]');
  // 切换期间输入框可能仍属于上一会话，侧栏已选中其他草稿时不能借用它的 ID。
  const identity = row ? rowIdentity(row) : composerIdentity();
  if (identity?.clientId) onIdentity?.(identity);
  const draft = draftKey(path.match(/\/(?:local|thread|conversation)\/([^/]+)/)?.[1]);
  if (draft) return draft;
  const remote = path.match(/\/remote\/([^/]+)/)?.[1];
  if (remote) return remote;
  // 首页可能在地址栏切换之前就通过导航状态提供本次草稿的 ID。
  const home = ['/', '/index.html', '/extension/panel/new'].includes(path);
  if (home) {
    const state = globalThis.history?.state;
    const id = draftKey(state?.usr?.homeDraftClientThreadId ?? state?.homeDraftClientThreadId);
    if (id) return id;
  }
  const local = currentThreadId();
  if (local) return local;

  // 远程宿主的侧栏项可能带宿主前缀，提交接口只使用会话 ID。
  if (identity) return identity.threadId;
  const key = row?.dataset.appActionSidebarThreadId;
  const host = row?.dataset.appActionSidebarThreadHostId;
  const pending = draftKey(key);
  if (pending) return pending;
  const id = host && key?.startsWith(host + ':') ? key.slice(host.length + 1) : key?.split(':').at(-1);
  if (isUsageId(id)) return id.toLowerCase();
  if (id && host && host !== 'local') return id;
  if (!row && home) return null;
  return undefined;
}

// 旧接口省略临时 ID 时只沿用当前草稿，避免把已有会话的选择带给新任务。
export function creationDraft(clientThreadId, current) {
  return draftKey(clientThreadId) ?? draftKey(current) ?? null;
}
