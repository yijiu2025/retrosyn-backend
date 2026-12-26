/**
 * RetroSyn 角色定义
 *
 * 普通用户（默认）/ 会员 / 管理员；会员与普通用户的差异仅由 `retrosyn:quota:member`
 * 与服务层配额判定决定。`retrosyn_admin` 必须存在：平台超管进入本应用时由
 * permission-loader 自动追加该 code。
 *
 * @author yijiu2025
 * @since 2026-12-23
 */
import { defineRoles } from '../../../framework/security/pbac/index.js';
import { RETROSYN_PERMISSIONS as P } from './index.js';

const policyOf = actions => ({
  Version: '2026-12-23',
  Statement: [{ Effect: 'Allow', Action: actions }]
});

const userActions = [
  P.PROJECT.READ,
  P.PROJECT.WRITE,
  P.PROJECT.DELETE,
  P.JOB.RUN,
  P.EXPERIMENT.READ,
  P.EXPERIMENT.WRITE,
  P.EXPERIMENT.DELETE,
  P.NOTE.READ,
  P.NOTE.WRITE,
  P.NOTE.DELETE,
  P.LLM.USE,
  P.LLM.PROFILE,
  P.COMPUTE.PROFILE,
  P.PROVIDER.SHARE,
  P.SHARE.CREATE
];

defineRoles([
  {
    code: 'retrosyn_user',
    app_id: 'retrosyn',
    name: '普通用户',
    rank_level: 10,
    description: 'RetroSyn 普通用户：项目/实验/笔记/LLM 分析；普通配额',
    is_default: true,
    policy: policyOf(userActions)
  },
  {
    code: 'retrosyn_member',
    app_id: 'retrosyn',
    name: '会员',
    rank_level: 50,
    description: 'RetroSyn 会员：在普通用户基础上拥有会员配额',
    policy: policyOf([...userActions, P.QUOTA.MEMBER])
  },
  {
    code: 'retrosyn_admin',
    app_id: 'retrosyn',
    name: 'RetroSyn 管理员',
    rank_level: 80,
    description: 'RetroSyn 应用管理员：模型管理、应用配置与管理看板',
    policy: policyOf([...userActions, P.QUOTA.MEMBER, P.ADMIN.READ, P.ADMIN.MODEL, P.ADMIN.CONFIG])
  },
  {
    code: 'retrosyn_console_viewer',
    app_id: 'retrosyn',
    name: 'RetroSyn 看板查看员',
    rank_level: 40,
    description: '只读查看 RetroSyn 注册节点、排队请求、用户数与模型请求分布（通用后台 RetroSyn 管理页）',
    policy: policyOf([P.ADMIN.READ])
  }
]);
