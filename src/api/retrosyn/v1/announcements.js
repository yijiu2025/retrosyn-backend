/**
 * 用户端公告读取：返回当前用户可见的有效公告（用于弹窗 / 横幅展示）
 *
 * GET /api/retrosyn/v1/announcements
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import announcementService from '../../../app/retrosyn/services/announcement.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerAnnouncementRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynAnnouncements',
    alias: 'RetroSyn 公告',
    description: '读取管理后台发布的有效公告',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynAnnouncementList',
    alias: '有效公告列表',
    method: 'GET',
    url: '/announcements',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (request, reply) => {
      const items = await announcementService.activeForUser(request.state.user.userId);
      return reply.result.success('获取成功', { items });
    })
  });
}

export default registerAnnouncementRoutes;
