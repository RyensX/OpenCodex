// 为每个网页创建窗口服务适配，资源仍登记到所属 peer 的清理列表。
export function adaptServices(services, { Target, Ticket, ui, client, peer, panels, projects, subscribeOrder, subscribeWeb }) {
  // 插件只处理订阅内容，RPC 回调引用和断开清理由桥接层统一管理。
  class EnhancementEvents extends Target {
    subscribe(id, params, listener) {
      const callback = listener.dup();
      const remove = subscribeWeb(id, params, event => callback(event)[Symbol.dispose]());
      const ticket = new Ticket(() => {
        remove?.();
        callback[Symbol.dispose]();
      });
      callback.onRpcBroken(() => ticket.unsubscribe());
      return ticket;
    }
  }
  if (subscribeWeb) services.openCodexEvents = new EnhancementEvents();
  const replace = (name, implementation, forward = true) => {
    const backend = services[name];
    if (!backend) return;
    services[name] = forward
      ? new Proxy(implementation, {
          get: (object, key, receiver) =>
            key in object || typeof key === 'symbol'
              ? Reflect.get(object, key, receiver)
              : backend[key]
        })
      : implementation;
  };
  const startup = services.startup;
  class Startup extends Target {
    whenReady() {}
    reach() {}
    isSentryEnabled() {
      return startup.isSentryEnabled();
    }
  }
  class Title extends Target {
    setTitle() {}
  }
  class Navigation extends Target {
    setHistorySwipeNavigationState() {}
    setPageWindowPath(path) {
      void ui(client, 'route', { path }).catch(() => {});
    }
    setPageConnectorOAuthStates() {}
    setChatGptConversationsAvailable() {}
    setDevToolsInsetBackgroundColor() {}
    subscribeWindowPosition() {
      return new Ticket();
    }
    subscribeDevToolsFirstOpened() {}
    unsubscribeDevToolsFirstOpened() {}
    focusCallingWindow() {}
    navigateInOwnerWindow(value) {
      return ui(client, 'navigate', value);
    }
  }
  class Actions extends Target {
    runInPrimaryWindow(request) {
      return peer.remote.services.appActions.run(request);
    }
    enqueueForThreadInPrimaryWindow(request) {
      return peer.remote.services.appActions.enqueueForThread(request);
    }
  }
  replace('startup', new Startup(), false);
  replace('windowTitle', new Title(), false);
  replace('windowNavigation', new Navigation());
  replace('appActions', new Actions());
  // 复用原生订阅观察标签存档。官方写入接口仍由服务代理直接转发。
  const state = services.applicationState;
  const tabs = panels?.archive;
  if ((subscribeOrder || tabs) && state) {
    class ApplicationState extends Target {
      async subscribePersistedAtoms(listener, ...options) {
        const callback = listener.dup();
        let subscription, removeOrder;
        const ticket = new Ticket(() => {
          removeOrder?.();
          subscription?.[Symbol.dispose]();
          callback[Symbol.dispose]();
        });
        const notify = (...values) => {
          const call = callback(...values);
          call?.[Symbol.dispose]?.();
        };
        try {
          subscription = await state.subscribePersistedAtoms((message, ...extra) => {
            tabs?.observe(message);
            notify(message, ...extra);
            // 完整同步会覆盖页面已有顺序，重新发送当前的排序结果。
            if (subscribeOrder && message?.state) {
              removeOrder?.();
              removeOrder = subscribeOrder(notify);
            }
          }, ...options);
          callback.onRpcBroken(() => ticket.unsubscribe());
          return ticket;
        } catch (error) {
          ticket.unsubscribe();
          throw error;
        }
      }
    }
    replace('applicationState', new ApplicationState());
  }
  const owners = new Map(),
    watchers = new Set();
  const ownerKey = (value) =>
    JSON.stringify([value.accountId, value.hostId, value.threadId, value.clientThreadId]);
  const publish = () => {
    for (const watcher of watchers)
      Promise.resolve(
        watcher.callback(
          [...owners.values()]
            .map((item) => item.owner)
            .filter((item) => item.accountId == null || item.accountId === watcher.account)
        )
      ).catch(() => watcher.ticket.unsubscribe());
  };
  // 框架同步使用独立的 RPC 服务，避免占用官方 contentTabs 方法名。
  let panel;
  class SharedPanels extends Target {
    async save(changed, ...args) {
      const [key, value] = args;
      if (!tabs.accepts(args)) return state.updatePersistedAtom(...args);
      await tabs.ready;
      if (peer.ended) return;
      if (changed && panel?.atom === key && panels.owns(key) && value != null) return;
      return tabs.save(key, value, changed, next => {
        args[1] = next;
        return state.updatePersistedAtom(...args);
      });
    }
    async subscribe(key, atom, listener) {
      await tabs.ready;
      if (peer.ended) return;
      panel?.ticket.unsubscribe();
      const callback = listener.dup();
      const link = panels.join(key, tabs.read(atom), (value, ack) => callback(value, ack)[Symbol.dispose]());
      const ticket = new Ticket(() => {
        link.leave();
        callback[Symbol.dispose]();
        if (panel?.ticket === ticket) panel = undefined;
      });
      panel = { key, atom, link, ticket };
      callback.onRpcBroken(() => ticket.unsubscribe());
      return ticket;
    }
    publish(key, value, before, sequence) {
      if (panel?.key === key) panel.link.publish(value, before, sequence);
    }
  }
  if (tabs && state && services.contentTabs) services.openCodexPanels = new SharedPanels();
  class Tabs extends Target {
    registerOwner(owner, handler) {
      const key = ownerKey(owner);
      owners.get(key)?.ticket.unsubscribe();
      const callback = handler.dup();
      const record = { owner, callback };
      record.ticket = new Ticket(() => {
        if (owners.get(key) === record) {
          owners.delete(key);
          callback[Symbol.dispose]();
          publish();
        }
      });
      owners.set(key, record);
      callback.onRpcBroken(() => record.ticket.unsubscribe());
      publish();
      return record.ticket;
    }
    subscribeOwners(account, listener) {
      const item = { account, callback: listener.dup() };
      item.ticket = new Ticket(() => {
        if (watchers.delete(item)) item.callback[Symbol.dispose]();
      });
      watchers.add(item);
      item.callback.onRpcBroken(() => item.ticket.unsubscribe());
      publish();
      return item.ticket;
    }
    async reveal(request) {
      const item = owners.get(ownerKey(request));
      return item
        ? await item.callback.reveal(request.tabId, request.sidebarPinnedContentTabId)
        : 'owner-missing';
    }
  }
  replace('contentTabs', new Tabs(), false);
  peer.cleanup.push(() => {
    panel?.ticket.unsubscribe();
    for (const watcher of [...watchers]) watcher.ticket.unsubscribe();
    for (const owner of [...owners.values()]) owner.ticket.unsubscribe();
  });
  class FolderConsent extends Target {
    subscribe(listener) {
      const callback = listener.dup();
      const ticket = new Ticket(() => {
        if (peer.projectConsent === callback) peer.projectConsent = undefined;
        callback[Symbol.dispose]();
      });
      peer.projectConsent = callback;
      callback.onRpcBroken(() => ticket.unsubscribe());
      return ticket;
    }
  }
  const workspace = services.desktopWorkspace;
  class Workspace extends Target {
    async pickRoot(options) {
      // 选目录只更新当前表单，提交时再由官方项目服务保存。
      const roots = await ui(client, 'project-directories', { allowMultiple: options?.allowMultiple });
      for (const root of roots) await peer.remote.services.desktopShell.workspacePicked({ root });
    }
    async addRoot(options = {}) {
      const [root] = options.root ? [options.root] : await ui(client, 'project-directories', {});
      const shell = peer.remote.services.desktopShell;
      if (!root) return shell.workspaceAddCanceled();
      // 由宿主判断是新增还是选中已有项目，导航留在发起网页。
      const added = await projects.addRoot(peer, workspace, { ...options, root });
      if (peer.ended) return;
      if (!added) return shell.workspaceAddCanceled();
      await shell.workspaceAdded(added);
      if (options.openInNewChat !== false)
        await shell.navigate({ path: '/', state: { focusComposerNonce: Date.now() } });
    }
  }
  const projectService = services.projects;
  class Projects extends Target {
    createLocal(options) {
      return projects.createLocal(peer, projectService, options);
    }
    editLocal() {
      throw Error('目录授权闭环暂缓验收，请在本机修改项目目录');
    }
  }
  class OAuth extends Target {
    getCallbackUrl() {
      throw Error('真实 OAuth 远程授权闭环已列入后续验收');
    }
  }
  replace('projectFolderConsent', new FolderConsent(), false);
  replace('desktopWorkspace', new Workspace());
  replace('projects', new Projects());
  replace('connectorOAuth', new OAuth(), false);
  class Attachments extends Target {
    pickFiles(options) {
      return ui(client, 'pick', options);
    }
  }
  class Files extends Target {
    selectSavePath(name) {
      return ui(client, 'save', { name });
    }
    downloadCopy(options) {
      return ui(client, 'download', options);
    }
  }
  class Projectless extends Target {
    chooseDirectory(options) {
      return ui(client, 'directory', options);
    }
  }
  class Downloads extends Target {
    chooseDownloadDirectory() {
      return ui(client, 'directory', { title: '选择宿主下载目录' });
    }
  }
  class Drag extends Target {
    prepareDrag(options) {
      return ui(client, 'prepare-drag', options);
    }
    startDrag() {
      return false;
    }
  }
  class Pages extends Target {
    whenShown() {
      return true;
    }
    openNewPage() {
      return ui(client, 'new-window', { path: '/' });
    }
  }
  class BrowserHost extends Target {
    registerWebviewHostSession() {
      return false;
    }
    registerSessionTabOpener() {
      return new Ticket();
    }
    subscribePermissionPrompts() {
      return new Ticket();
    }
    syncView() {}
    runPageCommand() {
      throw Error('远程 Electron 内嵌浏览器尚未实现，请使用浏览器标签页');
    }
  }
  class Detached extends Target {
    open() {
      return 'not-moved';
    }
    restore() {
      return 'not-moved';
    }
    close() {}
    setChrome() {}
  }
  replace('fileAttachments', new Attachments());
  replace('workspaceFiles', new Files());
  replace('projectlessWorkspace', new Projectless());
  replace('downloads', new Downloads());
  replace('fileDrags', new Drag());
  replace('pageWindows', new Pages());
  replace('browserHost', new BrowserHost());
  replace('detachedWindows', new Detached());
}
