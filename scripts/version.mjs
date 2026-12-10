import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// 由 Cargo 解析清单，确保发布校验和桌面应用取自同一版本字段。
const manifest = fileURLToPath(new URL('../src-tauri/Cargo.toml', import.meta.url));
const metadata = JSON.parse(execFileSync('cargo', [
  'metadata', '--format-version', '1', '--no-deps', '--manifest-path', manifest,
], { encoding: 'utf8' }));
const app = metadata.packages.find(pkg => pkg.manifest_path === manifest);
if (!app) throw new Error('找不到桌面应用的 Cargo 包');
console.log(app.version);
