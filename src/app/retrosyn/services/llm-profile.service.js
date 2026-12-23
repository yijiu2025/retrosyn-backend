import { getModel } from '../../../framework/persistence/db/index.js';
import { encryptSecret, decryptSecret, maskSecret } from '../../../framework/security/crypto/symmetric.js';
import { badRequest, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import { assertSafeExternalUrl } from '../utils/url-guard.js';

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

class LlmProfileService {
  model() {
    return getModel('retrosyn.LlmProfile');
  }

  async list(user) {
    const rows = await this.model().findAll({
      where: { user_id: user.userId },
      order: [['updated_at', 'DESC']]
    });
    return { items: rows.map(publicView) };
  }

  async save(user, payload = {}) {
    const publicId = payload.publicId || payload.public_id;
    const apiKey = payload.apiKey ?? payload.api_key;
    if (publicId) {
      const row = await this.model().findOne({ where: { user_id: user.userId, public_id: publicId } });
      if (!row) throw notFound('LLM 配置不存在');
      if (payload.name !== undefined) row.name = String(payload.name).slice(0, 100);
      if (payload.baseUrl !== undefined) row.baseUrl = payload.baseUrl ? await assertSafeExternalUrl(String(payload.baseUrl).slice(0, 500)) : null;
      if (payload.model !== undefined) row.model = payload.model ? String(payload.model).slice(0, 128) : null;
      if (apiKey !== undefined && apiKey !== '' && !String(apiKey).includes('*')) row.apiKeyEnc = apiKey ? encryptSecret(String(apiKey)) : null;
      if (payload.maxTokens !== undefined) row.maxTokens = Number(payload.maxTokens) || null;
      if (payload.temperature !== undefined) row.temperature = Number(payload.temperature);
      row.rev = (row.rev || 0) + 1;
      await row.save();
      return publicView(row);
    }
    if (!payload.name) throw badRequest('name 不能为空');
    const row = await this.model().create({
      publicId: newPublicId('llm'),
      userId: user.userId,
      name: String(payload.name).slice(0, 100),
      source: payload.source || 'personal',
      baseUrl: payload.baseUrl ? await assertSafeExternalUrl(String(payload.baseUrl).slice(0, 500)) : null,
      model: payload.model ? String(payload.model).slice(0, 128) : null,
      apiKeyEnc: apiKey ? encryptSecret(String(apiKey)) : null,
      maxTokens: payload.maxTokens ? Number(payload.maxTokens) : null,
      temperature: payload.temperature !== undefined ? Number(payload.temperature) : null,
      active: Boolean(payload.active),
      rev: 1
    });
    return publicView(row);
  }

  async setActive(user, publicId) {
    const row = await this.model().findOne({ where: { user_id: user.userId, public_id: publicId } });
    if (!row) throw notFound('LLM 配置不存在');
    await this.model().update({ active: false }, { where: { user_id: user.userId } });
    row.active = true;
    await row.save();
    return publicView(row);
  }

  async remove(user, publicId) {
    const row = await this.model().findOne({ where: { user_id: user.userId, public_id: publicId } });
    if (!row) throw notFound('LLM 配置不存在');
    await row.destroy();
    return { deleted: true, publicId };
  }
}

export default new LlmProfileService();
