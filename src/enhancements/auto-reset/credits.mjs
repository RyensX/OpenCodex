const creditsPath = '/wham/rate-limit-reset-credits';

// 只在客户端定位官方服务，启动器仅接收候选卡 ID。
export function resetCredits(objects, remember) {
  const service = objects.find(value => {
    try {
      return Object.hasOwn(value, 'CodexRequest') &&
        typeof value.CodexRequest?.safeGet === 'function' &&
        typeof value.CodexRequest.safePost === 'function';
    } catch { return false; }
  })?.CodexRequest;

  // 保留服务本身，避免连带持有整个模块。
  if (service) remember?.({ CodexRequest: service });
  function eligible(expires, cutoff, now = Date.now()) {
    return now < expires && expires <= cutoff;
  }

  return {
    async list(cutoff) {
      const { credits } = await service.safeGet(creditsPath);
      const now = Date.now();
      return credits.filter(card => card.status === 'available' && card.id)
        .map(({ id, expires_at }) => ({ id, expires: Date.parse(expires_at) }))
        .filter(card => eligible(card.expires, cutoff, now))
        .sort((a, b) => a.expires - b.expires);
    },
    consume(card, cutoff, requestId) {
      // 跨实例协调期间卡可能到期，发起请求前只比较本地时间。
      if (!eligible(card.expires, cutoff)) return null;
      return service.safePost(creditsPath + '/consume', {
        requestBody: { credit_id: card.id, redeem_request_id: requestId }
      });
    }
  };
}
