// 只给统计脚本提供页面视图。原生 DOM 和网络方法需要真实的接收对象。
function pageView(target, fields) {
  return new Proxy(Object.create(null), {
    get(_, key) {
      if (key in fields) return fields[key];
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' && !value.prototype ? value.bind(target) : value;
    },
    set(_, key, value) {
      return Reflect.set(key in fields ? fields : target, key, value);
    },
    has(_, key) {
      return key in fields || key in target;
    }
  });
}

function startTag(url) {
  // 沙箱没有持久 Cookie，安装标识由启动器单独管理。
  const cookies = new Map();
  const page = {
    location: url,
    URL: url.href,
    documentURI: url.href,
    baseURI: url.href,
    get cookie() {
      return Array.from(cookies, ([name, value]) => name + '=' + value).join('; ');
    },
    set cookie(line) {
      const pair = line.split(';', 1)[0];
      const separator = pair.indexOf('=');
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
  };
  const doc = pageView(document, page);
  const globals = { document: doc, location: url, origin: url.origin };
  const view = pageView(window, globals);
  globals.window = globals.self = globals.globalThis = page.defaultView = view;
  loadGoogleTag.call(view, view, doc, url, view, view);
}
