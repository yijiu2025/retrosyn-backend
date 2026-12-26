/**
 * 迁移：把 RetroSyn 看板查看员角色从 admin 分组迁回 retrosyn 业务应用分组
 *
 * 背景：20261226000001 初版把 `retrosyn_console_viewer` 建在 `admin` 命名空间，
 * 导致「角色管理 → 管理后台」下出现一个 RetroSyn 专属角色，且 RetroSyn
 * 自身被误标为平台内置应用。现按应用归属修正：
 *   · 删除 `admin` 分组下的旧角色及用户绑定；
 *   · 确保 `retrosyn` 分组下存在 `retrosyn_console_viewer`（权限码 `retrosyn:admin:read`）；
 *   · 将 `admin` 账号绑定到新角色，保持看板可用。
 *
 * 幂等：重复执行不产生重复角色或重复绑定。
 *
 * @author yijiu2025
 * @since 2026-12-26
 */
const ROLE = {
  app_id: 'retrosyn',
  code: 'retrosyn_console_viewer',
  name: 'RetroSyn 看板查看员',
  rank_level: 40,
  description: '只读查看 RetroSyn 注册节点、排队请求、用户数与模型请求分布（通用后台 RetroSyn 管理页）',
  policy: {
    Version: '2026-12-26',
    Statement: [{ Action: ['retrosyn:admin:read'], Effect: 'Allow' }]
  }
};

export async function up({ queryInterface }) {
  const q = queryInterface.sequelize.query.bind(queryInterface.sequelize);
  const [roleTables] = await q('SHOW TABLES LIKE "iam_role"');
  if (roleTables.length === 0) return;

  // 1. 清理误建在 admin 命名空间下的旧角色与绑定
  const [oldRoles] = await q(
    'SELECT id FROM iam_role WHERE app_id = "admin" AND code = :code',
    { replacements: { code: ROLE.code } }
  );
  for (const row of oldRoles) {
    await q('DELETE FROM iam_user_role WHERE role_id = :roleId', { replacements: { roleId: row.id } });
    await q('DELETE FROM iam_role WHERE id = :roleId', { replacements: { roleId: row.id } });
  }

  // 2. 确保 retrosyn 分组下的角色存在（10-apps 启动时会再同步 policy）
  let [roles] = await q(
    'SELECT id FROM iam_role WHERE app_id = :appId AND code = :code AND delete_version = 0 LIMIT 1',
    { replacements: { appId: ROLE.app_id, code: ROLE.code } }
  );
  let roleId = Number(roles[0]?.id);
  if (!roleId) {
    const [inserted] = await q(
      `INSERT INTO iam_role (app_id, code, name, rank_level, policy, description, delete_version, created_at, updated_at)
       VALUES (:appId, :code, :name, :rankLevel, :policy, :description, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      {
        replacements: {
          appId: ROLE.app_id,
          code: ROLE.code,
          name: ROLE.name,
          rankLevel: ROLE.rank_level,
          policy: JSON.stringify(ROLE.policy),
          description: ROLE.description
        }
      }
    );
    roleId = Number(inserted);
  }

  // 3. 绑定 admin 账号
  const [admins] = await q(
    'SELECT id FROM user_user WHERE username = :username AND delete_version = 0 AND deleted_at IS NULL LIMIT 1',
    { replacements: { username: 'admin' } }
  );
  if (admins.length === 0) return;
  const userId = Number(admins[0].id);
  const [bindings] = await q(
    'SELECT id FROM iam_user_role WHERE user_id = :userId AND role_id = :roleId AND delete_version = 0 LIMIT 1',
    { replacements: { userId, roleId } }
  );
  if (bindings.length > 0) return;

  await q(
    `INSERT INTO iam_user_role (user_id, role_id, app_id, delete_version, created_at, updated_at)
     VALUES (:userId, :roleId, :appId, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    { replacements: { userId, roleId, appId: ROLE.app_id } }
  );
}

export async function down({ queryInterface }) {
  const q = queryInterface.sequelize.query.bind(queryInterface.sequelize);
  const [roles] = await q(
    'SELECT id FROM iam_role WHERE app_id = :appId AND code = :code LIMIT 1',
    { replacements: { appId: ROLE.app_id, code: ROLE.code } }
  );
  if (roles.length === 0) return;
  const roleId = Number(roles[0].id);
  await q('DELETE FROM iam_user_role WHERE role_id = :roleId', { replacements: { roleId } });
  await q('DELETE FROM iam_role WHERE id = :roleId', { replacements: { roleId } });
}
