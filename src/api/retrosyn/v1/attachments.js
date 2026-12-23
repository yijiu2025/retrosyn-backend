import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import attachmentService from '../../../app/retrosyn/services/attachment.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { badRequest } from '../../../app/retrosyn/utils/errors.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerAttachmentRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynAttachments',
    alias: 'RetroSyn 实验附件',
    description: '实验照片/点板图/谱图/PDF 上传、列表与删除',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynUploadAttachment',
    alias: '上传附件',
    method: 'POST',
    url: '/attachments',
    requireLogin: true,
    requirePermission: P.EXPERIMENT.WRITE,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    handler: withFail(async (request, reply) => {
      if (typeof request.parts !== 'function') throw badRequest('请使用 multipart/form-data 上传');
      const fields = {};
      let fileBuffer = null;
      let mimetype = '';
      let fileName = '';
      for await (const part of request.parts()) {
        if (part.type === 'file') {
          fileBuffer = await part.toBuffer();
          mimetype = part.mimetype;
          fileName = part.filename || '';
        } else {
          fields[part.fieldname] = part.value;
        }
      }
      const userId = Number(request.state.user?.userId);
      if (!Number.isInteger(userId) || userId <= 0) throw badRequest('当前凭证没有用户身份');
      if (!fileBuffer) throw badRequest('没有收到文件');
      const result = await attachmentService.upload(request.state.user, {
        ...fields,
        buffer: fileBuffer,
        mimetype,
        fileName
      });
      return reply.result.success('上传成功', result);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListAttachments',
    alias: '附件列表',
    method: 'GET',
    url: '/attachments',
    requireLogin: true,
    requirePermission: P.EXPERIMENT.READ,
    handler: withFail(async (request, reply) => {
      return reply.result.success('获取成功', await attachmentService.list(request.state.user, request.query || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteAttachment',
    alias: '删除附件',
    method: 'DELETE',
    url: '/attachments/:id',
    requireLogin: true,
    requirePermission: P.EXPERIMENT.WRITE,
    handler: withFail(async (request, reply) => {
      return reply.result.success('删除成功', await attachmentService.remove(request.state.user, request.params.id));
    })
  });
}

export default registerAttachmentRoutes;
