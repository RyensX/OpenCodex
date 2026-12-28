// 文件引用组件已把行列信息与 path 分开，保留路径中的冒号、百分号和井号。
export function downloadTarget({
  path,
  cwd,
  hostId,
  isDirectory,
  disabled,
  enableWorkspaceFileActions
}) {
  if (
    disabled ||
    isDirectory ||
    enableWorkspaceFileActions === false ||
    (hostId != null && hostId !== 'local')
  )
    return null;
  if (typeof path !== 'string' || !path || path === '~' || /^~[\\/]/.test(path)) return null;
  if (/^file:/i.test(path)) {
    try {
      const url = new URL(path);
      path = decodeURIComponent(url.pathname);
      if (url.hostname && url.hostname !== 'localhost')
        path = `\\\\${url.hostname}${path.replaceAll('/', '\\')}`;
      else if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
    } catch {
      return null;
    }
  }
  const absolute = (value) =>
    typeof value === 'string' &&
    (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\\\'));
  if (!absolute(path)) {
    if (/^[A-Za-z][A-Za-z\d+.-]*:/.test(path) || !absolute(cwd)) return null;
    path = cwd.replace(/[\\/]+$/, '') + (cwd.includes('\\') ? '\\' : '/') + path;
  }
  return { path, hostId: 'local' };
}

// 与官方 data-markdown-copy-text 的结构对应，用当前 DOM 校对虚拟列表中的组件引用。
function referenceText(props) {
  const { path, urlFragment, line, column, endLine, endColumn } = props;
  return (
    path +
    (urlFragment == null ? '' : `#${urlFragment}`) +
    (line == null ? '' : `:${line}`) +
    (column == null ? '' : `:${column}`) +
    (endLine == null || (endLine === line && endColumn == null)
      ? ''
      : `-${endLine}${endColumn == null ? '' : `:${endColumn}`}`)
  );
}

export function fileReference(target) {
  const element = target?.closest?.('[data-file-reference]');
  if (
    !element ||
    element.getAttribute('aria-disabled') === 'true' ||
    element.hasAttribute('data-disabled')
  )
    return null;
  // 仅处理聊天轮次中的文件引用，侧栏、差异面板和普通网页链接保持原样。
  // Dot 的独立回复可直接挂在可选中文本容器下。
  const dotMessage = element.closest('[data-dot-selectable-message]');
  if (!dotMessage && !element.closest('[data-turn-key],[data-content-search-turn-key],[data-message-id]'))
    return null;
  const text = element.getAttribute('data-markdown-copy-text');
  const keys = Object.keys(element);
  const key = keys.find((name) => name.startsWith('__reactFiber$'));
  const propsKey = keys.find((name) => name.startsWith('__reactProps$'));
  let fiber = key && element[key];
  const currentProps = propsKey && element[propsKey];
  // React 复用 DOM 时可能保留旧 Fiber；通过已提交的宿主属性选择当前分支。
  if (!currentProps) return null;
  if (fiber?.memoizedProps !== currentProps) fiber = fiber?.alternate;
  if (fiber?.memoizedProps !== currentProps) return null;
  for (; fiber; fiber = fiber.return) {
    const props = fiber.memoizedProps;
    // Dot 组件可将路径和行列放在 reference 中，主机和操作权限仍由外层提供。
    const ref = dotMessage && props?.reference?.path != null ? props.reference : props;
    if (typeof ref?.path !== 'string' || referenceText(ref) !== text) continue;
    const file = downloadTarget(ref === props ? props : { ...props, path: ref.path });
    return file ? { element, file } : null;
  }
  return null;
}
