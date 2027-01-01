import { setMessage, t } from './i18n.mjs';
import { icon, pathButton, pickerView } from './project-picker-view.mjs';

// Windows 宿主开启 WSL 后，官方会把盘符显示成 /mnt/c。下一次浏览和路径校验仍用宿主格式。
function hostPath(path) {
  if (globalThis.__ocProcess?.platform !== 'win32') return path;
  const drive = path?.match(/^\/mnt\/([a-z])(?:\/(.*))?$/i);
  return drive ? drive[1].toUpperCase() + ':\\' + (drive[2] ?? '').replaceAll('/', '\\') : path;
}

// 导航使用宿主返回的绝对路径。面包屑单独识别盘符、共享目录和 POSIX 根目录。
function breadcrumbs(path) {
  const root = path.match(/^(?:[a-z]:[\\/]|(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+[\\/]?|\/)/i)[0];
  const crumbs = [{ name: root, path: root }];
  const parts = root === '/' ? /[^/]+/g : /[^\\/]+/g;
  for (const part of path.slice(root.length).matchAll(parts)) {
    const name = part[0];
    crumbs.push({ name, path: path.slice(0, root.length + part.index + name.length) });
  }
  return crumbs;
}

export function projectPicker(controls, { multiple, browseDirectory, resolve }) {
  const { element, button, finish, error } = controls;
  const view = pickerView(controls, multiple);
  const showHidden = view.hidden.querySelector('input');
  const selected = new Map();
  let directory, loading = false, manual = false, unavailable = false;

  // 手动输入可补充已勾选的目录，校验后按真实路径合并。
  const submit = button('browser.folders.current', async () => {
    const paths = new Set(selected.keys());
    if (manual) {
      const input = view.field.value;
      for (const path of multiple ? input.split(/\r?\n/).map(line => line.trim()) : [input])
        if (path) paths.add(hostPath(path));
    } else if (!paths.size) paths.add(directory.directoryPath);
    const roots = new Set();
    for (const path of paths) roots.add((await resolve(path)).fsPath);
    finish([...roots]);
  });

  function updateAction() {
    submit.disabled = manual ? !selected.size && !view.field.value.trim() : loading || !directory;
    if (manual) setMessage(submit, 'browser.files.addDirectory');
    else if (selected.size) setMessage(submit, 'browser.folders.selected', { count: selected.size });
    else setMessage(submit, 'browser.folders.current');
  }

  function renderSelection() {
    view.chips.replaceChildren();
    for (const [path, name] of selected) {
      const remove = pathButton(name, path, () => {
        selected.delete(path);
        renderSelection();
      });
      remove.setAttribute('aria-label', t('common.removeNamed', { name: path }));
      remove.append(icon('remove', 14));
      view.chips.append(remove);
    }
    for (const checkbox of view.list.querySelectorAll('input')) checkbox.checked = selected.has(checkbox.value);
    updateAction();
  }

  function note(key) {
    const message = document.createElement('div');
    message.className = 'picker-note';
    message.setAttribute('role', 'status');
    setMessage(message, key);
    view.list.replaceChildren(message);
  }

  function renderList() {
    const rows = document.createDocumentFragment();
    for (const entry of directory.entries) {
      if (entry.type !== 'directory' || (!showHidden.checked && entry.name.startsWith('.'))) continue;
      const row = document.createElement('div');
      row.className = 'picker-row';
      if (multiple) {
        const label = document.createElement('label'), checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = entry.path;
        checkbox.checked = selected.has(entry.path);
        checkbox.setAttribute('aria-label', t('browser.folders.select', { name: entry.name }));
        checkbox.onchange = () => {
          if (checkbox.checked) selected.set(entry.path, entry.name);
          else selected.delete(entry.path);
          renderSelection();
        };
        label.append(checkbox);
        row.append(label);
      }
      const open = pathButton(entry.name, entry.path, () => navigate(entry.path));
      open.prepend(icon('folder', 18));
      open.append(icon('next', 14));
      row.append(open);
      rows.append(row);
    }
    if (rows.childElementCount) view.list.replaceChildren(rows);
    else note('browser.folders.empty');
  }

  function renderPath() {
    view.path.replaceChildren();
    for (const { name, path } of breadcrumbs(directory.directoryPath)) {
      if (view.path.childElementCount) view.path.append(icon('next', 12));
      const crumb = pathButton(name, path, () => navigate(path));
      view.path.append(crumb);
    }
    view.path.lastElementChild.setAttribute('aria-current', 'location');
    view.viewport.scrollLeft = 0;
  }

  function mode(input) {
    manual = input;
    view.browse.setAttribute('aria-selected', String(!manual));
    view.manual.setAttribute('aria-selected', String(manual));
    view.editor.hidden = !manual;
    view.box.hidden = view.hidden.hidden = manual;
    setMessage(error, manual && unavailable ? 'browser.folders.unavailable' : '');
    updateAction();
    if (!manual && directory) renderPath();
  }

  async function navigate(path) {
    if (loading) return;
    loading = true;
    view.up.disabled = view.home.disabled = showHidden.disabled = true;
    setMessage(error, '');
    note('browser.folders.loading');
    updateAction();
    let next;
    try {
      // 不传路径时由官方服务决定宿主主目录。使用同一接口返回的上级路径和子目录。
      next = await browseDirectory(path);
    } catch {
      if (directory && !manual) setMessage(error, 'browser.folders.failed');
    }
    if (!element.isConnected) return;
    loading = false;
    view.home.disabled = showHidden.disabled = false;
    if (next?.directoryPath && Array.isArray(next.entries)) {
      directory = {
        directoryPath: hostPath(next.directoryPath),
        parentPath: hostPath(next.parentPath),
        entries: next.entries.map(entry => ({ ...entry, path: hostPath(entry.path) }))
      };
      unavailable = false;
      renderPath();
      view.list.scrollTop = 0;
    }
    view.up.disabled = !directory?.parentPath;
    if (!directory) {
      // 未提供浏览服务的旧版仍可直接输入路径。
      unavailable = true;
      return mode(true);
    }
    renderList();
    updateAction();
  }

  view.browse.onclick = () => {
    mode(false);
    if (!directory) navigate();
  };
  view.manual.onclick = () => mode(true);
  view.home.onclick = () => navigate();
  view.up.onclick = () => navigate(directory.parentPath);
  showHidden.onchange = renderList;
  view.field.oninput = updateAction;
  view.field.onkeydown = event => {
    if (!multiple && event.key === 'Enter' && !event.isComposing) submit.click();
  };
  mode(false);
  navigate();
  return () => {
    if (directory && !loading) renderList();
    renderSelection();
  };
}
