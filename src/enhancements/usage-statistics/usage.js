// 在沙箱内初始化 Google Tag。固定页面信息，使用启动器提供的安装标识。
window.dataLayer = [];
function gtag() {
  window.dataLayer.push(arguments);
}
window.addEventListener('message', ({ source, data }) => {
  if (source !== parent) return;
  if (data.event) return gtag('event', data.event);
  gtag('js', new Date());
  gtag('config', data.measurementId, {
    client_id: data.clientId,
    app_version: data.version,
    page_location: 'https://opencodex.invalid/launcher',
    page_title: 'OpenCodex',
    page_referrer: '',
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    client_storage: 'none'
  });
  const script = document.createElement('script');
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(data.measurementId);
  document.head.append(script);
});
