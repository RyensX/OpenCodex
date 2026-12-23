// 两端只转发当天首次真实操作，跨窗口、跨实例的去重由启动器负责。
export function trackInteraction(id, notify) {
  const events = ['pointerdown', 'keydown', 'wheel', 'touchmove'];
  let lastDay;
  function onInput(event) {
    if (!event.isTrusted) return;
    const today = new Date().toDateString();
    if (lastDay === today) return;
    notify();
    lastDay = today;
  }
  function dispose() {
    for (const type of events) document.removeEventListener(type, onInput, true);
  }
  return {
    update(settings) {
      if (!settings.enhancements[id]) return dispose();
      for (const type of events) {
        document.addEventListener(type, onInput, { capture: true, passive: true });
      }
    },
    dispose
  };
}
