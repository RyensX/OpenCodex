import test from 'node:test';
import assert from 'node:assert/strict';
import { formatFileSize, formatModifiedAt } from '../src/browser/download-details.mjs';
import { loadModule } from './fixtures/module.mjs';

test('下载文件大小覆盖空文件及 B、KB、MB、GB 换算', () => {
  for (const [size, expected] of [
    [0, '0 B'],
    [1, '1 B'],
    [1023, '1,023 B'],
    [1024, '1 KB'],
    [1536, '1.5 KB'],
    [2453668, '2.34 MB'],
    [2 ** 30, '1 GB']
  ]) {
    assert.equal(formatFileSize(size, 'en-US'), expected);
  }
  assert.equal(formatFileSize(null), '未知');
});

test('修改时间按浏览器本地时区展示到秒，缺失时间保持可读', () => {
  const local = new Date(2026, 11, 11, 10, 30, 25);
  assert.equal(formatModifiedAt(local.getTime(), 'zh-CN'), '2026/12/11 10:30:25');
  assert.equal(formatModifiedAt(null), '未知');
  assert.notEqual(formatModifiedAt(0), '未知');
});

test('文件信息使用文本展示路径，不创建可见下载链接', async () => {
  const node = (tag) => ({
    tag,
    dataset: {},
    children: [],
    append(...children) {
      this.children.push(...children);
    }
  });
  const { module } = await loadModule('../../src/browser/download-details.mjs', {
    document: { createElement: node }
  });
  const element = node('div');
  const path = 'C:\\项目\\<报告 & 资料> #1.txt';
  module.appendDownloadDetails(element, { path, size: 0, modifiedAt: null });
  const details = element.children[0];
  assert.equal(details.tag, 'dl');
  assert.deepEqual(
    details.children.filter((child) => child.tag === 'dt').map((child) => child.textContent),
    ['文件路径', '文件大小', '修改时间']
  );
  assert.equal(details.children[1].textContent, path);
  assert.equal(details.children[3].textContent, '0 B');
  assert.equal(details.children[5].textContent, '未知');
});
