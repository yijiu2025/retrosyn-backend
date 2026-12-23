import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import backupService from '../../../app/retrosyn/services/backup.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';

async function registerBackupRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynBackups',
    alias: 'RetroSyn 云端备份',
    description: '本地优先数据的备份快照上传、列表、下载、删除',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListBackups',
    alias: '备份列表',
    method: 'GET',
    url: '/backups',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const data = await backupService.list(request.state.user, request.query || {});
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCreateBackup',
    alias: '上传备份快照',
    method: 'POST',
    url: '/backups',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const data = await backupService.create(request.state.user, request.body || {});
      return reply.result.success('备份成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynGetBackup',
    alias: '下载备份快照',
    method: 'GET',
    url: '/backups/:id',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const row = await backupService.get(request.state.user, request.params.id);
      return reply.result.success('获取成功', {
        publicId: row.publicId,
        deviceName: row.deviceName,
        formatVersion: row.formatVersion,
        encrypted: row.encrypted,
        sizeBytes: row.sizeBytes,
        sha256: row.sha256,
        note: row.note,
        createdAt: row.created_at,
        content: row.content
      });
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteBackup',
    alias: '删除备份快照',
    method: 'DELETE',
    url: '/backups/:id',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const data = await backupService.remove(request.state.user, request.params.id);
      return reply.result.success('删除成功', data);
    })
  });
}

export default registerBackupRoutes;
