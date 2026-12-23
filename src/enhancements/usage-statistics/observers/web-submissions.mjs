// 旁听宿主已转交的网页端口，只提取提交标识，不接管 RPC 或保存正文。
export function webSubmissions(owner, submitted) {
  const peers = new Map();
  function onRequest({ data }) {
    if (data?.[0] === 'resolve') {
      const result = data[2];
      const request = result?.start?.request ?? result?.steer?.userMessageAdmissionStart?.request;
      if (request?.clientUserMessageId) submitted(request.clientUserMessageId);
      return;
    }
    const call = data?.[0] === 'push' && data[1];
    if (call?.[0] !== 'pipeline' || !Array.isArray(call[3])) return;
    for (const arg of call[3]) {
      const id = arg?.clientUserMessageId ?? arg?.message?.clientUserMessageId ??
        arg?.message?.id ?? arg?.request?.clientUserMessageId ?? arg?.clientMessageId;
      if (id) submitted(id);
    }
  }
  function detach(client) {
    peers.get(client)?.removeEventListener('message', onRequest);
    peers.delete(client);
  }
  function onPort({ source, data, ports }) {
    if (source !== window || data?.marker !== owner) return;
    if (data.action === 'release') detach(data.client);
    if (data.action === 'attach' && ports.length === 1) {
      detach(data.client);
      peers.set(data.client, ports[0]);
      ports[0].addEventListener('message', onRequest);
    }
  }
  window.addEventListener('message', onPort);
  return {
    dispose() {
      window.removeEventListener('message', onPort);
      for (const client of peers.keys()) detach(client);
    }
  };
}
