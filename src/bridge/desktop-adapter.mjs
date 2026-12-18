// 只读取自身数据属性，避免在尝试其他结构时调用宿主 getter。
function fields(object) {
  return Object.values(Object.getOwnPropertyDescriptors(object)).map(field => field.value);
}

function isCache(cache) {
  if (!cache || typeof cache !== 'object') return false;
  // 已卸载模块可能留下空槽，只对仍存在的模块记录取样。
  let count = 0;
  for (const key of Object.keys(cache)) {
    const record = Object.getOwnPropertyDescriptor(cache, key)?.value;
    if (record == null) continue;
    if (!Object.hasOwn(record, 'exports')) return false;
    if (++count === 5) break;
  }
  return count > 0;
}

// 已知入口优先。加载器或缓存字段改名时，根据模块记录识别缓存。
export function moduleCache(entry) {
  const primary = Object.getOwnPropertyDescriptor(entry, '__webpack_require__')?.value;
  const known = primary && Object.getOwnPropertyDescriptor(primary, 'c')?.value;
  if (isCache(known)) return known;
  for (const loader of fields(entry)) {
    if (typeof loader !== 'function') continue;
    const cache = fields(loader).find(isCache);
    if (cache) return cache;
  }
}

function* roots() {
  const known = globalThis.__codexRoot?._internalRoot?.current;
  if (known) yield known;
  // React 挂载标记指向根 Fiber，沿 stateNode 取得当前提交的树。
  for (const node of document.querySelectorAll('body, body > *, [id]')) {
    const key = Object.keys(node).find(name => name.startsWith('__reactContainer$'));
    const root = key && node[key]?.stateNode?.current;
    if (root && root !== known) yield root;
  }
}

// 用已经注册的偏好信号验证应用作用域，跳过其他组件的局部容器。
function asStore(scope, orderKey) {
  if (!scope || typeof scope !== 'object') return;
  const values = fields(scope);
  const bindings = values.filter(value => value instanceof WeakMap);
  if (!bindings.length) return;
  const queryClient = values.find(value => typeof value?.getQueryCache === 'function');
  if (!queryClient) return;
  for (const value of values) {
    if (!(value instanceof Map)) continue;
    const families = [...value.values()].filter(family => family instanceof Map);
    if (families.some(family => familySignal(family.get(orderKey), orderKey)))
      return { bindings, families, queryClient, familyBindings: value };
  }
}

export function desktopStore(orderKey) {
  const seen = new Set();
  for (const root of roots()) {
    const pending = [root];
    for (const node of pending) {
      const scopes = node.memoizedProps?.value;
      if (scopes instanceof Map && !seen.has(scopes)) {
        seen.add(scopes);
        for (const scope of scopes.values()) {
          const store = asStore(scope, orderKey);
          if (store) return store;
        }
      }
      if (node.child) pending.push(node.child);
      if (node.sibling) pending.push(node.sibling);
    }
  }
}

export function familySignal(record, key) {
  // 同名记录也可能只是元数据，侧栏需要一个可读写、可订阅的信号。
  if (!record) return;
  return fields(record).find(signal =>
    signal && Object.getOwnPropertyDescriptor(signal, 'key')?.value === key &&
    fields(signal).some(value => typeof value?.get === 'function' &&
      typeof value.set === 'function' && typeof value.subscribe === 'function')
  );
}

// 新聊天和面板的状态按需创建，每次从现有作用域读取，避免初始化未打开的面板。
export function draftSignals(store, key) {
  const signals = [];
  for (const family of store.familyBindings.values()) {
    if (!(family instanceof Map)) continue;
    const record = family.get(key);
    if (!record) continue;
    const source = familySignal(record, key) ?? record;
    for (const signal of fields(source)) {
      if (typeof signal?.get === 'function' && typeof signal.set === 'function' &&
          typeof signal.subscribe === 'function') signals.push(signal);
    }
  }
  return signals;
}

export function* boundValues(store, keys) {
  for (const key of keys) {
    for (const map of store.bindings) {
      const binding = map.get(key);
      if (!binding) continue;
      // 不调用 get() 初始化未读取过的信号。
      const last = Object.getOwnPropertyDescriptor(binding, 'last');
      if (last && Object.hasOwn(last, 'value')) yield [binding, last.value];
      else for (const value of fields(binding)) yield [binding, value];
    }
  }
}

// 兼容查找只检查数据属性和原型方法，不求值无关候选上的访问器。
function dataField(object, key) {
  // 代理可以自定义原型链，限制向上查找的层数。
  let current = object;
  for (let depth = 0; current != null && depth < 16; depth++) {
    const field = Object.getOwnPropertyDescriptor(current, key);
    if (field) return field.value;
    current = Object.getPrototypeOf(current);
  }
}

function dataPath(object, ...keys) {
  return keys.reduce(dataField, object);
}

function isSession(value) {
  return dataPath(value, 'imports', 0) && !dataField(value, 'abortReason') &&
    ['getMainImport', 'importStub', 'getStats', 'drain'].every(key => typeof dataField(value, key) === 'function') &&
    typeof dataPath(value, 'exports', 0, 'hook', 'payload', 'value', 'ping') === 'function';
}

// 只在代理目标附近按能力查找，会话引用改名或多一层包装仍能识别。
export function rpcSession(target) {
  const known = dataPath(target, 'raw', 'hook', 'entry', 'session');
  if (isSession(known)) return known;
  const seen = new Set([target]);
  let level = [target];
  for (let depth = 0; depth < 6 && level.length; depth++) {
    // 同一层出现多个会话时交给旧路径判定，避免选中其他服务。
    let match;
    const next = [];
    for (const node of level) {
      for (const item of fields(node)) {
        if (!item || typeof item !== 'object' || Array.isArray(item) || ArrayBuffer.isView(item) || seen.has(item)) continue;
        if (isSession(item)) {
          if (match && match !== item) return;
          match = item;
          continue;
        }
        if (seen.size >= 64) return;
        seen.add(item);
        next.push(item);
      }
    }
    if (match) return match;
    level = next;
  }
}
