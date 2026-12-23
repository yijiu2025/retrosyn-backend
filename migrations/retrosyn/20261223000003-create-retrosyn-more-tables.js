/**
 * 迁移：RetroSyn 其余业务表（Attachment / Analysis / Job / UserSettings / LlmProfile / ComputeProfile / Provider / Feedback / Share）
 */
export async function up({ queryInterface, Sequelize }) {
  const common = {
    created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
    updated_at: {
      type: Sequelize.DATE,
      allowNull: false,
      defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP')
    },
    deleted_at: { type: Sequelize.DATE, allowNull: true },
    delete_version: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 }
  };
  const id = { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true };
  const pub = { type: Sequelize.STRING(32), allowNull: false, unique: true };
  const rev = { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 };

  const tables = {
    retrosyn_attachment: {
      public_id: pub,
      user_id: { type: Sequelize.BIGINT, allowNull: false },
      owner_type: { type: Sequelize.STRING(24), allowNull: false },
      owner_id: { type: Sequelize.BIGINT, allowNull: false },
      kind: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'image' },
      file_name: { type: Sequelize.STRING(255), allowNull: true },
      mime: { type: Sequelize.STRING(100), allowNull: true },
      size_bytes: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 },
      storage_key: { type: Sequelize.STRING(255), allowNull: true },
      sha256: { type: Sequelize.STRING(64), allowNull: true },
      captured_at: { type: Sequelize.DATE, allowNull: true },
      rev,
      ...common
    },
    retrosyn_analysis: {
      public_id: pub,
      user_id: { type: Sequelize.BIGINT, allowNull: false },
      scope: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'step' },
      target_id: { type: Sequelize.BIGINT, allowNull: false },
      task_id: { type: Sequelize.BIGINT, allowNull: true },
      module: { type: Sequelize.STRING(32), allowNull: false, defaultValue: 'summary' },
      content_json: { type: Sequelize.JSON, allowNull: true },
      model: { type: Sequelize.STRING(128), allowNull: true },
      prompt_version: { type: Sequelize.STRING(32), allowNull: true },
      source: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'personal' },
      rev,
      ...common
    },
    retrosyn_job: {
      public_id: pub,
      user_id: { type: Sequelize.BIGINT, allowNull: false },
      project_id: { type: Sequelize.BIGINT, allowNull: true },
      route_id: { type: Sequelize.BIGINT, allowNull: true },
      step_id: { type: Sequelize.BIGINT, allowNull: true },
      kind: { type: Sequelize.STRING(32), allowNull: false, defaultValue: 'predict' },
      provider: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'official' },
      provider_id: { type: Sequelize.BIGINT, allowNull: true },
      provider_job_id: { type: Sequelize.STRING(128), allowNull: true },
      lease_id: { type: Sequelize.STRING(64), allowNull: true },
      lease_expires_at: { type: Sequelize.DATE, allowNull: true },
      queue_expires_at: { type: Sequelize.DATE, allowNull: true },
      dispatch_mode: { type: Sequelize.STRING(16), allowNull: true },
      client_request_id: { type: Sequelize.STRING(64), allowNull: true },
      status: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'queued' },
      params_json: { type: Sequelize.JSON, allowNull: true },
      progress_json: { type: Sequelize.JSON, allowNull: true },
      result_json: { type: Sequelize.JSON, allowNull: true },
      error_code: { type: Sequelize.STRING(64), allowNull: true },
      error_text: { type: Sequelize.TEXT, allowNull: true },
      attempts: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      started_at: { type: Sequelize.DATE, allowNull: true },
      finished_at: { type: Sequelize.DATE, allowNull: true },
      rev,
      ...common
    },
    retrosyn_user_settings: {
      user_id: { type: Sequelize.BIGINT, allowNull: false, unique: true },
      settings_json: { type: Sequelize.JSON, allowNull: true },
      created_at: common.created_at,
      updated_at: common.updated_at
    },
    retrosyn_llm_profile: {
      public_id: pub,
      user_id: { type: Sequelize.BIGINT, allowNull: false },
      name: { type: Sequelize.STRING(100), allowNull: false, defaultValue: '' },
      source: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'personal' },
      base_url: { type: Sequelize.STRING(500), allowNull: true },
      model: { type: Sequelize.STRING(128), allowNull: true },
      api_key_enc: { type: Sequelize.TEXT, allowNull: true },
      max_tokens: { type: Sequelize.INTEGER, allowNull: true },
      temperature: { type: Sequelize.FLOAT, allowNull: true },
      active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      extra_json: { type: Sequelize.JSON, allowNull: true },
      rev,
      ...common
    },
    retrosyn_compute_profile: {
      public_id: pub,
      user_id: { type: Sequelize.BIGINT, allowNull: false },
      name: { type: Sequelize.STRING(100), allowNull: false, defaultValue: '' },
      base_url: { type: Sequelize.STRING(500), allowNull: false },
      api_key_enc: { type: Sequelize.TEXT, allowNull: true },
      protocol_version: { type: Sequelize.STRING(16), allowNull: false, defaultValue: '1' },
      active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      last_test_at: { type: Sequelize.DATE, allowNull: true },
      last_test_ok: { type: Sequelize.BOOLEAN, allowNull: true },
      rev,
      ...common
    },
    retrosyn_provider: {
      public_id: pub,
      owner_user_id: { type: Sequelize.BIGINT, allowNull: false },
      name: { type: Sequelize.STRING(100), allowNull: false, defaultValue: '' },
      token_hash: { type: Sequelize.STRING(128), allowNull: true },
      mode: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'pull' },
      status: { type: Sequelize.STRING(32), allowNull: false, defaultValue: 'offline' },
      shared_enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      idle_only: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      models_json: { type: Sequelize.JSON, allowNull: true },
      max_concurrency: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
      protocol_version: { type: Sequelize.STRING(16), allowNull: false, defaultValue: '1' },
      last_heartbeat_at: { type: Sequelize.DATE, allowNull: true },
      trust_level: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'private' },
      stats_json: { type: Sequelize.JSON, allowNull: true },
      rev,
      ...common
    },
    retrosyn_feedback: {
      public_id: pub,
      user_id: { type: Sequelize.BIGINT, allowNull: false },
      task_id: { type: Sequelize.BIGINT, allowNull: true },
      step_id: { type: Sequelize.BIGINT, allowNull: true },
      experiment_id: { type: Sequelize.BIGINT, allowNull: true },
      payload_json: { type: Sequelize.JSON, allowNull: true },
      rev,
      ...common
    },
    retrosyn_share: {
      public_id: pub,
      token_hash: { type: Sequelize.STRING(128), allowNull: true },
      user_id: { type: Sequelize.BIGINT, allowNull: false },
      owner_type: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'task' },
      owner_id: { type: Sequelize.BIGINT, allowNull: false },
      expires_at: { type: Sequelize.DATE, allowNull: true },
      revoked_at: { type: Sequelize.DATE, allowNull: true },
      view_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      rev,
      ...common
    }
  };

  for (const [tableName, columns] of Object.entries(tables)) {
    const [rows] = await queryInterface.sequelize.query('SHOW TABLES');
    if (rows.some(r => Object.values(r)[0] === tableName)) continue;
    await queryInterface.createTable(tableName, { id, ...columns });
  }
}

export async function down({ queryInterface }) {
  const tables = [
    'retrosyn_share',
    'retrosyn_feedback',
    'retrosyn_provider',
    'retrosyn_compute_profile',
    'retrosyn_llm_profile',
    'retrosyn_user_settings',
    'retrosyn_job',
    'retrosyn_analysis',
    'retrosyn_attachment'
  ];
  for (const tableName of tables) {
    try {
      await queryInterface.dropTable(tableName);
    } catch (err) {
      if (!String(err.message).includes("doesn't exist")) throw err;
    }
  }
}
