/**
 * RetroSyn 一方客户端（本地模型管理页 / 未来 App）账号密码登录。
 *
 * 定位：
 * - 只用于一方客户端直接获取 OAuth 2.1 access_token + refresh_token，
 *   以便同步云端积分、算力贡献与节点绑定；**不签发管理后台会话、不设置任何 Cookie**，
 *   与禁止换签的约束保持一致。
 * - 复用统一 IAM 的 User / UserIdentity 与密码哈希校验，支持用户名、登录标识或邮箱登录。
 * - 令牌 sub 为 User.uid（UUID），aud/scope 归属 `retrosyn` 一方客户端。
 */
import { getModel } from '../../../framework/persistence/db/index.js';
import { verifyPassword } from '../../../framework/security/auth/index.js';
import UserDao from '../../oauth21/dao/user.dao.js';
import TokenDao from '../../oauth21/dao/token.dao.js';
import { issueAccessToken } from '../../oauth21/crypto/jwt.js';
import { generateToken } from '../../oauth21/crypto/tokens.js';
import oauthConfig from '../../oauth21/config/config.js';
import { createLogger } from '../../../framework/support/log/index.js';

const log = createLogger('app.retrosyn.services.first-party-auth');
const CLIENT_ID = 'retrosyn';
const SCOPE = 'openid profile email';

class FirstPartyAuthError extends Error {
  constructor(message, statusCode = 401) {
    super(message);
    this.name = 'FirstPartyAuthError';
    this.statusCode = statusCode;
  }
}

async function resolveCredentialUser(account) {
  const identifier = String(account || '').trim();
  if (!identifier) return null;

  // ① 登录标识（UserIdentity.identifier，可能是用户名或邮箱形式的注册标识）
  let user = await UserDao.findByUsername(identifier);
  let credential = user?.credential || '';
  if (!user || !credential) {
    // ② 邮箱 → 用户 → 密码身份记录
    const byEmail = await UserDao.findByEmail(identifier);
    if (byEmail) {
      const UserIdentity = getModel('UserIdentity');
      const identity = UserIdentity
        ? await UserIdentity.findOne({
            where: { user_id: byEmail.id, identity_type: 'password', deleted_at: null }
          })
        : null;
      if (identity?.credential) {
        user = byEmail;
        credential = identity.credential;
      }
    }
  }
  if (!user || !credential) return null;
  return { ...user, credential };
}

async function login({ account, password }) {
  const user = await resolveCredentialUser(account);
  const pwd = String(password || '');
  if (!user || !pwd || !(await verifyPassword(pwd, user.credential))) {
    throw new FirstPartyAuthError('账号或密码错误', 401);
  }
  if (Number(user.status) === 0) {
    throw new FirstPartyAuthError('该账号已被禁用', 403);
  }
  if (Number(user.status) === -2) {
    throw new FirstPartyAuthError('该账号已提交注销申请，正在等待处理', 403);
  }

  const sub = String(user.uid || user.id);
  const { token: accessToken, kid: accessKid } = await issueAccessToken({ sub, aud: CLIENT_ID });
  const refreshToken = generateToken(48);
  await TokenDao.save(refreshToken, {
    sub,
    client_id: CLIENT_ID,
    scope: SCOPE,
    expiresIn: oauthConfig.tokens.refreshTokenTTL
  });
  log.info(`一方客户端账号密码登录成功: sub=${sub}`);
  return {
    access_token: accessToken,
    access_token_kid: accessKid,
    token_type: 'Bearer',
    expires_in: oauthConfig.tokens.accessTokenTTL,
    refresh_token: refreshToken,
    scope: SCOPE,
    user: {
      id: user.id,
      uid: user.uid,
      username: user.username,
      email: user.email,
      name: user.username
    }
  };
}

export { login, FirstPartyAuthError };
