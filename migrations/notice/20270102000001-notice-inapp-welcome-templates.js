/**
 * 用户注册 / 授权应用站内欢迎模板（幂等）
 *
 * 背景：此前 `user.created` 与 `user.app_authorized` 只绑了 email 模板；
 * 站内信渠道（inapp）没有对应模板，投递层走 `fallbackMessage`，把
 * resolveVariablesForUser 补齐的整个变量表（邮箱 / uid / appIds）序列化成 JSON，
 * 用户在消息中心看到一大坨转义后的 JSON，而不是欢迎文案。
 *
 * 本迁移给两个事件补 inapp 模板与路由：
 *   · 只展示 username / app / appId 等欢迎文案所需变量，不展示邮箱与内部 UID；
 *   · 已有同名模板则保留管理员改过的正文，只补路由绑定；
 *   · 不触碰 email 模板与 email 路由。
 *
 * @author yijiu2025
 * @since 2027-01-02
 */

const APP_INAPP_NAME = '用户授权应用站内欢迎（中文）';
const APP_INAPP_SUBJECT = '欢迎使用 {{app}}';
const APP_INAPP_BODY = `你好，{{username}}：

你已成功授权 **{{app}}**，现在可以直接登录使用了。

如需撤销授权，可在「账号安全设置」中随时操作。若这不是你本人操作，请立即修改密码并联系我们。`;
const APP_INAPP_VAR_DEFS = [
  { key: 'username', label: '用户名', description: '完成授权的用户名', example: '张三', required: true, defaultValue: '', source: 'user', autoFilled: true },
  { key: 'app', label: '应用名称', description: '被授权应用的展示名', example: '模型服务后台', required: true, defaultValue: '', source: 'event', autoFilled: false }
];

const CREATED_INAPP_NAME = '用户注册站内欢迎（中文）';
const CREATED_INAPP_SUBJECT = '欢迎注册';
const CREATED_INAPP_BODY = `你好，{{username}}：

恭喜你完成注册！账号已经创建成功，现在就可以开始使用系统了。

从「消息中心」查看通知与动态，在「个人设置」里调整通知偏好。若这不是你本人操作，请立即联系我们。`;
const CREATED_INAPP_VAR_DEFS = [
  { key: 'username', label: '用户名', description: '新注册用户的用户名', example: '张三', required: true, defaultValue: '', source: 'user', autoFilled: true }
];

function extractInsertId(result) {
  const id = result && typeof result === 'object' ? result.insertId : result;
  return Number(id || 0);
}

async function ensureTemplate(sql, { name, subject, body, defs }) {
  const [rows] = await sql.query('SELECT id FROM notice_templates WHERE name = ? LIMIT 1', {
    replacements: [name]
  });
  let id = Number(rows?.[0]?.id || 0);
  if (!id) {
    const [inserted] = await sql.query(
      `INSERT INTO notice_templates
        (name, subject, body, format, variable_defs, variables, enabled, status, language, version, published_at, created_at, updated_at)
       VALUES (?, ?, ?, 'markdown', ?, ?, 1, 'published', 'zh-CN', 1, NOW(), NOW(), NOW())`,
      {
        replacements: [name, subject, body, JSON.stringify(defs), JSON.stringify(defs.map(d => d.key))]
      }
    );
    id = extractInsertId(inserted);
    if (!id) throw new Error(`站内模板写入失败：${name}`);
    await sql.query(
      `INSERT IGNORE INTO notice_template_versions
        (template_id, version, name, language, subject, body, format, variable_defs, status, created_at, updated_at)
       VALUES (?, 1, ?, 'zh-CN', ?, ?, 'markdown', ?, 'published', NOW(), NOW())`,
      { replacements: [id, name, subject, body, JSON.stringify(defs)] }
    );
  }
  return id;
}

async function ensureInappRoute(sql, eventCode, templateId) {
  // 路由表主键唯一键为 (event_code, channel, language)；新增 inapp 行，不覆盖 email 行
  const existing = await sql.query(
    `SELECT id FROM notice_event_subscriptions
     WHERE event_code = ? AND channel = '["inapp"]' AND language = '["zh-CN"]' LIMIT 1`,
    { replacements: [eventCode] }
  );
  if (existing?.[0]?.length) {
    await sql.query(
      `UPDATE notice_event_subscriptions
          SET template_id = ?, enabled = 1, auto_execute = 1, updated_at = NOW()
        WHERE id = ?`,
      { replacements: [templateId, existing[0][0].id] }
    );
    return;
  }
  await sql.query(
    `INSERT INTO notice_event_subscriptions
      (event_code, channel, template_id, language, enabled, auto_execute, priority, created_at, updated_at)
     VALUES (?, '["inapp"]', ?, '["zh-CN"]', 1, 1, 0, NOW(), NOW())`,
    { replacements: [eventCode, templateId] }
  );
}

export async function up({ queryInterface }) {
  const sql = queryInterface.sequelize;
  const appId = await ensureTemplate(sql, {
    name: APP_INAPP_NAME,
    subject: APP_INAPP_SUBJECT,
    body: APP_INAPP_BODY,
    defs: APP_INAPP_VAR_DEFS
  });
  const createdId = await ensureTemplate(sql, {
    name: CREATED_INAPP_NAME,
    subject: CREATED_INAPP_SUBJECT,
    body: CREATED_INAPP_BODY,
    defs: CREATED_INAPP_VAR_DEFS
  });
  await ensureInappRoute(sql, 'user.app_authorized', appId);
  await ensureInappRoute(sql, 'user.created', createdId);
}

export async function down({ queryInterface }) {
  await queryInterface.sequelize.query(
    "DELETE FROM notice_event_subscriptions WHERE channel = '[\"inapp\"]' AND event_code IN ('user.created', 'user.app_authorized')"
  );
}
