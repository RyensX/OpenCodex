function copyProjectPath(path) {
  if (window.isSecureContext) return navigator.clipboard.writeText(path);
  // 局域网 HTTP 页面通过当前菜单点击触发浏览器的复制命令。
  function copy(event) {
    event.clipboardData.setData('text/plain', path);
    event.preventDefault();
  }
  document.addEventListener('copy', copy, true);
  try {
    document.execCommand('copy');
  } finally {
    document.removeEventListener('copy', copy, true);
  }
}

export default function create() {
  return { provides: { copyProjectPath } };
}
