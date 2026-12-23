import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import noteService from '../../../app/retrosyn/services/note.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerNoteRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynNotes',
    alias: 'RetroSyn 笔记',
    description: '笔记列表、新建、详情、修改、删除与关联',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListNotes',
    alias: '笔记列表',
    method: 'GET',
    url: '/notes',
    requireLogin: true,
    requirePermission: P.NOTE.READ,
    handler: withFail(async (request, reply) => {
      const data = await noteService.list(request.state.user, request.query || {});
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCreateNote',
    alias: '新建笔记',
    method: 'POST',
    url: '/notes',
    requireLogin: true,
    requirePermission: P.NOTE.WRITE,
    handler: withFail(async (request, reply) => {
      const note = await noteService.create(request.state.user, request.body || {});
      return reply.result.success('创建成功', note);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynGetNote',
    alias: '笔记详情',
    method: 'GET',
    url: '/notes/:id',
    requireLogin: true,
    requirePermission: P.NOTE.READ,
    handler: withFail(async (request, reply) => {
      const data = await noteService.get(request.state.user, request.params.id);
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynUpdateNote',
    alias: '修改笔记',
    method: 'PATCH',
    url: '/notes/:id',
    requireLogin: true,
    requirePermission: P.NOTE.WRITE,
    handler: withFail(async (request, reply) => {
      const data = await noteService.update(request.state.user, request.params.id, request.body || {});
      return reply.result.success('更新成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteNote',
    alias: '删除笔记',
    method: 'DELETE',
    url: '/notes/:id',
    requireLogin: true,
    requirePermission: P.NOTE.DELETE,
    handler: withFail(async (request, reply) => {
      const data = await noteService.remove(request.state.user, request.params.id);
      return reply.result.success('删除成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynLinkNote',
    alias: '关联笔记对象',
    method: 'POST',
    url: '/notes/:id/links',
    requireLogin: true,
    requirePermission: P.NOTE.WRITE,
    handler: withFail(async (request, reply) => {
      const data = await noteService.link(request.state.user, request.params.id, request.body || {});
      return reply.result.success('关联成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynUnlinkNote',
    alias: '取消关联笔记对象',
    method: 'DELETE',
    url: '/notes/:id/links',
    requireLogin: true,
    requirePermission: P.NOTE.WRITE,
    handler: withFail(async (request, reply) => {
      const data = await noteService.unlink(request.state.user, request.params.id, request.body || {});
      return reply.result.success('取消关联成功', data);
    })
  });
}

export default registerNoteRoutes;
