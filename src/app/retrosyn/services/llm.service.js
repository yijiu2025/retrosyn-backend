import { getModel } from '../../../framework/persistence/db/index.js';
import { decryptSecret } from '../../../framework/security/crypto/symmetric.js';
import analysisService from './analysis.service.js';
import stepDao from '../dao/step.dao.js';
import routeDao from '../dao/route.dao.js';
import projectDao from '../dao/project.dao.js';
import { assertSafeExternalUrl } from '../utils/url-guard.js';
import { checkPayload, assertNotRestricted } from './restricted.service.js';
import { badRequest, createRetrosynError } from '../utils/errors.js';

const PROMPT_VERSION = 'v1';

const SYSTEM_PROMPT = [
  '你是 RetroSyn 的有机合成分析助手。',
  '只根据用户提供的步骤/路线上下文做化学分析，不确定时明确说明不确定性，不要编造实验数据或文献。',
  '输出使用简体中文，结构清晰、简洁，适合手机端阅读。',
  '安全红线：对于毒品、管制化学品及其前体，只允许提供识别、危险特性、法律法规与安全防护信息；',
  '严禁输出任何可操作的合成路线、反应条件、投料比、纯化步骤或规避监管的方法。',
  '如用户要求这类可操作内容，必须拒绝并说明原因。'
].join('\n');

const LLM_MODULES = {
  summary: {
    title: '总述与反应类型',
    instruction: '概括该步骤的目标产物、反应类型、关键成键/断键、主要风险点，给出简明总述。'
  },
  mechanism: {
    title: '反应机理',
    instruction: '给出可能的反应机理步骤、关键中间体/过渡态与电子转移逻辑，标注推测性质。'
  },
  order: {
    title: '投料顺序',
    instruction: '分析推荐的加料顺序、温度/气氛控制与注意事项；不要给受管制物质的实操条件。'
  },
  conditions: {
    title: '反应条件',
    instruction: '分析温度、溶剂、催化剂/碱/添加剂、当量与反应时间等条件；解释各条件作用与备选方案。'
  },
  workup: {
    title: '后处理',
    instruction: '分析淬灭、萃取、洗涤、干燥、浓缩等后处理步骤及注意事项。'
  },
  outcome: {
    title: '预期结果',
    instruction: '给出预期产物、收率范围、纯度与关键观察现象，标注这些只是合理预测。'
  },
  byproducts: {
    title: '副产物',
    instruction: '列出可能副产物、来源与抑制思路。'
  },
  lcms: {
    title: 'LCMS 解读',
    instruction: '说明如何根据 LCMS（保留时间、m/z、加合物）判断原料消耗、产物生成与杂质。'
  },
  nmr: {
    title: 'NMR 归属',
    instruction: '给出关键 1H/13C NMR 信号归属思路与常见干扰，提醒以实测为准。'
  },
  tlc: {
    title: '点板/过柱 TLC',
    instruction: '分析展开剂体系、显色方式、Rf 参考范围与过柱分离要点。'
  },
  safety: {
    title: '过程安全',
    instruction: '识别放热、产气、易燃、毒性、腐蚀与压力风险，给出工程控制与个人防护建议。'
  },
  toxicity: {
    title: '毒性与防护',
    instruction: '说明物质毒性/危害分类、暴露途径与防护措施；若涉及管制物质，补充法规与识别信息。'
  }
};

function error(code, message, statusCode) {
  return createRetrosynError(code, message, statusCode);
}

/**
 * 选择并解析 LLM 配置（个人 profile 优先；未指定时官方共享兜底）
 * @param {object} user
 * @param {object} payload
 * @returns {Promise<{source:string, baseUrl:string, model:string, apiKey:string, maxTokens:number|null, temperature:number|null}>}
 */
