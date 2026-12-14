// 处理中记录按挂载和请求标识归属，只有成功的卡占用 LRU 容量。
export function cardDeduplication(capacity) {
  const completed = new Set();
  const pending = new Map();

  function touch(id) {
    completed.delete(id);
    completed.add(id);
    if (completed.size > capacity) completed.delete(completed.values().next().value);
  }

  return {
    // 选择与占用在同一同步调用中完成，避免多个实例用到同一张卡。
    take({ ids, token }, owner) {
      const available = [];
      let busy = false;
      for (const id of ids) {
        if (completed.has(id)) touch(id);
        else if (pending.has(id)) busy = true;
        else available.push(id);
      }
      const id = available[0];
      if (id != null) pending.set(id, { owner, token });
      return { id, busy, remaining: available.slice(1) };
    },
    finish({ token, success }, owner) {
      for (const [id, request] of pending) {
        if (request.owner !== owner || request.token !== token) continue;
        pending.delete(id);
        if (success) touch(id);
        return success;
      }
      return false;
    },
    disconnect(owner) {
      for (const [id, request] of pending) {
        if (request.owner === owner) pending.delete(id);
      }
    }
  };
}
