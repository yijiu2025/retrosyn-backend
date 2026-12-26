/**
 * 迁移：为 RetroSyn 管理看板建立独立权限码与角色
 *
 * 权限码 `retrosyn:admin:read` 属于 RetroSyn 自己的命名空间，授予 `retrosyn`
 * 应用分组下的独立只读角色 `retrosyn_console_viewer`（不放进 `admin:*`）：
 *   · 角色在「角色管理 → RetroSyn 有机合成分析」分组下，与业务应用归属一致；
 *   · 平台超管因 GLOBAL `*` 天然可见；
 *   · 后端 `/api/admin/v1/retrosyn/*` 按 `retrosyn` 命名空间校验该权限码，
 *     `sid_admin` 会话直接调用，无需换签；
 *   · 普通 `retrosyn_user` / `retrosyn_member` 无此权限，不能越权看管理看板。
 *
 * 幂等：按 `(app_id, code)` 判角色，按 `(user_id, role_id)` 判绑定。
 *
 * @author yijiu2025
 * @since 2026-12-26
 */
const ROLE = {
  app_id: 'retrosyn',
  code: 'retrosyn_console_viewer',
  name: 'RetroSyn 看板查看员',
  rank_level: 40,
  description: '只读查看 RetroSyn 注册节点、排队请求、用户数与模型请求分布',
  policy: {
    Version: '2026-12-26',
    Statement: [{ Action: ['retrosyn:admin:read'], Effect: 'Allow' }]
  }
};

export async function up({ queryInterface, Sequelize }) {
  const q = queryInterface.sequelize.query.bind(queryInterface.sequelize);
  const [roleTables] = await q('SHOW TABLES LIKE "iam_role"');
  if (roleTables.length === 0) return;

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