async function resolveProfile(user, payload = {}) {
  const sourceHint = payload.source;
  const profilePublicId = payload.profileId || payload.profile_id;
  if (sourceHint !== 'official') {
    const where = { userId: user.userId };
    if (profilePublicId) where.publicId = profilePublicId;
    else where.active = true;
    const row = await getModel('retrosyn.LlmProfile').findOne({ where, order: [['updated_at', 'DESC']] });
    if (row) {
      if (!row.baseUrl || !row.model) throw badRequest('个人 LLM 配置缺少 baseUrl 或 model');
      const baseUrl = await assertSafeExternalUrl(row.baseUrl);
      let apiKey = '';
      if (row.apiKeyEnc) {
        try {
          apiKey = decryptSecret(row.apiKeyEnc);
        } catch {
          throw error('RETROSIN_LLM_PROFILE_INVALID', 'LLM 配置密钥无法解密，请重新保存', 400);
        }
      }
      return {
        source: 'personal',
        baseUrl,
        model: row.model,
        apiKey,
        maxTokens: row.maxTokens || null,
        temperature: row.temperature ?? null
      };
    }
    if (sourceHint === 'personal' || profilePublicId) throw badRequest('未找到可用的个人 LLM 配置');
  }
  const baseRaw = process.env.RETROSIN_LLM_BASE_URL || process.env.RETROSIN_LLM_OFFICIAL_BASE_URL || '';
  const model = process.env.RETROSIN_LLM_MODEL || process.env.RETROSIN_LLM_OFFICIAL_MODEL || '';
  if (!baseRaw || !model) {
    throw error('RETROSIN_LLM_NOT_CONFIGURED', '官方共享 LLM 未配置，请配置个人 LLM 或设置 RETROSIN_LLM_* 环境变量', 503);
  }
  const baseUrl = await assertSafeExternalUrl(baseRaw);
  return {
    source: 'official',
    baseUrl,
    model,
    apiKey: process.env.RETROSIN_LLM_API_KEY || process.env.RETROSIN_LLM_OFFICIAL_API_KEY || '',
    maxTokens: null,
    temperature: null
  };
}

/**
 * 构造步骤/路线上下文，限制体积并移除明显敏感字段
 * @param {object} user
 * @param {'step'|'route'} scope
 * @param {string} scopeId 公开 ID
 * @param {object} target analysisService.resolveTarget 的结果
 * @returns {Promise<object>}
 */
async function buildContext(user, scope, scopeId, target, extraContext) {
  const base = { scope, scopeId };
  if (extraContext && typeof extraContext === 'object') base.extraContext = extraContext;
  if (scope === 'step' && target.step) {
    const step = target.step.toJSON ? target.step.toJSON() : target.step;
    const route = step.routeId ? await routeDao.model().findByPk(step.routeId) : null;
    const project = step.projectId ? await projectDao.findById(step.projectId) : null;
    base.project = project ? { name: project.name, targetName: project.targetName, targetSmiles: project.targetSmiles, targetCas: project.targetCas } : null;
    base.route = route ? { name: route.name, description: route.description } : null;
    base.step = {
      stepIndex: step.stepIndex,
      productSmiles: step.productSmiles,
      productName: step.productName,
      reactantsJson: step.reactantsJson,
      conditionsJson: step.conditionsJson,
      notes: step.notes,
      status: step.status,
      yieldValue: step.yieldValue
    };
  } else if (scope === 'route' && target.route) {
    const route = target.route.toJSON ? target.route.toJSON() : target.route;
    const project = route.projectId ? await projectDao.findById(route.projectId) : null;
    const steps = route.id ? await stepDao.listByRoute(user.userId, route.id) : [];
    base.project = project ? { name: project.name, targetName: project.targetName, targetSmiles: project.targetSmiles, targetCas: project.targetCas } : null;
    base.route = { name: route.name, description: route.description, creationMode: route.creationMode };
    base.steps = steps.map(s => ({
      stepIndex: s.step_index,
      productSmiles: s.product_smiles,
      productName: s.product_name,
      reactantsJson: s.reactants_json,
      conditionsJson: s.conditions_json,
      notes: s.notes
    }));
  }
  return base;
}

