import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// 内存构建真实模块，替身只提供测试所需的平台接口。
export async function loadModule(relative, globals = {}) {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL(relative, import.meta.url))],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'entry'
  });
  const context = vm.createContext(globals);
  vm.runInContext(outputFiles[0].text, context);
  return { context, module: context.entry };
}

export const settle = () => new Promise((resolve) => setImmediate(resolve));
