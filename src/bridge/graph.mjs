// 两端使用相同的对象表编码；端口身份由各连接自己的注册表管理。
export function createGraphCodec(portId, portForId) {
  const viewNames = new Set(['DataView','Uint8Array','Uint8ClampedArray','Int8Array','Uint16Array','Int16Array','Uint32Array','Int32Array','Float32Array','Float64Array','BigInt64Array','BigUint64Array']);
  function pack(input) {
    const table = [], seen = new Map();
    const add = value => {
      if (value === undefined) return { atom: 'void' };
      if (typeof value === 'bigint') return { atom: 'bigint', data: String(value) };
      if (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))) return { atom: 'number', data: Object.is(value, -0) ? '-0' : String(value) };
      if (typeof value === 'function' || typeof value === 'symbol') throw Error('IPC 值不能包含未编码的函数或 Symbol');
      if (value === null || typeof value !== 'object') return value;
      if (seen.has(value)) return { node: seen.get(value) };
      const index = table.length; seen.set(value, index); table.push(null);
      let record;
      if (typeof MessagePort !== 'undefined' && value instanceof MessagePort) record = ['port', portId(value)];
      else if (value instanceof ArrayBuffer) {
        const bytes = new Uint8Array(value); let text = '';
        for (let offset = 0; offset < bytes.length; offset += 8192) text += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
        record = ['bytes', btoa(text)];
      // Electron 的结构化克隆会把 Node Buffer 作为 Uint8Array 传递。
      } else if (ArrayBuffer.isView(value)) record = ['view', value.constructor.name === 'Buffer' ? 'Uint8Array' : value.constructor.name, add(value.buffer), value.byteOffset, value instanceof DataView ? value.byteLength : value.length];
      else if (value instanceof Map) record = ['map', [...value].map(([key, item]) => [add(key), add(item)])];
      else if (value instanceof Set) record = ['set', [...value].map(add)];
      else if (value instanceof Date) record = ['date', add(value.getTime())];
      else if (value instanceof RegExp) record = ['regexp', value.source, value.flags];
      else if (value instanceof Error) record = ['error', value.name, value.message, value.stack, add(value.cause)];
      else record = [Array.isArray(value) ? 'list' : 'record', Array.isArray(value) ? value.length : Object.getPrototypeOf(value) === null, Object.keys(value).map(key => [key, add(value[key])])];
      table[index] = record; return { node: index };
    };
    return { value: add(input), table };
  }
  function unpack(packet) {
    if (!Array.isArray(packet?.table) || packet.table.length > 100000) throw Error('IPC 对象表无效');
    const decoded = new Map();
    const get = value => {
      if (value === null || typeof value !== 'object') return value;
      if (value.atom === 'void') return undefined;
      if (value.atom === 'bigint') return BigInt(value.data);
      if (value.atom === 'number') return Number(value.data);
      const id = value.node;
      if (!Number.isInteger(id) || id < 0 || id >= packet.table.length) throw Error('IPC 引用无效');
      if (decoded.has(id)) return decoded.get(id);
      const [type, ...data] = packet.table[id]; let result;
      switch (type) {
        case 'port': result = portForId(data[0]); break;
        case 'bytes': result = Uint8Array.from(atob(data[0]), char => char.charCodeAt(0)).buffer; break;
        case 'view': if (!viewNames.has(data[0])) throw Error('不支持的二进制视图'); result = new globalThis[data[0]](get(data[1]), data[2], data[3]); break;
        case 'map': result = new Map(); break;
        case 'set': result = new Set(); break;
        case 'date': result = new Date(get(data[0])); break;
        case 'regexp': result = new RegExp(data[0], data[1]); break;
        case 'error': result = new Error(data[1]); result.name = data[0]; result.stack = data[2]; break;
        case 'list': result = new Array(data[0]); break;
        case 'record': result = data[0] ? Object.create(null) : {}; break;
        default: throw Error('未知 IPC 类型');
      }
      decoded.set(id, result);
      if (type === 'map') for (const [key, item] of data[0]) result.set(get(key), get(item));
      if (type === 'set') for (const item of data[0]) result.add(get(item));
      if (type === 'error') result.cause = get(data[3]);
      if (type === 'record' || type === 'list') for (const [key, item] of data[1]) Object.defineProperty(result, key, { value: get(item), enumerable: true, configurable: true, writable: true });
      return result;
    };
    return get(packet.value);
  }
  return { pack, unpack };
}
