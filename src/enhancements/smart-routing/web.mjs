// 网页通过网关委托当前客户端选路，原始提交仍由网页发送。
export default function routingWeb() {
  return { provides: { routingAdapter: { selectRoute } } };
}

async function selectRoute(query) {
  const reply = await fetch('/oc/select-route', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(query), signal: AbortSignal.timeout(29000)
  });
  return reply.ok ? reply.json() : null;
}
