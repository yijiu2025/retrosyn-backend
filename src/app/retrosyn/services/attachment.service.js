import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getModel } from '../../../framework/persistence/db/index.js';
import { ensureDir, resolveFile } from '../../../framework/persistence/storage/index.js';
import { badRequest, createRetrosynError, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';

const APP = 'retrosyn';
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const EXT_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'application/pdf': '.pdf'
};
const MAGIC = {
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'image/webp': [0x52, 0x49, 0x46, 0x46],
  'image/gif': [0x47, 0x49, 0x46, 0x38],
  'application/pdf': [0x25, 0x50, 0x44, 0x46]
};
const OWNER_TYPES = ['project', 'route', 'step', 'experiment'];
const KINDS = ['image', 'tlc', 'spectrum', 'document'];

const OWNER_MODELS = {
  project: 'retrosyn.Project',
  route: 'retrosyn.Route',
  step: 'retrosyn.Step',
  experiment: 'retrosyn.Experiment'
};

function clean(value, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function toPublic(row) {
  const data = row.toJSON ? row.toJSON() : row;
  return {
    publicId: data.publicId,
    ownerType: data.ownerType,
    ownerId: data.ownerId,
    kind: data.kind,
    fileName: data.fileName,
    mime: data.mime,
    sizeBytes: data.sizeBytes,
    sha256: data.sha256,
    capturedAt: data.capturedAt,
    createdAt: data.createdAt,
    url: `/api/files/v1/${APP}/${data.storageKey}`
  };
}

class AttachmentService {
  model() {
    return getModel('retrosyn.Attachment');
  }

  async resolveOwnedOwner(user, ownerType, ownerPublicId) {
    if (!OWNER_TYPES.includes(ownerType)) throw badRequest('ownerType 非法');
    if (!ownerPublicId) throw badRequest('ownerPublicId 不能为空');
    const owner = await getModel(OWNER_MODELS[ownerType]).findOne({
      where: { userId: user.userId, publicId: ownerPublicId }
    });
    if (!owner) throw notFound('归属对象不存在');
    return owner;
  }

  async upload(user, payload = {}) {
    const ownerType = clean(payload.ownerType, 24);
    const ownerPublicId = clean(payload.ownerPublicId, 64);
    const owner = await this.resolveOwnedOwner(user, ownerType, ownerPublicId);
    const kind = KINDS.includes(payload.kind) ? payload.kind : 'image';
    const mimetype = String(payload.mimetype || '').toLowerCase();
    const ext = EXT_BY_MIME[mimetype];
    if (!ext) throw badRequest('只支持 JPG / PNG / WebP / GIF / PDF');
    const buffer = payload.buffer;
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw badRequest('文件为空');
    if (buffer.length > MAX_FILE_SIZE) throw badRequest('单个附件不能超过 10MB');
    const magic = MAGIC[mimetype];
    if (!magic.every((byte, index) => buffer[index] === byte)) {
      throw badRequest('文件内容与声明格式不符');
    }
    const publicId = newPublicId('att');
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const storageKey = `u/${user.userId}/${publicId}${ext}`;
    const abs = resolveFile(APP, storageKey, { private: true });
    ensureDir(path.dirname(abs));
    await fs.promises.writeFile(abs, buffer);
    try {
      const capturedAt = payload.capturedAt ? new Date(payload.capturedAt) : null;
      const row = await this.model().create({
        publicId,
        userId: user.userId,
        ownerType,
        ownerId: owner.id,
        kind,
        fileName: clean(payload.fileName, 255) || null,
        mime: mimetype,
        sizeBytes: buffer.length,
        storageKey,
        sha256,
        capturedAt: capturedAt && !Number.isNaN(capturedAt.getTime()) ? capturedAt : null,
        rev: 1
      });
      return toPublic(row);
    } catch (err) {
      await fs.promises.unlink(abs).catch(() => {});
      throw err;
    }
  }

  async list(user, query = {}) {
    const ownerType = clean(query.ownerType, 24);
    const ownerPublicId = clean(query.ownerPublicId, 64);
    const owner = await this.resolveOwnedOwner(user, ownerType, ownerPublicId);
    const rows = await this.model().findAll({
      where: { userId: user.userId, ownerType, ownerId: owner.id },
      order: [['created_at', 'DESC']]
    });
    return { items: rows.map(toPublic) };
  }

  async remove(user, publicId) {
    const row = await this.model().findOne({ where: { userId: user.userId, publicId } });
    if (!row) throw notFound('附件不存在');
    const abs = resolveFile(APP, row.storageKey, { private: true });
    await row.destroy();
    await fs.promises.unlink(abs).catch(err => {
      if (err?.code !== 'ENOENT') throw createRetrosynError('RETROSIN_ATTACHMENT_DELETE_FAILED', '附件文件删除失败', 500);
    });
    return { deleted: true, publicId };
  }
}

export { MAX_FILE_SIZE, OWNER_TYPES, KINDS };
export default new AttachmentService();
