// 地址栏只展示正式会话 ID，草稿和其他页面沿用内部路由。
function conversationUrl(path) {
  const id = path.match(/^\/(?:local|thread|conversation)\/([\w-]+)$/)?.[1];
  return id && '/c/' + id;
}

export function windowUrl(path) {
  return conversationUrl(path) || '/?oc_path=' + encodeURIComponent(path);
}

export function browserRoutes(emit) {
  const valid = path => typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && !path.includes('\\');
  const url = new URL(location.href);
  const supplied = url.searchParams.get('oc_path');
  function readPath() {
    const saved = window.history?.state?.ocRoute;
    const id = location.pathname.match(/^\/c\/([\w-]+)$/)?.[1];
    if (id) return valid(saved) && conversationUrl(saved) === location.pathname ? saved : '/local/' + id;
    return valid(saved) ? saved : '/';
  }

  let current = valid(supplied) ? supplied : readPath();
  // 会话直链由客户端原生启动路由处理，旧链接和其他页面仍通过 ready 恢复。
  const nativeStart = !supplied && url.pathname === conversationUrl(current);
  let expected = current === '/' || nativeStart ? null : current;
  function sync(path, push) {
    const address = new URL(location.href);
    address.searchParams.delete('oc_path');
    address.pathname = conversationUrl(path) || '/';
    const state = { ...history.state, ocRoute: path };
    if (push && address.href !== location.href) history.pushState(state, '', address);
    else history.replaceState(state, '', address);
  }
  if (supplied) sync(current, false);

  function navigate(path) {
    emit({ type: 'navigate-to-route', path });
  }
  function onPopState() {
    const path = readPath();
    if (path === current) return;
    current = expected = path;
    navigate(path);
  }
  window.addEventListener('popstate', onPopState);
  return {
    ready() {
      if (expected) queueMicrotask(() => { if (expected) navigate(expected); });
    },
    route(path) {
      // 恢复期间忽略启动首页的回报，避免覆盖目标会话或产生重复历史记录。
      if (!valid(path)) return;
      if (expected && expected !== path) {
        const target = conversationUrl(expected);
        if (!target || target !== conversationUrl(path)) return;
      }
      expected = null;
      if (path === current) return;
      current = path;
      sync(path, true);
    },
    dispose() { window.removeEventListener('popstate', onPopState); }
  };
}
