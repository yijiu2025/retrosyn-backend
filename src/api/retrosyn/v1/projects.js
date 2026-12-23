import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import projectService from '../../../app/retrosyn/services/project.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerProjectRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynProjects',
    alias: 'RetroSyn 项目',
    description: '项目列表、新建、详情、修改、删除',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListProjects',
    alias: '项目列表',
    method: 'GET',
    url: '/projects',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (request, reply) => {
      const data = await projectService.list(request.state.user, request.query || {});
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCreateProject',
    alias: '新建项目',
    method: 'POST',
    url: '/projects',
    requireLogin: true,
    requirePermission: P.PROJECT.WRITE,
    handler: withFail(async (request, reply) => {
      const project = await projectService.create(request.state.user, request.body || {});
      return reply.result.success('创建成功', project);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynProjectUsage',
    alias: '项目配额用量',
    method: 'GET',
    url: '/projects/usage',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (request, reply) => {
      const usage = await projectService.usage(request.state.user);
      return reply.result.success('获取成功', usage);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynGetProject',
    alias: '项目详情',
    method: 'GET',
    url: '/projects/:id',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (request, reply) => {
      const data = await projectService.get(request.state.user, request.params.id);
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynUpdateProject',
    alias: '修改项目',
    method: 'PATCH',
    url: '/projects/:id',
    requireLogin: true,
    requirePermission: P.PROJECT.WRITE,
    handler: withFail(async (request, reply) => {
      const data = await projectService.update(request.state.user, request.params.id, request.body || {});
      return reply.result.success('更新成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteProject',
    alias: '删除项目',
    method: 'DELETE',
    url: '/projects/:id',
    requireLogin: true,
    requirePermission: P.PROJECT.DELETE,
    handler: withFail(async (request, reply) => {
      const data = await projectService.remove(request.state.user, request.params.id);
      return reply.result.success('删除成功', data);
    })
  });
}

export default registerProjectRoutes;
