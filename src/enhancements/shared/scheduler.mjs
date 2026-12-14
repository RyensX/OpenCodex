// 桌面心跳驱动逻辑定时器。最小堆按到期时间排序，空闲心跳只读堆顶。
export function createScheduler() {
  const heap = [];
  const tasks = new Map();
  let sequence = 0;

  function swap(a, b) {
    [heap[a], heap[b]] = [heap[b], heap[a]];
    heap[a].index = a;
    heap[b].index = b;
  }

  // 插入、删除或更新到期时间后，只调整受影响的路径。
  function adjust(index) {
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (heap[parent].due <= heap[index].due) break;
      swap(parent, index);
      index = parent;
    }
    while (index * 2 + 1 < heap.length) {
      let child = index * 2 + 1;
      if (child + 1 < heap.length && heap[child + 1].due < heap[child].due) child++;
      if (heap[index].due <= heap[child].due) break;
      swap(index, child);
      index = child;
    }
  }

  function schedule(callback, delay, interval) {
    // 本轮回调新注册的即时任务留给下一次心跳。
    const due = Math.max(Date.now() + delay, (cutoff ?? -1) + 1);
    const task = { id: ++sequence, callback, due, interval, index: heap.length };
    tasks.set(task.id, task);
    heap.push(task);
    adjust(task.index);
    return task.id;
  }

  function remove(task) {
    const index = task.index;
    const last = heap.pop();
    task.index = -1;
    if (last !== task) {
      heap[index] = last;
      last.index = index;
      adjust(index);
    }
  }

  function clear(id) {
    const task = tasks.get(id);
    if (!task) return;
    tasks.delete(id);
    if (task.index !== -1) remove(task);
  }

  // 堆本身就是待执行队列，分批期间的新心跳合并到下一轮。
  let cutoff, pendingTick, channel;
  function tick() {
    const now = Date.now();
    if (cutoff !== undefined) {
      pendingTick = now;
      return;
    }
    if (!heap.length || heap[0].due > now) return;
    cutoff = now;
    channel ??= new MessageChannel();
    channel.port1.onmessage = dispatch;
    channel.port2.postMessage(null);
  }

  function run(task) {
    remove(task);
    const now = Date.now();
    if (task.interval === null) tasks.delete(task.id);
    else {
      // 沿用原定时间，排队期间错过的多个周期合并为一次。
      if (task.interval > 0) {
        const periods = Math.floor((Math.max(now, cutoff) - task.due) / task.interval) + 1;
        task.due += periods * task.interval;
      } else task.due = cutoff + 1;
      task.index = heap.length;
      heap.push(task);
      adjust(task.index);
    }
    task.callback(now);
  }

  function dispatch() {
    const end = performance.now() + 4;
    try {
      // 每次只取堆顶并立即执行，超出预算的任务留在堆中，仍可注销。
      while (heap.length && heap[0].due <= cutoff) {
        run(heap[0]);
        if (performance.now() >= end) return;
      }
      cutoff = pendingTick;
      pendingTick = undefined;
    } finally {
      // 让浏览器有机会处理渲染和输入后再继续。
      if (cutoff !== undefined) channel.port2.postMessage(null);
    }
  }

  return {
    setTimeout(callback, delay) {
      return schedule(callback, delay, null);
    },
    setInterval(callback, interval, { immediate = false } = {}) {
      return schedule(callback, immediate ? 0 : interval, interval);
    },
    // 周期任务在调用回调前已推进到下次计划时间，查询不改变调度。
    nextDue(id) {
      return tasks.get(id)?.due;
    },
    clear,
    tick,
    dispose() {
      channel?.port1.close();
      channel?.port2.close();
      cutoff = pendingTick = undefined;
      tasks.clear();
      heap.length = 0;
    }
  };
}
