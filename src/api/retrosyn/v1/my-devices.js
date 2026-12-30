/**
 * 我的模型设备（一个用户可部署多个模型服务）
 *
 * - GET    /api/retrosyn/v1/my-devices                 列出我的设备
 * - POST   /api/retrosyn/v1/my-devices                 签发新设备令牌（明文仅返回一次）
 * - PATCH  /api/retrosyn/v1/my-devices/:id             更新名称 / 直连地址 / 直接使用开关
 * - POST   /api/retrosyn/v1/my-devices/:id/rotate      轮换设备令牌
 * - DELETE /api/retrosyn/v1/my-devices/:id             删除设备（贡献账本保留）
 * - POST   /api/retrosyn/v1/my-devices/register     本地已登录节点自动登记本机设备归属
 * - POST   /api/retrosyn/v1/my-devices/:id/run         直接使用指定设备推理
 *
 * 严格登录：归属只认当前登录会话，绝不采信客户端传来的 userId；无需绑定码/认领。
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import deviceService from '../../../app/retrosyn/services/device.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';

async function registerMyDeviceRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynMyDevices',
    alias: 'RetroSyn 我的模型设备',
    description: '用户自有模型服务列表、绑定与直接使用',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListMyDevices',
    alias: '我的模型设备列表',
    method: 'GET',
    url: '/my-devices',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const items = await deviceService.listDevices(request.state.user.userId);
      return reply.result.success('获取成功', {
        items,
        online_count: items.filter(d => d.online).length
      });
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCreateMyDevice',
    alias: '签发模型设备令牌',
    method: 'POST',
    url: '/my-devices',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const data = await deviceService.createDevice(request.state.user.userId, request.body || {});
      return reply.result.success('创建成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynRegisterMyLocalDevice',
    alias: '自动登记本地模型设备',
    method: 'POST',
    url: '/my-devices/register',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const data = await deviceService.registerLocalDevice(request.state.user.userId, request.body || {});
      return reply.result.success('设备已归属到当前账号', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynUpdateMyDevice',
    alias: '更新模型设备',
    method: 'PATCH',
    url: '/my-devices/:id',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const data = await deviceService.updateDevice(request.state.user.userId, request.params.id, request.body || {});
      return reply.result.success('更新成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynRotateMyDevice',
    alias: '轮换设备令牌',
    method: 'POST',
    url: '/my-devices/:id/rotate',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const data = await deviceService.rotateDevice(request.state.user.userId, request.params.id);
      return reply.result.success('轮换成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteMyDevice',
    alias: '删除模型设备',
    method: 'DELETE',
    url: '/my-devices/:id',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const data = await deviceService.deleteDevice(request.state.user.userId, request.params.id);
      return reply.result.success('删除成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynRunMyDevice',
    alias: '直接使用我的模型设备',
    method: 'POST',
    url: '/my-devices/:id/run',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const body = { ...(request.body || {}), device_public_id: request.params.id };
      const data = await deviceService.runDirect(request.state.user.userId, body);
      return reply.result.success('执行成功', data);
    })
  });
}

export default registerMyDeviceRoutes;
