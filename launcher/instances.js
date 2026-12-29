import qrcode from 'qrcode-generator';
import { $, element, button, duration } from './dom.js';
import { icon } from './icons.js';
import { invoke } from './api.js';
import { state, busy, pending, timeAnchors, summaryAnchor } from './state.js';
import { locale, t } from './i18n.js';

const displayName = instance =>
  instance.kind === 'daily' && instance.name === 'Default' ? t('launcher.instances.defaultName') : instance.name;

// 默认说明随界面语言切换，只在表单中回填用户保存的内容。
const defaultDescription = instance =>
  instance?.kind === 'daily' ? t('launcher.instances.localDescription') : t('launcher.instances.customDescription');

// 实例相关视图持有筛选和弹窗状态，操作由统一入口执行。
export function createInstances({ act, render, notice }) {
  let editing = null,
    filter = 'all';
  const cardCache = new Map();
  const phases = {
    stopped: 'launcher.status.disconnected',
    connecting: 'launcher.status.connecting',
    waiting: 'launcher.status.waiting',
    attached: 'launcher.status.connected'
  };
  const launchLabels = {
    ready: 'launcher.instances.connect',
    'needs-cdp': 'launcher.instances.restartAndConnect',
    unknown: 'launcher.instances.unavailable'
  };
  function showAddressQr(name, url, lan) {
    // 按点击时卡片展示的地址生成二维码，与复制按钮保持一致。
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    $('address-qr-title').textContent = t('launcher.instances.addressQr', { name });
    $('address-qr-image').src = qr.createDataURL(8);
    $('address-qr-url').textContent = url;
    $('address-qr-hint').hidden = lan;
    $('address-qr-dialog').showModal();
  }

  function instanceCard(instance, runtime) {
    const action = pending.get(instance.id),
      running = runtime.running,
      phase = action === 'launch' && !running ? 'connecting' : runtime.connection.phase;
    const card = element('article', 'instance-card' + (running ? ' running' : ''));
    card.dataset.instance = instance.id;
    const main = element('div', 'instance-main'),
      graphic = element('div', 'instance-icon');
    graphic.append(icon(instance.kind === 'daily' ? 'monitor' : 'account', 20));
    const copy = element('div', 'instance-copy'),
      line = element('div', 'title-line');
    const name = displayName(instance);
    line.append(element('h3', '', name));
    if (instance.kind === 'daily') line.append(element('span', 'badge local-badge', t('launcher.instances.filterLocal')));
    const info = runtime.installedVersion;
    const versionTag = element('span', 'badge', info?.version || t('launcher.instances.unknownVersion'));
    // 日期来自当前卡片所用的客户端文件，按本地时区显示。
    if (info?.modified_seconds != null) {
      const date = new Date(info.modified_seconds * 1000);
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      versionTag.title = t('launcher.instances.versionDate', { date: `${date.getFullYear()}-${month}-${day}` });
    }
    line.append(versionTag);
    const description = element('p', '', instance.description || defaultDescription(instance));
    description.title = description.textContent;
    copy.append(line, description);
    if (runtime.localStateError)
      copy.append(element('p', 'instance-error', runtime.localStateError));
    const actions = element('div', 'card-actions'),
      status = element(
        'span',
        'instance-state' + (phase === 'attached' ? ' online' : ''),
        t(phases[phase] || phase)
      );
    status.prepend(element('span', 'status-dot'));
    actions.append(status);
    if (action === 'launch' || action === 'disconnect') {
      actions.append(
        button(
          t(action === 'disconnect' ? 'launcher.instances.stopping' : 'launcher.instances.starting'),
          () => {},
          null
        )
      );
    } else if (running) {
      actions.append(
        button(
          t('launcher.instances.openWeb'),
          () => act('open', { id: instance.id, url: runtime.url }),
          'external',
          'button primary compact'
        )
      );
      actions.append(
        button(
          instance.kind === 'daily' ? t('launcher.instances.disconnect') : t('launcher.instances.stop'),
          () => act('disconnect', { id: instance.id }),
          'stop',
          instance.kind === 'daily' ? 'button secondary compact' : 'button destructive compact'
        )
      );
    } else {
      // 本机按实际进程状态提示操作；点击后仍由后端复核并确认重启。
      const local = instance.kind === 'daily' ? runtime.localState : 'stopped';
      const launch = button(
        t(launchLabels[local] ?? 'launcher.instances.start'),
        () => act('launch', { id: instance.id }),
        local === 'ready' ? 'link' : 'play',
        `button ${local === 'needs-cdp' ? 'warning' : local === 'unknown' ? 'secondary' : 'primary'} compact`
      );
      if (local === 'unknown') launch.disabled = true;
      actions.append(launch);
      if (local === 'needs-cdp') status.lastChild.textContent = t('launcher.instances.cdpRequired');
    }
    const menu = element('details', 'item-menu'),
      trigger = element('summary', 'icon-button small');
    trigger.setAttribute('aria-label', t('launcher.instances.moreForInstance', { name }));
    trigger.title = t('launcher.instances.more');
    trigger.append(icon('more'));
    const popup = element('div', 'menu-content');
    popup.append(
      button(
        t('launcher.instances.edit'),
        () => {
          menu.open = false;
          openDialog(instance);
        },
        'edit',
        'menu-item'
      )
    );
    if (instance.kind !== 'daily')
      popup.append(
        button(
          t('launcher.instances.copyRules'),
          async () => {
            menu.open = false;
            await act('reuse-rules', { id: instance.id });
          },
          'logs',
          'menu-item'
        )
      );
    if (instance.kind !== 'daily')
      popup.append(
        button(
          t('launcher.instanceRemoval.title'),
          () => {
            menu.open = false;
            openRemoveDialog(instance);
          },
          'trash',
          'menu-item danger'
        )
      );
    // 运行中的实例保留菜单入口，但编辑和移除均不可操作。
    for (const item of popup.querySelectorAll('button')) {
      item.disabled = busy || running;
      if (running) item.title = t('launcher.instances.stopBeforeEditing');
    }
    menu.append(trigger, popup);
    menu.addEventListener('toggle', () => {
      if (menu.open) {
        menu.classList.remove('up');
        menu.classList.toggle('up', popup.getBoundingClientRect().bottom > innerHeight - 12);
      }
    });
    actions.append(menu);
    main.append(graphic, copy, actions);
    const footer = element('div', 'instance-footer'),
      address = element('div', 'instance-address');
    const scope = element('div', 'segments');
    for (const [label, lan] of [
      [t('launcher.instances.accessLocal'), false],
      [t('launcher.instances.accessLan'), true]
    ]) {
      const choice = button(
        label,
        () => changeAccess(instance, lan),
        null,
        instance.lan === lan || (!instance.lan && !lan) ? 'selected' : ''
      );
      scope.append(choice);
    }
    address.append(scope);
    const url = element('code', '', runtime.url);
    address.append(icon('link', 14));
    if (instance.lan && runtime.lanAddresses?.length) {
      // 保留完整网址，原生下拉菜单中展示 IP 和网卡名。
      const picker = element('label', 'address-picker');
      const select = element('select');
      select.setAttribute('aria-label', t('launcher.instances.selectAddress', { name }));
      const current = new URL(runtime.url).hostname;
      for (const item of runtime.lanAddresses) {
        const option = element('option', '', `${item.ip}  (${item.name})`);
        option.value = item.ip;
        option.selected = item.ip === current;
        select.append(option);
      }
      select.disabled = busy || !!action;
      select.onchange = () => act('edit', { id: instance.id, lanAddress: select.value });
      picker.append(url, select);
      address.append(picker);
    } else {
      address.append(url);
    }
    const copyUrl = button(
      '',
      async () => {
        try {
          await invoke('action', {
            action: 'copy-url',
            payload: { id: instance.id, url: runtime.url }
          });
          notice(t('launcher.instances.addressCopied'));
        } catch (error) {
          notice(String(error), true);
        }
      },
      'copy',
      'icon-button small'
    );
    copyUrl.title = t('launcher.instances.copyAddress', { name });
    copyUrl.setAttribute('aria-label', copyUrl.title);
    address.append(copyUrl);
    const showQr = button(
      '',
      () => showAddressQr(name, runtime.url, instance.lan),
      'qr',
      'icon-button small'
    );
    showQr.title = t('launcher.instances.addressQr', { name });
    showQr.setAttribute('aria-label', showQr.title);
    showQr.setAttribute('aria-haspopup', 'dialog');
    address.append(showQr);
    const metrics = element('div', 'instance-metrics');
    const sessions = t('launcher.instances.sessionCount', { count: runtime.clients });
    metrics.append(
      runtime.clients > 0
        ? button(
            sessions,
            () => openConnections(instance.id),
            null,
            'connection-link'
          )
        : element('span', '', sessions)
    );
    const uptime = element('span', 'mono', running ? duration(runtime.uptimeSeconds) : t('launcher.status.stopped'));
    uptime.dataset.uptime = instance.id;
    metrics.append(uptime);
    footer.append(address, metrics);
    card.append(main, footer);
    // 同一实例操作期间锁定本卡片，其他实例仍可响应。
    if (action) for (const item of card.querySelectorAll('button')) item.disabled = true;
    return card;
  }
  let connectionInstance = null,
    connectionListKey = '';
  function openConnections(id) {
    connectionInstance = id;
    renderConnections();
    $('connections-dialog').showModal();
  }
  function renderConnections() {
    const list = $('connections-list');
    const connections = [...(state?.runtimes[connectionInstance]?.connections || [])].sort((a, b) =>
      a.client.localeCompare(b.client)
    );
    // 状态轮询时保留条目与按钮焦点，只有会话列表变化才重建。
    const key = JSON.stringify([locale(), connectionInstance, connections, busy, pending.has(connectionInstance)]);
    if (key === connectionListKey) return;
    connectionListKey = key;
    list.replaceChildren();
    if (!connections.length) list.append(element('p', 'muted', t('launcher.instances.noSessions')));
    for (const item of connections) {
      const row = element('div', 'connection-row'),
        graphic = element('span', 'connection-avatar'),
        copy = element('div', 'connection-copy');
      graphic.append(icon('monitor', 18));
      copy.append(
        element('strong', 'mono', item.address),
        element('span', '', t('launcher.instances.tabsSharingSession', { count: item.tabs }))
      );
      const remove = button(
        t('common.remove'),
        () => act('remove-connection', { id: connectionInstance, client: item.client }),
        'trash',
        'button secondary compact connection-remove'
      );
      remove.disabled = busy || pending.has(connectionInstance);
      remove.setAttribute('aria-label', t('launcher.instances.removeSession', { address: item.address }));
      row.append(graphic, copy, remove);
      list.append(row);
    }
  }
  $('close-address-qr').onclick = () => $('address-qr-dialog').close();
  $('close-connections').onclick = () => $('connections-dialog').close();
  let removingInstance = null;
  function openRemoveDialog(instance) {
    if (state.runtimes[instance.id]?.running) return;
    removingInstance = instance;
    $('remove-description').textContent = t('launcher.instanceRemoval.confirm', { name: displayName(instance) });
    $('remove-data').checked = false;
    $('remove-warning').hidden = true;
    $('remove-error').hidden = true;
    $('remove-dialog').showModal();
    $('cancel-remove').focus();
  }
  $('remove-data').onchange = () => {
    $('remove-warning').hidden = !$('remove-data').checked;
  };
  $('cancel-remove').onclick = $('close-remove').onclick = () => {
    if (!busy && !pending.has(removingInstance?.id)) $('remove-dialog').close();
  };
  $('remove-dialog').addEventListener('cancel', (event) => {
    if (busy || pending.has(removingInstance?.id)) event.preventDefault();
  });
  $('confirm-remove').onclick = async () => {
    if (!removingInstance || busy || pending.has(removingInstance.id)) return;
    const controls = [...$('remove-dialog').querySelectorAll('button,input')];
    controls.forEach((node) => (node.disabled = true));
    try {
      const ok = await act('remove', {
        id: removingInstance.id,
        deleteData: $('remove-data').checked
      });
      if (ok) {
        $('remove-dialog').close();
        removingInstance = null;
      } else {
        $('remove-error').textContent = $('notice').textContent;
        $('remove-error').hidden = false;
      }
    } finally {
      controls.forEach((node) => (node.disabled = false));
    }
  };
  // 首次开放时一起提交密码和访问范围，取消弹窗不改变实例配置。
  const lanDialog = $('lan-dialog');
  function changeAccess(instance, lan) {
    const id = instance.id;
    if (!lan || instance.hasAccessPassword) return act('edit', { id, lan });
    $('lan-title').textContent = t('launcher.instanceForm.setPassword', { name: displayName(instance) });
    $('lan-error').hidden = true;
    $('lan-form').onsubmit = async (event) => {
      event.preventDefault();
      if (await act('edit', { id, lan, password: $('lan-password').value })) {
        lanDialog.close();
      } else {
        $('lan-error').textContent = $('notice').textContent;
        $('lan-error').hidden = false;
      }
    };
    lanDialog.showModal();
    $('lan-password').focus();
  }
  $('cancel-lan').onclick = () => lanDialog.close();
  lanDialog.onclose = () => $('lan-form').reset();
  function openDialog(instance) {
    if (instance && state?.runtimes[instance.id]?.running) return;
    $('instance-password').value = '';
    editing = instance;
    // 新建实例与旧配置共用宿主提供的默认时长。
    $('instance-session-hours').value = instance?.sessionDurationHours ?? state.config.defaultSessionDurationHours;
    $('dialog-title').textContent = instance ? t('launcher.instances.edit') : t('launcher.instances.add');
    $('instance-name').value = instance?.name || '';
    $('instance-description').value = instance?.description || '';
    $('instance-description').placeholder = defaultDescription(instance);
    $('new-instance-hint').textContent = instance
      ? t('launcher.instanceForm.editHint')
      : t('launcher.instanceForm.addHint');
    $('dialog-error').hidden = true;
    // 未设密码的默认实例和自建实例使用相同提示。
    $('instance-password').placeholder = instance?.hasAccessPassword
      ? t('launcher.instanceForm.keepPassword')
      : t('launcher.instanceForm.passwordOptional');
    for (const [field, value] of [
      ['instance-port', instance?.port],
      ['instance-web-port', instance?.webPort]
    ]) {
      $(field).value = value ?? '';
      $(field).placeholder = t('launcher.instanceForm.assignPort');
      $(field).required = Boolean(instance);
    }
    $('instance-executable').value = instance?.executable || '';
    const paths = $('instance-paths');
    paths.replaceChildren();
    const daily = instance?.kind === 'daily';
    const entries = daily
      ? [
          [t('launcher.instanceForm.userData'), t('launcher.instanceForm.defaultUserData')],
          [t('launcher.instanceForm.codexConfig'), t('launcher.instanceForm.defaultCodexConfig')]
        ]
      : [
          [t('launcher.instanceForm.userData'), instance?.profile],
          [t('launcher.instanceForm.codexConfig'), instance?.home]
        ];
    for (const [title, path] of entries) {
      const row = element('div', 'path-item'),
        graphic = element('span', 'path-icon'),
        copy = element('div', 'path-copy');
      graphic.append(icon('folder', 16));
      copy.append(
        element('strong', '', title),
        element('span', path && !daily ? 'mono' : '', path || t('launcher.instanceForm.generatedOnCreate'))
      );
      row.append(graphic, copy);
      paths.append(row);
    }
    $('instance-dialog').showModal();
    $('instance-name').focus();
  }
  $('add').onclick = () => openDialog(null);
  $('close-dialog').onclick = $('cancel-dialog').onclick = () => $('instance-dialog').close();
  $('instance-form').onsubmit = async (event) => {
    event.preventDefault();
    const payload = {
      name: $('instance-name').value.trim(),
      description: $('instance-description').value.trim(),
      sessionDurationHours: $('instance-session-hours').valueAsNumber,
      password: $('instance-password').value
    };
    payload.executable = $('instance-executable').value.trim();
    if ($('instance-port').value) payload.port = $('instance-port').valueAsNumber;
    if ($('instance-web-port').value) payload.webPort = $('instance-web-port').valueAsNumber;
    if (editing) payload.id = editing.id;
    if (await act(editing ? 'edit' : 'add', payload)) $('instance-dialog').close();
  };
  for (const node of document.querySelectorAll('[data-filter]'))
    node.onclick = () => {
      filter = node.dataset.filter;
      for (const item of document.querySelectorAll('[data-filter]'))
        item.classList.toggle('selected', item === node);
      if (state) render(state);
    };
  $('search').oninput = () => {
    if (state) render(state);
  };
  document.addEventListener('click', (event) => {
    for (const menu of document.querySelectorAll('.item-menu[open]'))
      if (!menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape')
      for (const menu of document.querySelectorAll('.item-menu[open]')) menu.open = false;
  });
  function tickTimes(page) {
    if (!state || page !== 'instances') return;
    const now = performance.now();
    $('app-uptime').textContent = duration(
      summaryAnchor === null ? 0 : (now - summaryAnchor) / 1000
    );
    for (const node of document.querySelectorAll('[data-uptime]')) {
      const runtime = state.runtimes[node.dataset.uptime];
      node.textContent = runtime?.running
        ? duration(
            timeAnchors.has(node.dataset.uptime)
              ? (now - timeAnchors.get(node.dataset.uptime).origin) / 1000
              : runtime.uptimeSeconds
          )
        : t('launcher.status.stopped');
    }
  }
  function updateCard(instance, r) {
    const { id } = instance;
    const key = JSON.stringify([locale(), instance, r.running, r.connection.phase, r.clients,
      r.url, r.lanAddresses, r.installedVersion, r.localState, r.localStateError, busy, pending.get(id)]);
    let entry = cardCache.get(id);
    if (entry?.key !== key) {
      const node = instanceCard(instance, r);
      entry?.node.replaceWith(node);
      entry = { key, node, instance };
      cardCache.set(id, entry);
    }
    return entry.node;
  }
  return {
    tickTimes,
    render(value, changed) {
      if ((!changed || changed.has(connectionInstance)) && $('connections-dialog').open) renderConnections();
      const { config, runtimes, summary } = value;
      $('header-state').textContent = summary.runningInstances
        ? t('launcher.overview.runningSummary', { count: summary.runningInstances })
        : t('launcher.status.stopped');
      $('header-state').dataset.phase = summary.connectedInstances
        ? 'attached'
        : summary.runningInstances
          ? 'connecting'
          : 'stopped';
      $('running-count').textContent = summary.runningInstances;
      $('connected-count').textContent = summary.connectedInstances;
      $('connection-count').textContent = summary.connections;
      $('app-uptime').textContent = duration(
        summaryAnchor === null ? 0 : (performance.now() - summaryAnchor) / 1000
      );
      // 推送不改变排序和筛选，只处理当前可见的变化卡片。
      if (changed) {
        for (const id of changed) {
          const entry = cardCache.get(id);
          if (entry) updateCard(entry.instance, runtimes[id]);
        }
        return;
      }
      $('instance-count').textContent = config.instances.length;
      const search = $('search').value.trim().toLowerCase();
      // 按实例复用节点，计时和重试次数变化不打断其他卡片的菜单与焦点。
      const cards = $('cards');
      const visible = new Set();
      for (const instance of config.instances) {
        if (filter !== 'all' && instance.kind !== filter) continue;
        if (![instance.name, displayName(instance)].some(name => name.toLowerCase().includes(search))) continue;
        const { id } = instance;
        const node = updateCard(instance, runtimes[id]);
        const current = cards.children[visible.size];
        if (current !== node) cards.insertBefore(node, current ?? null);
        visible.add(id);
      }
      for (const [id, entry] of cardCache) {
        if (visible.has(id)) continue;
        entry.node.remove();
        cardCache.delete(id);
      }
      cards.querySelector('.empty-state')?.remove();
      if (!visible.size) {
        const empty = element('div', 'empty-state');
        empty.append(
          icon('search', 26),
          element('strong', '', t('launcher.instances.empty')),
          element('p', '', t('launcher.instances.emptyHint'))
        );
        cards.append(empty);
      }
    }
  };
}
