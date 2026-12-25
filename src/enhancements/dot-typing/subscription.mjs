export function subscribeTyping(getStore, scheduler, { accountId, userId, roomId }, notify) {
  let retry, remove;
  function onUpdate(event) {
    if (event.type === 'typing-reset' || (event.type === 'typing' && event.roomId === roomId))
      notify(event);
  }
  // 房间可能先于桌面缓存就绪，只借用当前账号已经建立的连接。
  function attach() {
    for (const family of getStore()?.families ?? []) {
      const cache = family.get(undefined)?.value?.cache;
      if (!cache?.stop || cache.accountId !== accountId || cache.userId !== userId ||
          typeof cache.waitForSubscription !== 'function') continue;
      remove = cache.subscribe({ onUpdate });
      return;
    }
    retry = scheduler.setTimeout(attach, 2000);
  }
  attach();
  return () => {
    scheduler.clear(retry);
    remove?.();
  };
}
