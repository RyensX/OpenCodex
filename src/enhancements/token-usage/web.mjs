import { t } from './i18n.mjs';

// 网页端的用量查询复用网关同源会话。
export default function usageWeb() {
  return { provides: { readTokenUsage } };
}

async function readTokenUsage(query) {
  const reply = await fetch('/oc/token-usage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(query),
    signal: AbortSignal.timeout(10000)
  });
  if (!reply.ok) throw Error(t('enhancements.tokenUsage.errors.readFailed'));
  return reply.json();
}
