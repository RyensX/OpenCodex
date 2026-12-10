import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const expression = await readFile(new URL('../src/bridge/app-version.js', import.meta.url), 'utf8');

test('版本探针读取官方 appVersion，忽略内核和安装包版本', () => {
  const context = vm.createContext({
    packageVersion: '26.1201.5006',
    process: { versions: { chrome: '158.0.8127.108' } },
    electronBridge: { getSentryInitOptions: () => ({ appVersion: '26.1201.41126', other: 'not-exported' }) }
  });
  assert.equal(vm.runInContext(expression, context), '26.1201.41126');
  assert.equal(vm.runInNewContext(expression, {}), null);
  assert.equal(vm.runInNewContext(expression, { electronBridge: {} }), null);
});
