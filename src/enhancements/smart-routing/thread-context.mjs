import { currentThreadId, isUsageId } from '../shared/threads.mjs';

// 地址栏可能把冒号编码。保留完整临时 ID，与 startConversation 的 clientThreadId 对齐。
function draftKey(value) {
  const id = value?.match(/(?:^|:)client-new-thread(?::|%3A)([^/]+)$/i)?.[1];
  return id && 'client-new-thread:' + id;
}

// null 只表示没有临时 ID 的新建页，undefined 表示当前会话尚未识别。
export function routingThreadId() {
  const path = location.pathname;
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
  const row = document.querySelector('[data-app-action-sidebar-thread-active="true"]');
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
