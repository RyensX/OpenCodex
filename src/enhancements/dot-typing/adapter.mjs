export function dotTyping(subscribeClient) {
  return (subscribe, roomId) => options => {
    let direct = false, release;
    // 只有网页尚未订阅时才借用桌面通道。时间戳按网页时钟计算，和原生超时逻辑一致。
    function sync() {
      if (direct) {
        release?.();
        release = undefined;
      } else {
        release ??= subscribeClient(
          { roomId, accountId: options.accountId, userId: options.userId },
          event => options.onUpdate({ ...event, receivedAt: Date.now() })
        );
      }
    }
    const stop = subscribe({
      ...options,
      onSubscribedChange(connected) {
        direct = connected;
        sync();
        options.onSubscribedChange(connected);
      }
    });
    sync();
    return () => {
      stop();
      release?.();
    };
  };
}
