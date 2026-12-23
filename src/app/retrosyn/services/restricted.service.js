import { RESTRICTED_DRUGS, RESTRICTED_KEYWORDS } from '../data/restricted-drugs.js';
import { createRetrosynError } from '../utils/errors.js';

function norm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, '') : '';
}

/**
 * 检查单个物质是否命中毒品/管制词表
 * @param {{smiles?:string,name?:string,cas?:string}} item
 * @returns {{blocked:boolean,matches:Array<{key:string,name:string,category:string,matchedBy:string}>}}
 */
function checkSubstance(item = {}) {
  const smiles = norm(item.smiles || item.smilesList);
  const name = norm(item.name || item.title);
  const cas = norm(item.cas);
  const matches = [];
  for (const entry of RESTRICTED_DRUGS) {
    let matchedBy = '';
    if (cas && entry.cas.some(c => norm(c) === cas)) matchedBy = 'cas';
    else if (smiles && entry.smiles.some(s => norm(s) === smiles)) matchedBy = 'smiles';
    else if (name) {
      const names = [entry.name, ...(entry.aliases || [])]
        .map(norm)
        .filter(Boolean);
      if (names.some(n => name.includes(n) || n.includes(name))) matchedBy = 'name';
    }
    if (matchedBy) {
      matches.push({ key: entry.key, name: entry.name, category: entry.category, matchedBy });
    }
  }
  if (matches.length === 0 && name && RESTRICTED_KEYWORDS.some(k => name.includes(norm(k)))) {
    matches.push({ key: 'restricted-keyword', name: '毒品/管制物质关键词', category: 'restricted', matchedBy: 'keyword' });
  }
  return { blocked: matches.length > 0, matches };
}

/**
 * 检查目标/步骤/物料集合（递归扫描常见字段）
 * @param {object} payload 任意请求体
 * @returns {{blocked:boolean,matches:Array}}
 */
function checkPayload(payload = {}) {
  const candidates = [];
  const push = obj => {
    if (!obj || typeof obj !== 'object') return;
    if (obj.smiles || obj.name || obj.cas || obj.productSmiles || obj.targetSmiles) {
      candidates.push({
        smiles: obj.smiles || obj.productSmiles || obj.targetSmiles,
        name: obj.name || obj.productName || obj.targetName,
        cas: obj.cas || obj.targetCas
      });
    }
  };
  push(payload);
  if (Array.isArray(payload.reactantsJson)) payload.reactantsJson.forEach(push);
  if (Array.isArray(payload.reagentsJson)) payload.reagentsJson.forEach(push);
  if (Array.isArray(payload.steps)) payload.steps.forEach(push);
  const matches = [];
  for (const item of candidates) {
    const result = checkSubstance(item);
    if (result.blocked) matches.push(...result.matches);
  }
  return { blocked: matches.length > 0, matches };
}

/**
 * 命中即抛 403 RETROSIN_DRUG_RESTRICTED
 * @param {object} payload
 */
function assertNotRestricted(payload) {
  const result = checkPayload(payload);
  if (result.blocked) {
    const names = [...new Set(result.matches.map(m => m.name))].join('、');
    throw createRetrosynError(
      'RETROSIN_DRUG_RESTRICTED',
      `该物质涉及毒品/管制化学品范围（${names}），仅支持识别与安全/法规信息，禁止生成合成路线、条件或投料`,
      403
    );
  }
  return result;
}

export { checkSubstance, checkPayload, assertNotRestricted };
