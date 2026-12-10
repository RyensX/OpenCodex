// 依据宿主路径识别 Windows；网页可能运行在另一种操作系统上。
export function projectRootLength(cwd, root) {
  if (!cwd || !root) return -1;
  if (/^(?:[a-z]:[\\/]|\\\\)/i.test(root)) {
    root = root.replaceAll('\\', '/').toLowerCase();
    cwd = cwd.replaceAll('\\', '/').toLowerCase();
  }
  const base = root.replace(/\/$/, '');
  return cwd === root || cwd === base || cwd.startsWith(base + '/') ? base.length : -1;
}
