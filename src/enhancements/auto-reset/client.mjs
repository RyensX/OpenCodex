const creditsPath = '/wham/rate-limit-reset-credits';

// 从已附着的桌面对象中复用官方请求服务，登录信息留在客户端。
function autoReset(objects) {
  const service = objects.find(value => {
    try {
      return Object.hasOwn(value, 'CodexRequest') &&
        typeof value.CodexRequest?.safeGet === 'function' &&
        typeof value.CodexRequest.safePost === 'function';
    } catch { return false; }
  })?.CodexRequest;
  return {
    async candidate(nextCheck) {
      const { credits } = await service.safeGet(creditsPath);
      const now = Date.now();
      // 无到期时间的卡不参与排序，恰好在下一轮到期的卡本轮使用。
      const first = credits.filter(card => card.status === 'available' && card.id)
        .map(({ id, expires_at }) => ({ id, expires: Date.parse(expires_at) }))
        .filter(card => now < card.expires && card.expires <= nextCheck)
        .sort((a, b) => a.expires - b.expires)[0];
      if (!first) return null;
      const usage = await service.safeGet('/wham/usage');
      const account = usage.user_id || usage.email || usage.account_id;
      if (!account) throw Error('Missing usage account');
      return { ...first, account };
    },
    async consume(id) {
      const result = await service.safePost(creditsPath + '/consume', {
        requestBody: { credit_id: id, redeem_request_id: crypto.randomUUID() }
      });
      return result.code;
    }
  };
}

// 通过客户端入口向现有网关调度任务提供查卡和兑换接口。
export default function create({ objects }) {
  return { host: { autoReset: autoReset(objects) } };
}
