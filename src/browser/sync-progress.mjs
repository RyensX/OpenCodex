// 一轮恢复只统计握手时的积压、宿主重绑和页面请求的首份快照。
export function createSyncProgress(render, close) {
  const snapshots = new Map();
  let replay = 0, pending = 0, completed = 0, percent = 0;
  let timer, paused = true, hasSubscriptions = false;

  function update() {
    if (paused) return;
    clearTimeout(timer);
    // 订阅恢复后页面还会追加请求。进度只前进，等最后一批回调交付后再显示 100%。
    // 纯补发按帧数计算。涉及订阅时，为页面接收完快照保留最后一步。
    const total = completed + pending + replay + (hasSubscriptions ? 1 : 0);
    const next = total ? Math.min(99, Math.floor(completed * 100 / total)) : 0;
    if (next > percent) {
      percent = next;
      render();
    }
    if (!pending && !replay) {
      timer = setTimeout(() => {
        percent = 100;
        render();
        timer = setTimeout(close, 500);
      }, 600);
    }
  }

  function track() {
    if (percent === 100) return;
    hasSubscriptions = true;
    pending++;
    clearTimeout(timer);
    return () => {
      pending--;
      completed++;
      update();
    };
  }

  function snapshot(id) {
    if (!snapshots.has(id)) snapshots.set(id, { done: track(), multipart: false });
    return snapshots.get(id);
  }

  function finishSnapshot(id) {
    const entry = snapshots.get(id);
    if (!entry) return;
    snapshots.delete(id);
    entry.done();
  }

  // 管理器返回的子服务直接走宿主端口。按回调引用关联首帧，后续实时更新不延长同步。
  function observe(value, outgoing) {
    if (percent === 100 || !Array.isArray(value)) return;
    const [op, call] = value;
    if (!outgoing && op === 'release') return finishSnapshot(call);
    if (op !== 'push' || !Array.isArray(call) || call[0] !== 'pipeline') return;
    const [, id, path, args] = call;
    const message = args?.[0];
    if (outgoing) {
      if (!Array.isArray(path) || path.at(-1) !== 'subscribe' || message?.listener?.[0] !== 'export') return;
      if (message.type !== 'conversation' && message.type !== 'thread' &&
          !(message.type === 'host' && message.field === 'recentThreads')) return;
      snapshot(message.listener[1]);
      return;
    }
    if (path?.length) return;
    // 长对话的快照分批发送，最后一次提交才会更新页面。短暂断线可能从中间一批续传。
    if (message?.type === 'reset-start' || message?.type === 'reset-part') {
      snapshot(id).multipart = true;
      return;
    }
    // 单批过大时还会再分片，内层 end 只结束这一批，外层仍需等 reset-commit。
    if (message?.transferId === 'transcript' && message.kind !== 'end') {
      snapshot(id);
      return;
    }
    if (snapshots.get(id)?.multipart && message?.type !== 'reset-commit' && message?.type !== 'reset') return;
    finishSnapshot(id);
  }

  return {
    get percent() { return percent; },
    track,
    observe,
    resume(backlog) {
      paused = false;
      replay = backlog;
      update();
    },
    replayed() {
      if (!replay) return;
      replay--;
      completed++;
      update();
    },
    pause() {
      paused = true;
      clearTimeout(timer);
    }
  };
}
