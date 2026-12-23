import { getModel } from '../../../framework/persistence/db/index.js';

class SettingsService {
  model() {
    return getModel('retrosyn.UserSettings');
  }

  parse(value) {
    if (!value) return {};
    if (typeof value === 'string') {
      try {
        return JSON.parse(value);
      } catch {
        return {};
      }
    }
    return value;
  }

  async get(user) {
    const row = await this.model().findOne({ where: { userId: user.userId } });
    return this.parse(row?.settingsJson);
  }

  async update(user, patch = {}) {
    const [row] = await this.model().findOrCreate({
      where: { userId: user.userId },
      defaults: { userId: user.userId, settingsJson: patch }
    });
    if (row && !row.isNewRecord) {
      row.settingsJson = { ...this.parse(row.settingsJson), ...patch };
      await row.save();
    }
    const fresh = await this.model().findOne({ where: { userId: user.userId } });
    return this.parse(fresh?.settingsJson);
  }
}

export default new SettingsService();
