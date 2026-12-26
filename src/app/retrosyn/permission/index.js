/**
 * RetroSyn 权限定义入口
 *
 * 权限码按资源类型分组；角色档位见 roles.js。
 * 详细说明见 docs/retrosyn/04-security-and-auth.md。
 *
 * @author yijiu2025
 * @since 2026-12-23
 */
import { createPermissionRegistry } from '../../../framework/security/pbac/index.js';

const RETROSYN_PERMISSIONS = createPermissionRegistry('retrosyn', 'RetroSyn 有机合成分析', {
  PROJECT: {
    READ: { code: 'retrosyn:project:read', label: '查看项目', type: 'read' },
    WRITE: { code: 'retrosyn:project:write', label: '新建/修改项目、路线、步骤', type: 'write' },
    DELETE: { code: 'retrosyn:project:delete', label: '删除/恢复项目', type: 'write' }
  },
  JOB: {
    RUN: { code: 'retrosyn:job:run', label: '提交预测/搜索/可行性/识别/LLM 作业', type: 'execute' }
  },
  EXPERIMENT: {
    READ: { code: 'retrosyn:experiment:read', label: '查看实验记录', type: 'read' },
    WRITE: { code: 'retrosyn:experiment:write', label: '新建/修改实验记录、时间线、附件', type: 'write' },
    DELETE: { code: 'retrosyn:experiment:delete', label: '删除实验记录', type: 'write' }
  },
  NOTE: {
    READ: { code: 'retrosyn:note:read', label: '查看笔记', type: 'read' },
    WRITE: { code: 'retrosyn:note:write', label: '新建/修改笔记', type: 'write' },
    DELETE: { code: 'retrosyn:note:delete', label: '删除笔记', type: 'write' }
  },
  LLM: {
    USE: { code: 'retrosyn:llm:use', label: '使用 LLM 分析', type: 'execute' },
    PROFILE: { code: 'retrosyn:llm:profile', label: '管理自己的 LLM 配置', type: 'write' }
  },
  COMPUTE: {
    PROFILE: { code: 'retrosyn:compute:profile', label: '管理自己的推理源', type: 'write' }
  },
  PROVIDER: {
    SHARE: { code: 'retrosyn:provider:share', label: '注册/启用自己的算力节点', type: 'write' }
  },
  SHARE: {
    CREATE: { code: 'retrosyn:share:create', label: '创建分享', type: 'write' }
  },
  ADMIN: {
    READ: { code: 'retrosyn:admin:read', label: '查看 RetroSyn 管理看板（节点/队列/用户/模型）', type: 'read' },
    MODEL: { code: 'retrosyn:admin:model', label: '加载/切换/卸载模型', type: 'write' },
    CONFIG: { code: 'retrosyn:admin:config', label: '管理应用配置', type: 'write' }
  },
  QUOTA: {
    MEMBER: { code: 'retrosyn:quota:member', label: '会员配额标记', type: 'read' }
  }
});

export { RETROSYN_PERMISSIONS };
export default RETROSYN_PERMISSIONS;
