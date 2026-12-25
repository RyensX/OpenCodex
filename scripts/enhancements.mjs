import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../src/enhancements/', import.meta.url);
const entries = ['index', 'client', 'web', 'launcher'];

// 只扫描插件目录的第一层。构建时读取纯数据清单，业务入口留给对应的运行环境。
async function discover(directory) {
  const url = new URL(directory + '/', root);
  const files = new Set(await readdir(url));
  if (!entries.some(name => files.has(name + '.mjs'))) return;
  // 仅提供网页适配的插件可以单独导出补丁，无需声明设置开关。
  const { default: manifest, webPatches = manifest?.webPatches } =
    files.has('manifest.mjs') ? await import(new URL('manifest.mjs', url)) : {};
  const id = manifest?.id ?? directory.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
  return { directory, files, id, manifest, webPatches, order: manifest?.order ?? 1000 };
}

const directories = (await readdir(root, { withFileTypes: true }))
  .filter(item => item.isDirectory() && item.name !== 'shared');
const plugins = (await Promise.all(directories.map(item => discover(item.name))))
  .filter(Boolean).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

// 启动器开关、宿主默认值和旧配置迁移来自同一批清单。
const settings = plugins.filter(plugin => plugin.manifest).map(({ id, manifest }) => ({
  id, icon: manifest.icon ?? 'sparkles', defaultEnabled: manifest.defaultEnabled ?? false
}));
export const defaults = Object.fromEntries(settings.map(item => [item.id, item.defaultEnabled]));

// 网页模块执行前的适配规则由插件提供，网关仅负责在资源返回前应用。
export const webPatches = plugins.flatMap(plugin => plugin.webPatches ?? []);

function registry(name) {
  if (name === 'settings') return 'export default ' + JSON.stringify(settings);
  const filename = name + '.mjs';
  const imports = [];
  const records = [];
  for (const { directory, id, files } of plugins) {
    if (!files.has(filename)) continue;
    const binding = 'entry' + records.length;
    const source = JSON.stringify('./' + directory + '/' + filename);
    if (name === 'i18n') {
      imports.push(`import * as ${binding} from ${source};`);
      records.push(`{ id: ${JSON.stringify(id)}, dictionary: ${binding} }`);
    } else {
      imports.push(`import ${binding} from ${source};`);
      records.push(`{ id: ${JSON.stringify(id)}, create: ${binding} }`);
    }
  }
  return imports.join('\n') + '\nexport default [' + records.join(',\n') + '];';
}

// 每个虚拟模块只导入一种入口，避免跨端执行插件的顶层代码。
export const enhancementPlugin = {
  name: 'enhancements',
  setup(build) {
    build.onResolve({ filter: /^enhancements:/ }, ({ path }) => ({
      path: path.slice('enhancements:'.length), namespace: 'enhancements'
    }));
    build.onLoad({ filter: /.*/, namespace: 'enhancements' }, ({ path }) => ({
      contents: registry(path), resolveDir: fileURLToPath(root), loader: 'js'
    }));
  }
};
