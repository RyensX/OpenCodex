import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
await mkdir(root + 'dist', { recursive: true });
// 启动器打包时直接引用各增强功能的词条，发布目录只保留浏览器运行所需的文件。
const launcher = root + 'dist/launcher/';
await mkdir(launcher, { recursive: true });
await Promise.all([
  build({
    entryPoints: [root + 'launcher/app.js'],
    outfile: launcher + 'app.js',
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022'
  }),
  ...['index.html', 'style.css', 'brand.png'].map(name => copyFile(root + 'launcher/' + name, launcher + name))
]);
await build({
  entryPoints: [root + 'src/browser/main.mjs'],
  outfile: root + 'dist/browser.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  sourcemap: true
});
console.log('OpenCodex browser build complete');
// 两个入口由同一增强源码打包；客户端入口由 CDP 在内存中执行。
await build({
  entryPoints: [root + 'src/enhancements/local.mjs'],
  outfile: root + 'dist/local-enhancements.js',
  bundle: true,
  format: 'iife',
  globalName: 'OpenCodexEnhancements',
  platform: 'browser',
  target: 'es2022'
});

// 本机桥接与增强采用相同的 IIFE 构建方式，Rust 只负责传入运行时参数。
for (const [entry, globalName] of [
  ['renderer', 'OpenCodexRenderer'],
  ['rpc', 'OpenCodexRpc']
]) {
  await build({
    entryPoints: [root + `src/bridge/entries/${entry}.mjs`],
    outfile: root + `dist/${entry}.js`,
    bundle: true,
    format: 'iife',
    globalName,
    platform: 'browser',
    target: 'es2022'
  });
}
