import { locale, onLocaleChange } from '../../i18n.mjs';
import { localize, setMessage, t } from './i18n.mjs';

// 展示官方序列化菜单并返回原选项 ID，让原组件继续执行自己的回调。
export function fileMenu() {
  let close = () => {};
  return {
    close() {
      close();
    },
    open(items, position, labelKey = 'enhancements.localFileDownload.menu.actions') {
      close();
      return new Promise((resolve) => {
        const previous = document.activeElement;
        const host = document.createElement('div');
        host.dataset.ocFileMenu = '';
        // Popover 顶层避免被聊天容器或弹窗裁剪。
        host.setAttribute('popover', 'manual');
        host.style.cssText =
          'position:fixed;inset:0;margin:0;padding:0;border:0;width:0;height:0;overflow:visible;background:transparent;color:inherit';
        const shadow = host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = `
          :host{--bg:#fff;--fg:#202123;--muted:#737373;--hover:#f1f1f1;--border:#ddd;color-scheme:light}
          @media(prefers-color-scheme:dark){:host{--bg:#282828;--fg:#eee;--muted:#aaa;--hover:#393939;--border:#484848;color-scheme:dark}}
          *{box-sizing:border-box}.menu{position:fixed;min-width:210px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow:auto;padding:5px;border:1px solid var(--border);border-radius:12px;background:var(--bg);color:var(--fg);box-shadow:0 8px 28px #0003;font:13px/1.4 system-ui}
          button{display:flex;align-items:center;gap:9px;width:100%;min-height:31px;padding:6px 9px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:start;white-space:nowrap;cursor:pointer}
          button:focus{outline:none;background:var(--hover)}button:disabled{opacity:.4;cursor:default}.label{flex:1;overflow:hidden;text-overflow:ellipsis}.shortcut{font-size:11px;color:var(--muted)}.icon{width:16px;height:16px;object-fit:contain}.mark{width:14px}hr{border:0;border-top:1px solid var(--border);margin:5px}
        `;
        shadow.append(style);
        const controller = new AbortController(),
          panels = [];
        const refreshLanguage = () => {
          host.lang = locale();
          panels[0]?.node.setAttribute('aria-label', t(labelKey));
          localize(shadow);
        };
        const removeLanguageListener = onLocaleChange(refreshLanguage);
        let finished = false;
        const finish = (value) => {
          if (finished) return;
          finished = true;
          controller.abort();
          removeLanguageListener();
          host.remove();
          close = () => {};
          if (previous?.isConnected) previous.focus({ preventScroll: true });
          resolve(value);
        };
        close = () => finish(null);
        function removeAfter(level) {
          while (panels.length > level) {
            const panel = panels.pop();
            panel.parent?.setAttribute('aria-expanded', 'false');
            panel.node.remove();
          }
        }
        function show(entries, x, y, level, parent) {
          removeAfter(level);
          const node = document.createElement('div');
          node.className = 'menu';
          node.setAttribute('role', 'menu');
          node.setAttribute('aria-label', level ? parent.textContent : t(labelKey));
          const buttons = [];
          const panel = { node, parent, buttons };
          panels.push(panel);
          for (const item of entries) {
            if (item.type === 'separator') {
              const divider = document.createElement('hr');
              divider.setAttribute('role', 'separator');
              node.append(divider);
              continue;
            }
            const button = document.createElement('button');
            button.type = 'button';
            button.tabIndex = -1;
            button.disabled = item.enabled === false;
            button.setAttribute('role', item.type === 'radio' ? 'menuitemradio' : 'menuitem');
            if (item.type === 'radio') button.setAttribute('aria-checked', String(!!item.checked));
            if (item.toolTip) button.title = item.toolTip;
            if (item.checked) {
              const check = document.createElement('span');
              check.className = 'mark';
              check.textContent = '✓';
              button.append(check);
            } else if (item.icon) {
              const icon = document.createElement('img');
              icon.className = 'icon';
              icon.alt = '';
              icon.src = item.icon;
              button.append(icon);
            }
            const label = document.createElement('span');
            label.className = 'label';
            if (item.translateLabel) setMessage(label, item.label);
            else label.textContent = item.label;
            button.append(label);
            const suffix = document.createElement('span');
            suffix.className = 'shortcut';
            suffix.textContent = item.submenu
              ? '›'
              : item.acceleratorLabel || item.accelerator || '';
            button.append(suffix);
            const expand = (focus) => {
              const box = button.getBoundingClientRect();
              const submenu = show(item.submenu, box.right + 4, box.top, level + 1, button);
              button.setAttribute('aria-expanded', 'true');
              if (focus) submenu.buttons[0]?.focus();
            };
            if (item.submenu) {
              button.setAttribute('aria-haspopup', 'menu');
              button.setAttribute('aria-expanded', 'false');
            }
            button.addEventListener('pointerenter', () => {
              if (button.disabled) return;
              button.focus();
              if (item.submenu) expand(false);
              else removeAfter(level + 1);
            });
            button.addEventListener('click', () => {
              if (item.submenu) expand(true);
              else finish({ id: item.id });
            });
            button.addEventListener('keydown', (event) => {
              if (event.key === 'ArrowRight' && item.submenu) {
                event.preventDefault();
                expand(true);
              }
            });
            node.append(button);
            if (!button.disabled) buttons.push(button);
          }
          node.addEventListener('keydown', (event) => {
            const index = buttons.indexOf(shadow.activeElement);
            let target;
            if (event.key === 'ArrowDown') target = buttons[(index + 1) % buttons.length];
            if (event.key === 'ArrowUp')
              target = buttons[(index - 1 + buttons.length) % buttons.length];
            if (event.key === 'Home') target = buttons[0];
            if (event.key === 'End') target = buttons.at(-1);
            if (target) {
              event.preventDefault();
              target.focus();
            }
            if (event.key === 'ArrowLeft' && parent) {
              event.preventDefault();
              removeAfter(level);
              parent.focus();
            }
          });
          shadow.append(node);
          const box = node.getBoundingClientRect();
          const left =
            level && x + box.width > innerWidth - 8
              ? parent.getBoundingClientRect().left - box.width - 4
              : x;
          node.style.left = `${Math.max(8, Math.min(left, innerWidth - box.width - 8))}px`;
          node.style.top = `${Math.max(8, Math.min(y, innerHeight - box.height - 8))}px`;
          return panel;
        }
        document.body.append(host);
        host.showPopover();
        show(items, position.x, position.y, 0).buttons[0]?.focus();
        refreshLanguage();
        const outside = (event) => {
          if (!event.composedPath().includes(host)) finish(null);
        };
        document.addEventListener('pointerdown', outside, {
          capture: true,
          signal: controller.signal
        });
        document.addEventListener('contextmenu', outside, {
          capture: true,
          signal: controller.signal
        });
        document.addEventListener(
          'keydown',
          (event) => {
            if (['Escape', 'Tab'].includes(event.key)) {
              event.preventDefault();
              event.stopImmediatePropagation();
              finish(null);
            }
          },
          { capture: true, signal: controller.signal }
        );
        window.addEventListener('blur', () => finish(null), { signal: controller.signal });
        window.addEventListener('resize', () => finish(null), { signal: controller.signal });
        document.addEventListener(
          'scroll',
          (event) => {
            if (!event.composedPath().includes(host)) finish(null);
          },
          { capture: true, signal: controller.signal }
        );
      });
    }
  };
}
