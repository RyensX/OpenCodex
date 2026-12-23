import { readFile, writeFile } from 'node:fs/promises';

const read = name => readFile(new URL(name, import.meta.url), 'utf8');

// 修改沙箱源码后在本目录运行 node build.mjs，普通构建直接复制生成页。
const [environment, usage] = await Promise.all([read('analytics/environment.js'), read('usage.js')]);

// 只打包本地加载器。Tauri 在每次提供统计页时分配独立的脚本 nonce。
const html = `<!doctype html>
<!-- 由 usage-statistics/build.mjs 生成，请编辑源文件。 -->
<meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<title>OpenCodex</title>
<script nonce="__TAURI_SCRIPT_NONCE__">
${environment}
${usage}
</script>
`;
await writeFile(new URL('usage.html', import.meta.url), html);
