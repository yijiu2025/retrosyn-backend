import { tooManyRequests } from '../utils/errors.js';
import projectDao from '../dao/project.dao.js';

const FREE_LIMIT = Number(process.env.RETROSIN_QUOTA_FREE || 2);
const MEMBER_LIMIT = Number(process.env.RETROSIN_QUOTA_MEMBER || 50);

/**
 * 是否会员：denies 优先 + allows 命中 retrosyn:quota:member
 * @param {object} user request.state.user
 */
function isMember(user) {
  const p = user?.permissions || {};
  const denies = Array.isArray(p.denies) ? p.denies : [];
  const allows = Array.isArray(p.allows) ? p.allows : [];
  if (denies.includes('retrosyn:quota:member')) return false;
  return allows.includes('retrosyn:quota:member');
}

function getLimit(user) {
  return isMember(user) ? MEMBER_LIMIT : FREE_LIMIT;
}

async function getUsage(user) {
  const used = await projectDao.countOccupied(user.userId);
  const limit = getLimit(user);
  return { used, limit, member: isMember(user), remaining: Math.max(0, limit - used) };
}

async function assertCanCreateProject(user) {
  const usage = await getUsage(user);
  if (usage.used >= usage.limit) {
    throw tooManyRequests(`项目数已达上限（${usage.member ? '会员' : '普通用户'} ${usage.limit} 个），请删除旧项目或升级会员`);
  }
  return usage;
}

export { isMember, getLimit, getUsage, assertCanCreateProject };
