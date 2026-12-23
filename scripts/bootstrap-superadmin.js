/**
 * 部署时注入默认超级管理员（幂等）
 *
 * 规则：
 * - 数据库中已存在任一 active superadmin → 直接跳过（避免用户改邮箱后重启又建一个默认超管）
 * - 没有 superadmin 且配置了 SUPERADMIN_EMAIL + SUPERADMIN_PASSWORD → 创建/授予 superadmin
 * - SUPERADMIN_USERNAME 可选，默认取邮箱 @ 前部分
 *
 * 该脚本仅由运维在部署时执行（容器入口 / 手工 npm run bootstrap:admin），不接收 HTTP 请求。
 * 用法：node --env-file=.env scripts/bootstrap-superadmin.js
 */
import 'dotenv/config';
import crypto from 'crypto';
import sequelize from '../src/framework/persistence/db/index.js';
import { loadAllModels } from '../src/framework/persistence/db/models.js';
import { hashPassword } from '../src/framework/security/auth/security/password-hash.js';
import { validatePasswordStrength } from '../src/framework/security/auth/security/password-policy.js';
import { createLogger, logStdout } from '../src/framework/support/log/index.js';

const log = createLogger('scripts.bootstrap-superadmin');

/**
 * 创建或复用 superadmin 角色
 * @returns {Promise<object>} Role 实例
 */
async function ensureSuperadminRole() {
  const { Role } = sequelize.models;
  const [role] = await Role.findOrCreate({
    where: { code: 'superadmin', app_id: 'GLOBAL' },
    defaults: {
      code: 'superadmin',
      app_id: 'GLOBAL',
      name: '超级管理员',
      rank_level: 99,
      description: '拥有系统全部权限的超级管理员',
      policy: {
        Version: '2026-06-06',
        Statement: [{ Effect: 'Allow', Action: ['*'] }]
      }
    }
  });
  return role;
}

/**
 * 按配置邮箱查找活跃用户（部署脚本，仅操作目标邮箱）
 * @param {string} administratorEmail 超管邮箱
 * @returns {Promise<object|null>}
 */
async function findActiveUserByEmail(administratorEmail) {
  const { User } = sequelize.models;
  const rows = await User.findAll({
    where: { email: administratorEmail, delete_version: 0 },
    limit: 1
  });
  return rows[0] || null;
}

async function main() {
  await loadAllModels();
  const { User, UserIdentity, Role, UserRole } = sequelize.models;
  if (!User || !UserIdentity || !Role || !UserRole) {
    throw new Error('模型未加载，请先执行数据库迁移');
  }

  const role = await ensureSuperadminRole();
  const existingAdmins = await UserRole.findAll({
    where: { role_id: role.id, delete_version: 0 },
    include: [{ model: User, as: 'user', attributes: ['id', 'username', 'email'] }]
  });
  if (existingAdmins.length > 0) {
    logStdout(`ℹ️  已存在 ${existingAdmins.length} 个超级管理员，跳过默认超管注入`);
    return;
  }

  const administratorEmail = String(process.env.SUPERADMIN_EMAIL || '').trim();
  const password = String(process.env.SUPERADMIN_PASSWORD || '');
  if (!administratorEmail) {
    logStdout('ℹ️  未配置 SUPERADMIN_EMAIL，跳过默认超管注入');
    return;
  }

  let user = await findActiveUserByEmail(administratorEmail);
  if (!user) {
    if (!password) {
      throw new Error(`用户 ${administratorEmail} 不存在，且未配置 SUPERADMIN_PASSWORD，无法创建默认超管`);
    }
    const pwCheck = validatePasswordStrength(password);
    if (!pwCheck.valid) {
      throw new Error(`SUPERADMIN_PASSWORD 不符合要求：${pwCheck.errors.join('；')}`);
    }
    const username = String(process.env.SUPERADMIN_USERNAME || administratorEmail.split('@')[0] || 'admin').trim();
    const hashedPassword = await hashPassword(password);
    user = await User.create({
      uid: crypto.randomUUID(),
      username,
      email: administratorEmail,
      status: 1,
      rank_level: 99,
      delete_version: 0
    });
    await UserIdentity.create({
      user_id: user.id,
      identity_type: 'password',
      identifier: administratorEmail,
      credential: hashedPassword
    });
    logStdout(`✅ 已创建默认超管用户: ${username} (${administratorEmail}) [ID: ${user.id}]`);
  } else {
    logStdout(`ℹ️  已存在用户 ${administratorEmail}，将授予 superadmin 角色`);
  }

  const existing = await UserRole.findAll({
    where: { user_id: user.id, role_id: role.id, app_id: 'GLOBAL', delete_version: 0 },
    limit: 1
  });
  if (existing.length === 0) {
    await UserRole.create({
      user_id: user.id,
      role_id: role.id,
      app_id: 'GLOBAL'
    });
    logStdout('✅ 已授予 superadmin 角色');
  }
  logStdout('🎉 默认超管注入完成（登录后请及时修改邮箱/密码）');
}

main()
  .catch(err => {
    log.error(`❌ 默认超管注入失败: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sequelize.close();
  });
