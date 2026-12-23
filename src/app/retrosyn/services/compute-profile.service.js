import { getModel } from '../../../framework/persistence/db/index.js';
import { encryptSecret, decryptSecret, maskSecret } from '../../../framework/security/crypto/symmetric.js';
import { badRequest, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import { assertSafeExternalUrl } from '../utils/url-guard.js';

async function assertHttpBaseUrl(raw) {
  return assertSafeExternalUrl(raw);
}

function publicView(row) {
  const data = row.toJSON();
  let maskedKey = '';
  if (data.apiKeyEnc) {
    try {
      maskedKey = maskSecret(decryptSecret(data.apiKeyEnc));
    } catch {
      maskedKey = '****';
    }
  }
  delete data.apiKeyEnc;
  return { ...data, apiKeyMasked: maskedKey };
}

class ComputeProfileService {
  model() {
    return getModel('retrosyn.ComputeProfile');
  }

  async list(user) {
    const rows = await this.model().findAll({ where: { user_id: user.userId }, order: [['updated_at', 'DESC']] });
    return { items: rows.map(publicView) };
  }

  async save(user, payload = {}) {
    const publicId = payload.publicId || payload.public_id;
    const apiKey = payload.apiKey ?? payload.api_key;
    if (publicId) {
      const row = await this.model().findOne({ where: { user_id: user.userId, public_id: publicId } });
      if (!row) throw notFound('推理源不存在');
      if (payload.name !== undefined) row.name = String(payload.name).slice(0, 100);
      if (payload.baseUrl !== undefined) row.baseUrl = await assertHttpBaseUrl(payload.baseUrl);
      if (apiKey !== undefined && apiKey !== '' && !String(apiKey).includes('*')) row.apiKeyEnc = apiKey ? encryptSecret(String(apiKey)) : null;
      if (payload.protocolVersion !== undefined) row.protocolVersion = String(payload.protocolVersion).slice(0, 16);
      row.rev = (row.rev || 0) + 1;
      await row.save();
      return publicView(row);
    }
    if (!payload.name || !payload.baseUrl) throw badRequest('name/baseUrl 必填');
    const row = await this.model().create({
      publicId: newPublicId('cmp'),
      userId: user.userId,
      name: String(payload.name).slice(0, 100),
      baseUrl: await assertHttpBaseUrl(payload.baseUrl),
      apiKeyEnc: apiKey ? encryptSecret(String(apiKey)) : null,
      protocolVersion: String(payload.protocolVersion || '1').slice(0, 16),
      active: Boolean(payload.active),
      rev: 1
    });
    return publicView(row);
  }

  async setActive(user, publicId) {
    const row = await this.model().findOne({ where: { user_id: user.userId, public_id: publicId } });
    if (!row) throw notFound('推理源不存在');
    await this.model().update({ active: false }, { where: { user_id: user.userId } });
    row.active = true;
    await row.save();
    return publicView(row);
  }

  async remove(user, publicId) {
    const row = await this.model().findOne({ where: { user_id: user.userId, public_id: publicId } });
    if (!row) throw notFound('推理源不存在');
    await row.destroy();
    return { deleted: true, publicId };
  }
}

export default new ComputeProfileService();
