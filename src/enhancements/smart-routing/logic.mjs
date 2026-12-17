import { t } from './i18n.mjs';
import { creationDraft } from './thread-context.mjs';
import { routedMode } from './route-params.mjs';
export const AUTO_MODEL = 'opencodex-auto';
export const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];
export function taskTier(text) {
  const value = String(text || '');
  if (value.length > 1800 || /架构|重构|多模块|并发|性能|迁移|architecture|refactor|concurrency|migration|security review/i.test(value)) return 'deep';
  if (value.length < 160 && /翻译|改名|格式|文案|注释|拼写|问候|hello|rename|typo|format|translate/i.test(value)) return 'economy';
  return 'balanced';
}
// 设置页与实际调度共用模型支持的强度及默认值。
export function supportedEfforts(item) {
  return item?.supportedReasoningEfforts?.map(entry =>
    typeof entry === 'string' ? entry : entry.reasoningEffort
  ) ?? [];
}
export function resolveEffort(item, selected, suggestion) {
  // 自动档位优先采用分类建议，本地规则、分类器自身及回退调用使用模型默认值。
  if (selected === 'auto') selected = suggestion || item?.defaultReasoningEffort || 'medium';
  const allowed = supportedEfforts(item);
  if (!allowed.length || allowed.includes(selected)) return selected;
  return allowed.includes(item.defaultReasoningEffort) ? item.defaultReasoningEffort : allowed[0];
}
export function chooseRoute(text, routing, catalog, fallback, selectedTier, suggestion) {
  const tier = selectedTier || taskTier(text), selected = routing[tier] || {};
  const model = selected.model || fallback || catalog.find(item => item.isDefault)?.model || catalog[0]?.model;
  if (!model || model === AUTO_MODEL) throw Error(t('enhancements.smartRouting.errors.noAvailableModel'));
  const item = catalog.find(item => item.model === model || item.id === model);
  const effort = resolveEffort(item, selected.effort, suggestion);
  // 记录本轮强度的来源，避免用户更改设置后影响历史轮次的显示。
  return { tier, model, effort, autoEffort: selected.effort === 'auto' };
}
function requestKey(id, hostId) { return JSON.stringify([hostId, typeof id, id]); }
const selectionVersion = 2;
// Auto 只在当前页面内保存，虚拟名称不会写入本机配置或发送到真实模型接口。
export class AutoRouter {
  constructor(settings, storage = null, getThreadId = () => null, submittedIdentity) {
    this.settings = settings;
    this.storage = storage;
    this.getThreadId = getThreadId;
    this.submittedIdentity = submittedIdentity;
    this.pending = new Map();
    this.catalog = [];
    this.lastRoute = null;
    this.homeDraft = { id: null, active: false };
    this.visibleThread = undefined;
    this.threads = new Map();
    this.aliases = new Map();
    try {
      const saved = JSON.parse(storage?.getItem('oc.auto') || 'null');
      // 旧版恢复会话时会把全局 Auto 写入 threads，无法从中区分用户的主动选择。
      if (saved?.version === selectionVersion) {
        this.homeDraft.active = saved.draft;
        this.threads = new Map(saved.threads.map(id => [id, true]));
        this.aliases = new Map(saved.aliases);
      } else if (saved) this.save();
    } catch {}
  }
  update(settings) {
    this.settings = settings;
    if (!settings.enhancements.smartRouting) {
      this.homeDraft = { id: null, active: false };
      this.visibleThread = undefined;
      this.threads = new Map();
      this.aliases.clear();
      this.save();
    }
  }
  save() {
    const threads = [...this.threads].filter(([, active]) => active).map(([id]) => id).slice(-200);
    // 创建后原生地址栏可能仍保留临时 ID，重新挂载也需要同一份映射。
    const aliases = [...this.aliases].slice(-200);
    this.storage?.setItem('oc.auto', JSON.stringify({ version: selectionVersion, draft: this.defaultAuto, threads, aliases }));
  }
  get defaultAuto() {
    return this.homeDraft.id === null && this.homeDraft.active;
  }
  // 新建和重新打开会话共用同一份映射。正式 ID 已有选择时，旧临时记录不能覆盖它。
  bindThread({ clientId, threadId }, active) {
    const selection = this.threads.get(clientId) ?? active;
    const migrate = !this.threads.has(threadId) && selection !== undefined;
    if (!migrate && clientId && this.aliases.get(clientId) === threadId) return;
    if (migrate) this.threads.set(threadId, selection);
    if (clientId) {
      this.aliases.set(clientId, threadId);
      this.threads.delete(clientId);
    }
    this.save();
  }
  moveHomeSelection(id) {
    if (!id || !this.defaultAuto || this.threads.has(id) || this.aliases.has(id)) return;
    // 原地补齐 ID，让已经发出、还在等待回包的创建请求也能识别这份草稿。
    this.homeDraft.id = id;
    this.threads.set(id, true);
    this.save();
  }
  currentThread(clientThreadId) {
    const previous = this.visibleThread;
    const current = this.getThreadId(identity => this.bindThread(identity));
    this.visibleThread = current;
    if (current === null) return this.homeDraft.id;
    // 发送可能先跳转再创建。请求和重绘交错时，优先关联请求指定的草稿。
    if (previous === null) this.moveHomeSelection(creationDraft(clientThreadId, current));
    if (this.homeDraft.id !== null) this.homeDraft = { id: null, active: false };
    return current;
  }
  draftSelection(clientThreadId) {
    const current = this.currentThread(clientThreadId);
    const id = creationDraft(clientThreadId, current);
    // 请求先于页面跳转时立即关联请求中的 ID。停留在首页期间仍可切换或重试该草稿。
    if (current === null) this.moveHomeSelection(id);
    // 只有仍在首页的无 ID 请求可以沿用首页选择。
    return { id, active: id === null ? current === null && this.defaultAuto : this.usesAuto(id) };
  }
  // 菜单和请求都通过同一份映射访问正式会话，临时 ID 不再单独保存选择。
  usesAuto(threadId) {
    if (!this.settings.enhancements.smartRouting) return false;
    const id = threadId === undefined ? this.currentThread() : threadId;
    // 消息可能先于页面重绘到达，按正式 ID 补齐关联后再决定是否分类。
    if (threadId && !this.threads.has(threadId)) {
      const identity = this.submittedIdentity?.(threadId);
      if (identity?.threadId === threadId) this.bindThread(identity);
    }
    return id === null ? this.defaultAuto : this.threads.get(this.aliases.get(id) ?? id) === true;
  }
  setAuto(active, threadId = this.currentThread()) {
    if (threadId === undefined) return;
    if (threadId === null) this.homeDraft = { id: null, active };
    else this.threads.set(this.aliases.get(threadId) ?? threadId, active);
    this.save();
  }
  beginCreation({ id, active }) {
    // 原生模型的具名草稿也要建立映射，以便创建后能在临时地址切换 Auto。
    if (id === null && !active) return;
    // 分类、取消和创建失败都保留草稿。创建结果与首条消息只允许完成一次迁移。
    const choices = this.threads;
    const draft = id === this.homeDraft.id ? this.homeDraft : { id };
    let bound = false;
    return threadId => {
      if (bound || choices !== this.threads) return;
      bound = true;
      if (draft === this.homeDraft) this.homeDraft = { id: null, active: false };
      this.bindThread({ clientId: draft.id, threadId }, active);
    };
  }
  isAutomatic(message) {
    const { method, params = {} } = message?.request ?? {};
    if (!this.settings.enhancements.smartRouting || params.ephemeral) return false;
    return params.model === AUTO_MODEL || (method === 'thread/start'
      ? this.draftSelection(params.clientThreadId).active : this.usesAuto(params.threadId));
  }
  before(message, selectedRoute) {
    if (message?.type !== 'mcp-request' || !message.request) return { message };
    const request = message.request, method = request.method, params = { ...request.params }, enabled = this.settings.enhancements.smartRouting;
    // 用户在官方选择器调整真实模型时退出自动模式。
    if (method === 'thread/settings/update' && params.model && params.model !== AUTO_MODEL)
      this.setAuto(false, params.threadId);
    let auto = false, onCreated;
    // 热关闭时，旧页面仍可能提交 Auto；虚拟值始终留在网页端。
    if (method === 'config/batchWrite' && params.edits?.some(edit => edit.keyPath === 'model' && edit.value === AUTO_MODEL)) {
      this.setAuto(enabled, params.threadId);
      params.edits = params.edits.filter(edit => !['model','model_reasoning_effort'].includes(edit.keyPath));
      if (!params.edits.length) return { response: { type: 'mcp-response', hostId: message.hostId, requestMethod: method, message: { id: request.id, result: { status: 'ok', version: params.expectedVersion ?? null } } } };
    } else if (method === 'config/batchWrite' && params.edits?.some(edit => edit.keyPath === 'model' && edit.value !== AUTO_MODEL)) {
      this.setAuto(false, params.threadId);
    }
    if (method === 'config/value/write' && params.keyPath === 'model') {
      this.setAuto(enabled && params.value === AUTO_MODEL, params.threadId);
      if (params.value === AUTO_MODEL) return { response: { type: 'mcp-response', hostId: message.hostId, requestMethod: method, message: { id: request.id, result: { status: 'ok', version: params.expectedVersion ?? null } } } };
    }
    if (['thread/start','thread/resume','thread/settings/update','turn/start'].includes(method)) {
      const draft = method === 'thread/start' && enabled && !params.ephemeral
        ? this.draftSelection(params.clientThreadId) : null;
      auto = params.model === AUTO_MODEL || (draft ? draft.active : this.isAutomatic(message));
      if (draft) onCreated = this.beginCreation({ ...draft, active: auto });
      if (auto) {
        const text = (params.input || []).filter(item => ['text','input_text'].includes(item.type)).map(item => item.text || '').join('\n');
        const route = selectedRoute || chooseRoute(text, this.settings.routing, this.catalog, params.model !== AUTO_MODEL ? params.model : undefined);
        params.model = route.model;
        if (method === 'turn/start' || method === 'thread/settings/update') params.effort = route.effort;
        // 旧协议允许同时携带协作模式和顶层参数，两处必须提交同一模型。
        if (params.collaborationMode) params.collaborationMode = routedMode(params.collaborationMode, route);
        if (params.config?.model === AUTO_MODEL) params.config = { ...params.config, model: route.model };
        this.lastRoute = route;
        if (enabled && request.params.model === AUTO_MODEL && params.threadId) this.setAuto(true, params.threadId);
      }
    }
    this.pending.set(requestKey(request.id, message.hostId), { method, params, auto: enabled && auto, onCreated });
    if (this.pending.size > 2048) this.pending.delete(this.pending.keys().next().value);
    return { message: { ...message, request: { ...request, params } } };
  }
  after(message) {
    if (message?.type !== 'mcp-response') return message;
    const metadata = this.pending.get(requestKey(message.message?.id, message.hostId)); if (!metadata) return message;
    this.pending.delete(requestKey(message.message.id, message.hostId));
    if (!message.message.result) return message;
    const result = { ...message.message.result }, enabled = this.settings.enhancements.smartRouting;
    if (metadata.method === 'model/list' && Array.isArray(result.data)) {
      const actual = result.data.filter(item => item.model !== AUTO_MODEL); this.catalog = [...new Map([...this.catalog, ...actual].map(item => [item.model, item])).values()];
      // 沿用当前模型的能力字段，提供有效强度选项，避免官方选择器过滤不完整记录。
      if (enabled && !metadata.params.cursor) result.data = [{ ...actual.find(item=>item.isDefault), id: AUTO_MODEL, model: AUTO_MODEL, isDefault:false, displayName: 'Auto · OpenCodex', description: t('enhancements.smartRouting.model.autoDescription'), hidden: false, supportedReasoningEfforts: [{reasoningEffort:'medium',description:'由 OpenCodex 自动选择实际推理强度'}], defaultReasoningEffort: 'medium' }, ...actual];
    }
    if (metadata.method === 'config/read' && result.config && this.usesAuto(metadata.params.threadId)) result.config = { ...result.config, model: AUTO_MODEL };
    // 只在创建成功时转移草稿选择，恢复已有会话的迟到响应不能覆盖手动选择。
    const createdId = result.thread?.id ?? result.threadId;
    if (createdId) metadata.onCreated?.(createdId);
    const threadId = createdId ?? metadata.params.threadId;
    if (enabled && (threadId ? this.usesAuto(threadId) : metadata.auto) && Object.hasOwn(result, 'model')) result.model = AUTO_MODEL;
    return { ...message, message: { ...message.message, result } };
  }
}
