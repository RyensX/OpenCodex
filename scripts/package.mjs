import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';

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
const result = spawnSync(process.execPath, [cli, 'build', ...process.argv.slice(2)], { env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