/**
 * 调用 OpenAI 兼容 chat/completions 接口
 * @param {object} profile resolveProfile 结果
 * @param {Array<{role:string,content:string}>} messages
 * @param {{timeoutMs?:number,temperature?:number,maxTokens?:number}} options
 * @returns {Promise<{text:string,model:string,usage:object|null}>}
 */
async function callChat(profile, messages, options = {}) {
  const url = `${profile.baseUrl}/chat/completions`;
  const safeUrl = await assertSafeExternalUrl(url);
  const controller = new AbortController();
  const timeoutMs = Number(options.timeoutMs) || 60000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(safeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(profile.apiKey ? { Authorization: `Bearer ${profile.apiKey}` } : {})
      },
      body: JSON.stringify({
        model: profile.model,
        messages,
        temperature: options.temperature ?? profile.temperature ?? 0.2,
        max_tokens: options.maxTokens || profile.maxTokens || undefined,
        stream: false
      }),
      signal: controller.signal
    });
    const textBody = await res.text();
    let data = null;
    try {
      data = textBody ? JSON.parse(textBody) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      throw error('RETROSIN_LLM_UPSTREAM_ERROR', `LLM 服务返回 ${res.status}`, res.status >= 500 ? 502 : 400);
    }
    const content = data?.choices?.[0]?.message?.content
      ?? data?.choices?.[0]?.text
      ?? data?.output_text
      ?? '';
    if (!content || typeof content !== 'string') throw error('RETROSIN_LLM_EMPTY_RESPONSE', 'LLM 未返回有效内容', 502);
    return { text: content.trim(), model: data?.model || profile.model, usage: data?.usage || null };
  } catch (err) {
    if (err?.name === 'AbortError') throw error('RETROSIN_LLM_TIMEOUT', 'LLM 请求超时', 504);
    if (err?.code) throw err;
    throw error('RETROSIN_LLM_UNAVAILABLE', `LLM 服务不可用: ${err?.message || '连接失败'}`, 503);
  } finally {
    clearTimeout(timer);
  }
}

function buildUserPrompt(module, context, moduleInfo) {
  const contextText = JSON.stringify(context, null, 2);
  const trimmed = contextText.length > 14000 ? `${contextText.slice(0, 14000)}\n...(上下文已截断)` : contextText;
  return [
    `请执行「${moduleInfo.title}」分析（模块：${module}）。`,
    moduleInfo.instruction,
    '',
    '上下文：',
    trimmed
  ].join('\n');
}

