import { fileURLToPath } from 'node:url';
import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
async function scan(directory) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = directory + '/' + item.name;
    if (item.isDirectory()) await scan(path);
    else if (/\.(mjs|cjs|js)$/.test(path)) { const result = spawnSync(process.execPath, ['--check', path], { stdio: 'inherit' }); if (result.status) process.exit(result.status); }
  }
}
await scan(fileURLToPath(new URL('../src', import.meta.url))); await scan(fileURLToPath(new URL('../gateway/pages', import.meta.url)));

await scan(fileURLToPath(new URL('../launcher', import.meta.url)));
