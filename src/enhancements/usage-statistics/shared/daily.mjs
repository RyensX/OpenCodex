// 内存标记合并握手期间的重复快照，持久标记避免当天重启后重复统计。
export function createDaily(dispatch) {
  const recorded = new Map();
  return function onceToday(key, action) {
    const day = new Date().toDateString();
    if (recorded.get(key) === day) return;
    recorded.set(key, day);
    const storageKey = 'usage.' + key;
    if (localStorage.getItem(storageKey) === day) return;
    dispatch(() => {
      action();
      localStorage.setItem(storageKey, day);
    });
  };
}

// 托盘驻留和休眠恢复后，在日期变化时重新统计当前状态。
export function watchDay(onChange) {
  let day = new Date().toDateString();
  const timer = setInterval(() => {
    const today = new Date().toDateString();
    if (today === day) return;
    day = today;
    onChange();
  }, 60_000);
  return () => clearInterval(timer);
}