class LlmService {
  /**
   * 执行单模块分析并保存结果
   * @param {object} user request.state.user
   * @param {object} payload { scope, id/publicId, module, source?, profileId?, extraContext? }
   */
  async analyze(user, payload = {}) {
    const scope = payload.scope === 'route' ? 'route' : 'step';
    const scopeId = payload.id || payload.publicId || payload.targetId;
    if (!scopeId) throw badRequest('缺少步骤/路线 ID');
    const module = payload.module || 'summary';
    const moduleInfo = LLM_MODULES[module];
    if (!moduleInfo) throw badRequest('module 非法');
    const target = await analysisService.resolveTarget(user, scope, scopeId);
    const context = await buildContext(user, scope, scopeId, target, payload.extraContext);
    const restriction = checkPayload(context);
    if (restriction.blocked && !['safety', 'toxicity'].includes(module)) {
      assertNotRestricted(context);
    }
    const profile = await resolveProfile(user, payload);
    const result = await callChat(profile, [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserPrompt(module, context, moduleInfo) }
    ], { timeoutMs: payload.timeoutMs });
    const saved = await analysisService.save(user, scope, scopeId, {
      module,
      contentJson: { text: result.text, title: moduleInfo.title, model: result.model, usage: result.usage },
      model: result.model,
      source: profile.source,
      promptVersion: PROMPT_VERSION
    });
    return { ...saved, text: result.text };
  }

  /**
   * 对已有分析结果追问
   * @param {object} user
   * @param {object} payload { scope, id/publicId, module, question, source?, profileId? }
   */
  async followup(user, payload = {}) {
    const question = typeof payload.question === 'string' ? payload.question.trim().slice(0, 2000) : '';
    if (!question) throw badRequest('question 不能为空');
    const scope = payload.scope === 'route' ? 'route' : 'step';
    const scopeId = payload.id || payload.publicId || payload.targetId;
    if (!scopeId) throw badRequest('缺少步骤/路线 ID');
    const module = payload.module || 'summary';
    const moduleInfo = LLM_MODULES[module];
    if (!moduleInfo) throw badRequest('module 非法');
    const target = await analysisService.resolveTarget(user, scope, scopeId);
    const context = await buildContext(user, scope, scopeId, target, payload.extraContext);
    const restriction = checkPayload(context);
    if (restriction.blocked && !['safety', 'toxicity'].includes(module)) assertNotRestricted(context);
    const existing = await analysisService.list(user, scope, scopeId);
    const previous = existing.items.find(item => item.module === module);
    const previousText = previous?.contentJson?.text || '';
    const profile = await resolveProfile(user, payload);
    const result = await callChat(profile, [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `已有分析（${moduleInfo.title}）：\n${previousText}\n\n上下文：\n${JSON.stringify(context).slice(0, 8000)}\n\n用户追问：${question}` }
    ], { timeoutMs: payload.timeoutMs });
    return { text: result.text, model: result.model, source: profile.source, module };
  }

  /**
   * 基于客户端本地上下文执行单模块分析（本地优先数据不上云，结果仅返回不落库）
   * @param {object} user
   * @param {object} payload { module, context, source?, profileId?, timeoutMs? }
   */
  async analyzeContext(user, payload = {}) {
    const module = payload.module || 'summary';
    const moduleInfo = LLM_MODULES[module];
    if (!moduleInfo) throw badRequest('module 非法');
    const context = payload.context;
    if (!context || typeof context !== 'object' || Array.isArray(context)) throw badRequest('context 必须为对象');
    const restriction = checkPayload(context);
    if (restriction.blocked && !['safety', 'toxicity'].includes(module)) assertNotRestricted(context);
    const profile = await resolveProfile(user, payload);
    const result = await callChat(profile, [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserPrompt(module, context, moduleInfo) }
    ], { timeoutMs: payload.timeoutMs });
    return {
      module,
      title: moduleInfo.title,
      text: result.text,
      model: result.model,
      source: profile.source,
      usage: result.usage,
      promptVersion: PROMPT_VERSION
    };
  }

  /**
   * 基于本地上下文的追问
   * @param {object} user
   * @param {object} payload { module, question, context, previousText?, source?, profileId?, timeoutMs? }
   */
  async followupContext(user, payload = {}) {
    const question = typeof payload.question === 'string' ? payload.question.trim().slice(0, 2000) : '';
    if (!question) throw badRequest('question 不能为空');
    const module = payload.module || 'summary';
    const moduleInfo = LLM_MODULES[module];
    if (!moduleInfo) throw badRequest('module 非法');
    const context = payload.context && typeof payload.context === 'object' ? payload.context : {};
    const restriction = checkPayload(context);
    if (restriction.blocked && !['safety', 'toxicity'].includes(module)) assertNotRestricted(context);
    const profile = await resolveProfile(user, payload);
    const previousText = typeof payload.previousText === 'string' ? payload.previousText.slice(0, 6000) : '';
    const result = await callChat(profile, [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `已有分析（${moduleInfo.title}）：
${previousText}

上下文：
${JSON.stringify(context).slice(0, 8000)}

用户追问：${question}` }
    ], { timeoutMs: payload.timeoutMs });
    return { module, text: result.text, model: result.model, source: profile.source, usage: result.usage };
  }

  listModules() {
    return {
      items: Object.entries(LLM_MODULES).map(([key, value]) => ({ key, title: value.title }))
    };
  }
}

export { LLM_MODULES, PROMPT_VERSION, resolveProfile, callChat, buildContext };
export default new LlmService();
