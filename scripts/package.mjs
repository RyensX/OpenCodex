import { spawnSync } from 'node:child_process';
import { globSync, renameSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const cli = resolve(dirname(require.resolve('@tauri-apps/cli/package.json')), 'tauri.js');
const env = { ...process.env };
const flags = env.CARGO_ENCODED_RUSTFLAGS !== undefined
  ? env.CARGO_ENCODED_RUSTFLAGS.split('\x1f').filter(Boolean)
  : (env.RUSTFLAGS ?? '').split(/\s+/).filter(Boolean);

// 发布包中的 Rust 源码位置使用稳定前缀；较具体的路径优先匹配。
const paths = [
  [homedir(), '/build/home'],
  [tmpdir(), '/build/tmp'],
  [resolve(env.CARGO_HOME || resolve(homedir(), '.cargo')), '/build/cargo'],
  [process.cwd(), '/build/opencodex'],
];
for (const [path, prefix] of paths) flags.push(`--remap-path-prefix=${path}=${prefix}`);
env.CARGO_ENCODED_RUSTFLAGS = flags.join('\x1f');

// 新命令复用发布参数，原有 build 和 pack 仍可直接传入 Tauri 参数。
const macConfig = JSON.stringify({ bundle: { macOS: { signingIdentity: '-' } } });
const macDist = ['--bundles', 'app,dmg', '--config', macConfig];
const macArm64 = [...macDist, '--target', 'aarch64-apple-darwin'];
const macX64 = [...macDist, '--target', 'x86_64-apple-darwin'];
// 每组参数对应一次 Tauri 构建，双架构共用同一份前端产物。
const presets = new Map([
  ['pack:mac', [['--bundles', 'app']]],
  ['dist:mac', [macDist]],
  ['dist:mac:arm64', [macArm64]],
  ['dist:mac:x64', [macX64]],
  ['dist:mac:all', [macArm64, macX64]],
  ['pack:win', [['--no-bundle']]],
  ['dist:win', [['--bundles', 'nsis']]],
]);

const [preset, ...extra] = process.argv.slice(2);
const builds = presets.get(preset);
if (builds) {
  // DMG 使用非交互模式，跳过需要 Finder 自动化授权的窗口布局。
  if (preset.startsWith('dist:mac')) env.CI = 'true';
  for (const args of builds) build([...args, ...extra]);
} else {
  build(process.argv.slice(2));
}

function build(args) {
  const startedAt = Date.now();
  const result = spawnSync(process.execPath, [cli, 'build', ...args], { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);

  // 与 Tauri 使用相同的目标和构建模式，避免并行任务扫描彼此的安装包。
  const { values } = parseArgs({
    args,
    strict: false,
    options: {
      target: { type: 'string', short: 't' },
      debug: { type: 'boolean', short: 'd' },
    },
  });
  const targetDir = env.CARGO_TARGET_DIR || 'src-tauri/target';
  const target = values.target || env.CARGO_BUILD_TARGET || '';
  const bundleDir = resolve(targetDir, target, values.debug ? 'debug' : 'release', 'bundle');
  const installers = globSync(['dmg/OpenCodex_*.dmg', 'nsis/OpenCodex_*-setup.exe'], { cwd: bundleDir });
  for (const file of installers) {
    // 仅匹配 Tauri 原始文件名，已包含系统名的安装包不会再次参与重命名。
    const name = basename(file);
    const renamed = name
      .replace(/^(OpenCodex_[^_]+)_(aarch64|x64|universal)\.dmg$/, (_, prefix, arch) =>
        `${prefix}_macOS_${arch === 'aarch64' ? 'arm64' : arch}.dmg`)
      .replace(/^(OpenCodex_[^_]+)_(x64|arm64|x86)-setup\.exe$/, '$1_Windows_$2.exe');
    const source = resolve(bundleDir, file);
    if (renamed === name || statSync(source).ctimeMs < startedAt) continue;

    const destination = resolve(dirname(source), renamed);
    renameSync(source, destination);
    console.log(`安装包已生成 ${destination}`);
  }
}
