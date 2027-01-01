// 下载和执行均留在隔离页，启动器只负责持久化。
const measurementId = 'G-G3QB4F48VL';
const scriptNonce = document.currentScript.nonce;

async function downloadTag() {
  const response = await fetch('https://www.googletagmanager.com/gtag/js?id=' + measurementId, {
    credentials: 'omit',
    redirect: 'error'
  });
  if (!response.ok) throw Error('Google Tag HTTP ' + response.status);
  const source = await response.text();
  if (!source.includes(measurementId)) throw Error('Google Tag ID mismatch');
  return source;
}

function installTag(source) {
  // 保留局部浏览器对象，避免改变真实页面的地址与 Cookie。
  const script = document.createElement('script');
  script.nonce = scriptNonce;
  script.textContent = 'function loadGoogleTag(window, document, location, globalThis, self) {\n' +
    source + '\n}';
  document.head.append(script);
  script.remove();
}

window.dataLayer = [];
function gtag() {
  window.dataLayer.push(arguments);
}

window.addEventListener('message', async function configure({ source, data }) {
  if (source !== parent || !data?.clientId) return;
  window.removeEventListener('message', configure);
  try {
    const sdk = data.sdk || await downloadTag();
    installTag(sdk);
    await configureTag(data);
    parent.postMessage({ type: 'usage-ready', sdk: data.sdk ? undefined : sdk }, '*');
  } catch (error) {
    console.warn('Google Tag initialization failed', error);
    parent.postMessage({ type: 'usage-failed' }, '*');
  }
});

async function configureTag(data) {
  const page = new URL('https://opencodex.invalid/launcher');
  // 初始化阶段关闭自动采集，避免内联标签在配置生效前产生 page_view。
  const disabled = 'ga-disable-' + measurementId;
  window[disabled] = true;
  gtag('js', new Date());
  gtag('set', { client_id: data.clientId });
  gtag('config', measurementId, {
    page_location: page.href,
    page_title: 'OpenCodex',
    page_referrer: '',
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false
  });
  startTag(page);

  // 等初始化任务结束，再从启动器接收排队的业务事件。
  await new Promise(resolve => setTimeout(resolve, 0));
  window[disabled] = false;
  window.addEventListener('message', message => {
    if (message.source !== parent) return;
    const { event, clientType, params } = message.data;
    gtag('event', event, {
      ...params,
      app_version: data.version,
      is_release: String(data.isRelease),
      os: data.os,
      client_type: clientType
    });
  });
}
