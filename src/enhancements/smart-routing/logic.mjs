import { t } from './i18n.mjs';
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
// Auto 只在当前页面内保存，虚拟名称不会写入本机配置或发送到真实模型接口。
export class AutoRouter {
  constructor(settings, storage = null) {
    this.settings = settings; this.storage = storage; this.pending = new Map(); this.catalog = []; this.defaultAuto = false; this.threads = new Set(); this.lastRoute = null;
    try { const saved = JSON.parse(storage?.getItem('oc.auto') || '{}'); this.defaultAuto = !!saved.enabled; this.threads = new Set(saved.threads || []); } catch {}
  }
  update(settings) { this.settings = settings; if (!settings.enhancements.smartRouting) { this.defaultAuto = false; this.threads.clear(); this.save(); } }
  save() { this.storage?.setItem('oc.auto', JSON.stringify({ enabled: this.defaultAuto, threads: [...this.threads].slice(-200) })); }
  isAutomatic(message) {
    const params=message?.request?.params || {};
    return this.settings.enhancements.smartRouting && params.ephemeral !== true && (params.model===AUTO_MODEL || this.defaultAuto || this.threads.has(params.threadId));
  }
  before(message, selectedRoute) {
    if (message?.type !== 'mcp-request' || !message.request) return { message };
    const request = message.request, method = request.method, params = { ...request.params }, enabled = this.settings.enhancements.smartRouting;
    // 用户在官方选择器调整真实模型时退出自动模式。
    if(method==='thread/settings/update' && params.model && params.model!==AUTO_MODEL){this.defaultAuto=false;this.threads.delete(params.threadId);this.save();}
    let auto = false;
    // 热关闭时，旧页面仍可能提交 Auto；虚拟值始终留在网页端。
    if (method === 'config/batchWrite' && params.edits?.some(edit => edit.keyPath === 'model' && edit.value === AUTO_MODEL)) {
      this.defaultAuto = enabled; this.save(); params.edits = params.edits.filter(edit => !['model','model_reasoning_effort'].includes(edit.keyPath));
      if (!params.edits.length) return { response: { type: 'mcp-response', hostId: message.hostId, requestMethod: method, message: { id: request.id, result: { status: 'ok', version: params.expectedVersion ?? null } } } };
    } else if (method === 'config/batchWrite' && params.edits?.some(edit => edit.keyPath === 'model' && edit.value !== AUTO_MODEL)) { this.defaultAuto = false; this.save(); }
    if (method === 'config/value/write' && params.keyPath === 'model') {
      this.defaultAuto = enabled && params.value === AUTO_MODEL; this.save();
      if (params.value === AUTO_MODEL) return { response: { type: 'mcp-response', hostId: message.hostId, requestMethod: method, message: { id: request.id, result: { status: 'ok', version: params.expectedVersion ?? null } } } };
    }
    if (['thread/start','thread/resume','thread/settings/update','turn/start'].includes(method)) {
      auto = params.model === AUTO_MODEL || this.isAutomatic(message);
      if (auto) {
        const text = (params.input || []).filter(item => ['text','input_text'].includes(item.type)).map(item => item.text || '').join('\n');
        const route = selectedRoute || chooseRoute(text, this.settings.routing, this.catalog, params.model !== AUTO_MODEL ? params.model : undefined);
        params.model = route.model;
        if (method === 'turn/start' || method === 'thread/settings/update') params.effort = route.effort;
        if (params.config?.model === AUTO_MODEL) params.config = { ...params.config, model: route.model };
        this.lastRoute = route;
        if (enabled && params.threadId) this.threads.add(params.threadId);
      } else if (params.model && params.threadId) this.threads.delete(params.threadId);
      this.save();
    }
    this.pending.set(requestKey(request.id, message.hostId), { method, params, auto: enabled && auto });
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
    if (metadata.method === 'config/read' && result.config && enabled && this.defaultAuto) result.config = { ...result.config, model: AUTO_MODEL };
    if (metadata.auto && result.thread?.id) { this.threads.add(result.thread.id); this.save(); }
    if (enabled && (metadata.auto || this.threads.has(metadata.params.threadId)) && Object.hasOwn(result, 'model')) result.model = AUTO_MODEL;
    return { ...message, message: { ...message.message, result } };
  }
}
