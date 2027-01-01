import { build as bundle } from 'esbuild';
import { defaults, enhancementPlugin, webPatches } from './enhancements.mjs';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
// 仅发布流程显式标记正式版，本地构建也可能没有预览提交号。
const isRelease = String(process.env.OPENCODEX_IS_RELEASE === 'true');
const build = options => bundle({ ...options, plugins: [enhancementPlugin] });
await mkdir(root + 'dist', { recursive: true });
// Rust 编译时嵌入开关默认值，运行时无需扫描插件目录。
await writeFile(root + 'dist/enhancement-defaults.json', JSON.stringify(defaults));
await writeFile(root + 'dist/web-patches.json', JSON.stringify(webPatches));
// 启动器打包时直接引用各增强功能的词条，发布目录只保留浏览器运行所需的文件。
const launcher = root + 'dist/launcher/';
await mkdir(launcher, { recursive: true });
await Promise.all([
  build({
    entryPoints: [root + 'launcher/app.js'],
    outfile: launcher + 'app.js',
    define: {
      'import.meta.headless': 'false',
      'import.meta.isRelease': isRelease,
      'import.meta.previewCommit': JSON.stringify((process.env.OPENCODEX_PREVIEW_SHA || '').slice(0, 7))
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022'
  }),
  ...['usage.html', 'usage.js'].map(name => copyFile(root + 'src/enhancements/usage-statistics/' + name, launcher + name)),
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
// 分开打包客户端和无界面模式需要的启动器服务，桌面客户端只加载前者。
for (const [entry, globalName] of [
  ['local', 'OpenCodexEnhancements'],
  ['launcher', 'OpenCodexLauncher']
]) {
  await build({
    entryPoints: [root + `src/enhancements/${entry}.mjs`],
    outfile: root + `dist/${entry}-enhancements.js`,
    // 仅命令行内嵌启动器服务，构建时移除设置窗口的 UI 依赖。
    define: { 'import.meta.headless': String(entry === 'launcher'), 'import.meta.isRelease': isRelease },
    bundle: true,
    format: 'iife',
    globalName,
    platform: 'browser',
    target: 'es2022'
  });
}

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
