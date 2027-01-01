// 同一桌面窗口只保留一个授权订阅。借用现有回调，让桌面和网页共用官方的信任判断。
function consentSlot(core) {
  for (const entry of Object.values(core.exports)) {
    const hook = entry?.hook;
    const direct = typeof hook?.target === 'function';
    const slot = direct ? hook : hook?.payload;
    const key = direct ? 'target' : 'value';
    const fn = slot?.[key];
    if (typeof fn !== 'function') continue;
    // 有服务来源时直接识别订阅，旧版回调通过官方弹窗的具名导出识别。
    if (entry.messageOrigin?.service === 'projectFolderConsent' ||
        Function.prototype.toString.call(fn).includes('ProjectFolderConsentDialog'))
      return { slot, key, fn };
  }
}

// 授权只匹配原始目录。宿主在发送添加结果时可能已将 Windows 路径转换为 WSL 路径。
function resultPath(path) {
  const native = path.startsWith('/') ? path : path.replaceAll('\\', '/');
  return native.replace(/^([a-z]):\//i, (_, drive) => '/mnt/' + drive.toLowerCase() + '/')
    .replace(/^\/\/(?:wsl\$|wsl\.localhost)\/[^/]+\//i, '/').replace(/\/$/, '');
}

export function projectRequests(core) {
  let pending = Promise.resolve(), adding;

  // 宿主授权和添加结果都不带网页 ID。串行提交，路径匹配时才交给发起页。
  function run(peer, roots, submit) {
    const result = pending.then(async () => {
      if (peer.ended) return;
      const consent = consentSlot(core);
      if (!consent) return submit();
      const paths = new Set(roots);
      const confirm = data => {
        if (data.hostName != null || !data.folders?.every(path => paths.has(path)))
          return consent.fn(data);
        if (peer.ended) return false;
        return peer.projectConsent ? peer.projectConsent(data) : consent.fn(data);
      };
      consent.slot[consent.key] = confirm;
      try {
        return await submit();
      } finally {
        if (consent.slot[consent.key] === confirm) consent.slot[consent.key] = consent.fn;
      }
    });
    pending = result.catch(() => {});
    return result;
  }

  return {
    createLocal(peer, service, options) {
      // 默认目录由宿主生成，沿用桌面端原有的确认流程。
      const submit = () => service.createLocal(options);
      return options.sources?.length ? run(peer, options.sources, submit) : submit();
    },
    addRoot(peer, workspace, options) {
      return run(peer, [options.root], async () => {
        // 只有 addRoot 通过窗口通知返回项目 ID，表单创建直接使用 createLocal 的结果。
        adding = { root: options.root };
        try {
          await workspace.addRoot({ ...options, openInNewChat: false });
          return adding.result;
        } finally {
          adding = undefined;
        }
      });
    },
    added(value) {
      if (!adding || resultPath(adding.root) !== resultPath(value.root)) return false;
      adding.result = value;
      return true;
    }
  };
}
