import test from 'node:test';
import assert from 'node:assert/strict';
import { accountAnchor } from '../src/browser/auth-menu.mjs';

// 触发按钮和浮层可挂载在不同容器，依靠 aria-labelledby 关联。
const menu = (label) => ({
  ownerDocument: { getElementById: (id) => id === 'opener' && { getAttribute: () => label } },
  getAttribute: () => 'opener',
  querySelector: () => null
});
const item = (textContent) => ({ textContent, getAttribute: () => null });

test('账户菜单移动设置、改变快捷键或移除设置后仍有退出入口', () => {
  const usage = item('用量'),
    settings = item('设置⌘,'),
    logout = item('退出登录');
  assert.equal(accountAnchor(menu('打开个人资料菜单'), [logout, settings, usage]), settings);
  assert.equal(accountAnchor(menu('Open profile menu'), [usage]), usage);
  assert.equal(accountAnchor(menu(''), [usage, logout]), logout);
});

test('其他菜单中的设置项不插入认证操作', () => {
  assert.equal(accountAnchor(menu('插件选项'), [item('Settings')]), undefined);
});
