import { createI18n } from '../../i18n.mjs';

// 同一语义键对应简体中文和英文文案。
export const messages = {
  'enhancements.smartRouting.prompt.edit': ["编辑分类提示语", "Edit classification prompt"],
  'enhancements.smartRouting.prompt.title': ["{tier} · 分类提示语", "{tier} · Classification prompt"],
  'enhancements.smartRouting.prompt.hint': ["描述哪些任务适合此档位。仅在使用模型分类时生效。", "Describe which tasks fit this tier. Applies to model classification only."],
  'enhancements.smartRouting.prompt.reset': ["恢复默认", "Restore default"],
  'enhancements.smartRouting.prompt.save': ["保存", "Save"],
  'enhancements.smartRouting.prompt.economy': ["适用于范围明确、风险低、步骤清晰，几乎无需推理的任务。例如简单问答、翻译、修改文案、调整格式、变量改名、查看状态或简要总结已完成的工作。需要分析原因或判断方案时，选择更高档位。", "Use for bounded, low-risk work with obvious steps and little inference, such as simple questions, translation, copy edits, formatting, renaming variables, checking status or summarizing completed work. Choose a higher tier when diagnosis or design decisions are required."],
  'enhancements.smartRouting.prompt.balanced': ["适用于需求清晰、解决方法成熟、影响范围可控的常规工程任务。例如沿用现有模式实现功能、修复原因明确的缺陷、局部重构或编写常规测试。需要跨模块分析、权衡方案或深入排查时，选择深入档位。", "Use for routine engineering work with clear requirements, a conventional solution and limited impact. Examples include implementing a feature using existing patterns, fixing a known defect, local refactoring or writing routine tests. Choose deep for cross-module analysis, design tradeoffs or difficult diagnosis."],
  'enhancements.smartRouting.prompt.deep': ["适用于需要深入推理、跨模块协作、权衡多种方案或严格验证的任务。例如结合日志和源码定位复杂故障、架构设计、大范围重构、迁移与兼容、并发和性能优化，以及需要分析边界条件和失败路径的代码审查。也适用于目标开放、影响重大或存在较多未知因素的系统设计。", "Use for deep reasoning, coordination across components, significant tradeoffs or rigorous verification. Examples include diagnosing failures from logs and code, architecture, broad refactoring, migrations, compatibility, concurrency, performance and reviews of edge cases and failure modes. Include open-ended, high-impact or highly ambiguous system design."],
  'enhancements.smartRouting.title': ["智能调度", "Smart routing"],
  'enhancements.smartRouting.description': ["选择 Auto 后，为每轮任务选择合适的模型与推理强度。", "Select Auto to choose a model and reasoning effort for each request."],
  'enhancements.smartRouting.settings.method': ["分类方式", "Classification method"],
  'enhancements.smartRouting.settings.modelMethod': ["模型分类", "Model"],
  'enhancements.smartRouting.settings.localMethod': ["本地规则", "Local rules"],
  'enhancements.smartRouting.settings.classifierModel': ["分类模型", "Classification model"],
  'enhancements.smartRouting.settings.classifierEffort': ["分类推理强度", "Classification reasoning effort"],
  'enhancements.smartRouting.settings.historyCount': ["分类历史轮数", "Prior turns for classification"],
  'enhancements.smartRouting.settings.fallbackModel': ["回退模型", "Fallback model"],
  'enhancements.smartRouting.settings.fallbackEffort': ["回退推理强度", "Fallback reasoning effort"],
  'enhancements.smartRouting.settings.showRoute': ["显示调度选用的模型与推理强度", "Show the selected model and reasoning effort"],
  'enhancements.smartRouting.settings.historyHint': ["历史来自当前网页发送的消息；模型分类使用临时只读会话。", "History uses messages sent from this page. Model classification runs in a temporary, read-only session."],
  'enhancements.smartRouting.settings.tiers': ["任务档位", "Task tiers"],
  'enhancements.smartRouting.tier.economy': ["经济", "Economy"],
  'enhancements.smartRouting.tier.balanced': ["均衡", "Balanced"],
  'enhancements.smartRouting.tier.deep': ["深入", "Deep"],
  'enhancements.smartRouting.settings.model': ["模型", "Model"],
  'enhancements.smartRouting.settings.effort': ["推理强度", "Reasoning effort"],
  'enhancements.smartRouting.effort.auto': ["auto", "auto"],
  'enhancements.smartRouting.model.autoDescription': ["按任务复杂度选择模型和推理档位", "Choose a model and reasoning effort based on task complexity"],
  'enhancements.smartRouting.model.autoLabel': ["Auto · 智能调度", "Auto · Smart routing"],
  'enhancements.smartRouting.route.generating': ["智能调度: {model}-{effort}（{tier}）", "Smart routing: {model}-{effort} ({tier})"],
  'enhancements.smartRouting.route.tier': ["任务档位", "Task tier"],
  'enhancements.smartRouting.route.fallback': ["分类回退", "Classifier fallback"],
  'enhancements.smartRouting.errors.noAvailableModel': ["智能调度需要可用的真实模型，请先加载模型列表或配置档位", "Smart routing needs an available model. Load the model list or configure a task tier."],
  'enhancements.smartRouting.errors.classifierClosed': ["分类连接已关闭", "The classification connection is closed"],
  'enhancements.smartRouting.errors.classificationTimeout': ["模型分类超时", "Model classification timed out"],
  'enhancements.smartRouting.errors.classificationFailed': ["模型分类请求失败", "Model classification failed"],
  'enhancements.smartRouting.errors.classificationIncomplete': ["模型分类未完成", "Model classification did not finish"],
  'enhancements.smartRouting.errors.modelNotReady': ["分类模型尚未就绪", "The classification model is not ready"],
  'enhancements.smartRouting.errors.temporarySessionFailed': ["分类临时会话创建失败", "Could not create a temporary classification session"],
  'enhancements.smartRouting.errors.invalidClassification': ["模型分类结果无效", "The classification result is invalid"],
};

export const { t } = createI18n(messages);

// 编辑器和分类器共用默认文案，只有用户自定义的内容需要持久化。
export function tierPrompt(tier, routing) {
  return routing?.[tier]?.prompt || t('enhancements.smartRouting.prompt.' + tier);
}
