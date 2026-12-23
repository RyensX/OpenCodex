// 沙箱没有持久存储。需要刷新 SDK 时只更新缓存键。
const key = 'usage.gtag.v1';

export const sdkCache = {
  read() {
    return localStorage.getItem(key);
  },
  save(source) {
    try {
      localStorage.setItem(key, source);
    } catch (error) {
      // 存储空间不足时，本次已加载的标签仍可工作。
      console.warn('Google Tag cache unavailable', error);
    }
  },
  clear() {
    localStorage.removeItem(key);
  }
};
