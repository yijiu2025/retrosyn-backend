/**
 * RetroSyn 核心表迁移（Project / Route / Step / Experiment / ExperimentEvent / Note / NoteLink / Message）
 *
 * 幂等：表/索引已存在时跳过；所有表带 delete_version + deleted_at（paranoid）。
 * 字段设计见 docs/retrosyn/05-data-storage-and-sync.md。
 */
export async function up({ queryInterface, Sequelize }) {
  const commonTimestamps = {
    created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
    updated_at: {
      type: Sequelize.DATE,
      allowNull: false,
      defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP')
    },
    deleted_at: { type: Sequelize.DATE, allowNull: true },
    delete_version: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 }
  };

  const idCol = { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true };
  const publicIdCol = { type: Sequelize.STRING(32), allowNull: false, unique: true };
  const userIdCol = { type: Sequelize.BIGINT, allowNull: false };
  const revCol = { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 };

  const tables = {
    retrosyn_project: {
      public_id: publicIdCol,
      user_id: userIdCol,
      name: { type: Sequelize.STRING(200), allowNull: false, defaultValue: '' },
      target_smiles: { type: Sequelize.TEXT, allowNull: false },
      target_canonical_smiles: { type: Sequelize.TEXT, allowNull: true },
      target_name: { type: Sequelize.STRING(200), allowNull: true },
      target_cas: { type: Sequelize.STRING(32), allowNull: true },
      formula: { type: Sequelize.STRING(64), allowNull: true },
      molecular_weight: { type: Sequelize.DECIMAL(10, 3), allowNull: true },
      status: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'active' },
      source: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'model' },
      route_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      tags: { type: Sequelize.JSON, allowNull: true },
      settings_json: { type: Sequelize.JSON, allowNull: true },
      rev: revCol
    },
    retrosyn_route: {
      public_id: publicIdCol,
      user_id: userIdCol,
      project_id: { type: Sequelize.BIGINT, allowNull: false },
      name: { type: Sequelize.STRING(200), allowNull: false, defaultValue: '' },
      description: { type: Sequelize.TEXT, allowNull: true },
      creation_mode: { type: Sequelize.STRING(32), allowNull: false, defaultValue: 'manual_step' },
      is_primary: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      sort_order: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      stats_json: { type: Sequelize.JSON, allowNull: true },
      layout_json: { type: Sequelize.JSON, allowNull: true },
      rev: revCol
    },
    retrosyn_step: {
      public_id: publicIdCol,
      user_id: userIdCol,
      project_id: { type: Sequelize.BIGINT, allowNull: false },
      route_id: { type: Sequelize.BIGINT, allowNull: false },
      step_index: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
      product_smiles: { type: Sequelize.TEXT, allowNull: false },
      product_name: { type: Sequelize.STRING(200), allowNull: true },
      reactants_json: { type: Sequelize.JSON, allowNull: true },
      conditions_json: { type: Sequelize.JSON, allowNull: true },
      probability: { type: Sequelize.DECIMAL(6, 5), allowNull: true },
      confidence: { type: Sequelize.STRING(16), allowNull: true },
      origin: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'manual' },
      locked: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      status: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'draft' },
      yield_value: { type: Sequelize.DECIMAL(6, 2), allowNull: true },
      notes: { type: Sequelize.TEXT, allowNull: true },
      model_meta_json: { type: Sequelize.JSON, allowNull: true },
      rev: revCol
    },
    retrosyn_experiment: {
      public_id: publicIdCol,
      user_id: userIdCol,
      project_id: { type: Sequelize.BIGINT, allowNull: true },
      route_id: { type: Sequelize.BIGINT, allowNull: true },
      step_id: { type: Sequelize.BIGINT, allowNull: true },
      title: { type: Sequelize.STRING(200), allowNull: false, defaultValue: '' },
      status: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'planned' },
      started_at: { type: Sequelize.DATE, allowNull: true },
      finished_at: { type: Sequelize.DATE, allowNull: true },
      objective: { type: Sequelize.TEXT, allowNull: true },
      procedure_md: { type: Sequelize.TEXT('medium'), allowNull: true },
      observations: { type: Sequelize.TEXT, allowNull: true },
      conditions_json: { type: Sequelize.JSON, allowNull: true },
      reagents_json: { type: Sequelize.JSON, allowNull: true },
      result_json: { type: Sequelize.JSON, allowNull: true },
      tags: { type: Sequelize.JSON, allowNull: true },
      rev: revCol
    },
    retrosyn_experiment_event: {
      public_id: publicIdCol,
      user_id: userIdCol,
      experiment_id: { type: Sequelize.BIGINT, allowNull: false },
      project_id: { type: Sequelize.BIGINT, allowNull: true },
      step_id: { type: Sequelize.BIGINT, allowNull: true },
      type: { type: Sequelize.STRING(24), allowNull: false, defaultValue: 'other' },
      occurred_at: { type: Sequelize.DATE, allowNull: false },
      server_received_at: { type: Sequelize.DATE, allowNull: false },
      title: { type: Sequelize.STRING(200), allowNull: true },
      content_json: { type: Sequelize.JSON, allowNull: true },
      client_time_corrected: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      rev: revCol
    },
    retrosyn_note: {
      public_id: publicIdCol,
      user_id: userIdCol,
      title: { type: Sequelize.STRING(200), allowNull: false, defaultValue: '' },
      content_md: { type: Sequelize.TEXT('medium'), allowNull: true },
      tags: { type: Sequelize.JSON, allowNull: true },
      pinned: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      archived_at: { type: Sequelize.DATE, allowNull: true },
      rev: revCol
    },
    retrosyn_note_link: {
      note_id: { type: Sequelize.BIGINT, allowNull: false },
      user_id: userIdCol,
      target_type: { type: Sequelize.STRING(16), allowNull: false },
      target_public_id: { type: Sequelize.STRING(32), allowNull: false },
      rev: revCol
    },
    retrosyn_message: {
      public_id: publicIdCol,
      user_id: userIdCol,
      type: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'system' },
      title: { type: Sequelize.STRING(200), allowNull: false, defaultValue: '' },
      body: { type: Sequelize.TEXT, allowNull: true },
      link_type: { type: Sequelize.STRING(24), allowNull: true },
      link_public_id: { type: Sequelize.STRING(32), allowNull: true },
      read_at: { type: Sequelize.DATE, allowNull: true },
      rev: revCol
    }
  };

  for (const [tableName, columns] of Object.entries(tables)) {
    const [rows] = await queryInterface.sequelize.query('SHOW TABLES');
    const exists = rows.some(r => Object.values(r)[0] === tableName);
    if (!exists) {
      await queryInterface.createTable(tableName, { id: idCol, ...columns, ...commonTimestamps });
    }
  }

  const indexes = [
    ['retrosyn_project', ['user_id', 'updated_at'], 'idx_retrosyn_project_user_updated'],
    ['retrosyn_project', ['user_id', 'status'], 'idx_retrosyn_project_user_status'],
    ['retrosyn_route', ['project_id', 'sort_order'], 'idx_retrosyn_route_project_sort'],
    ['retrosyn_route', ['user_id', 'updated_at'], 'idx_retrosyn_route_user_updated'],
    ['retrosyn_step', ['route_id', 'step_index'], 'idx_retrosyn_step_route_index'],
    ['retrosyn_step', ['project_id'], 'idx_retrosyn_step_project'],
    ['retrosyn_experiment', ['user_id', 'updated_at'], 'idx_retrosyn_experiment_user_updated'],
    ['retrosyn_experiment', ['step_id'], 'idx_retrosyn_experiment_step'],
    ['retrosyn_experiment', ['project_id'], 'idx_retrosyn_experiment_project'],
    ['retrosyn_experiment_event', ['experiment_id', 'occurred_at'], 'idx_retrosyn_event_experiment_time'],
    ['retrosyn_experiment_event', ['user_id', 'updated_at'], 'idx_retrosyn_event_user_updated'],
    ['retrosyn_note', ['user_id', 'updated_at'], 'idx_retrosyn_note_user_updated'],
    ['retrosyn_note_link', ['note_id'], 'idx_retrosyn_note_link_note'],
    ['retrosyn_note_link', ['user_id', 'target_type', 'target_public_id'], 'idx_retrosyn_note_link_target'],
    ['retrosyn_message', ['user_id', 'created_at'], 'idx_retrosyn_message_user_created']
  ];

  for (const [tableName, columns, name] of indexes) {
    try {
      await queryInterface.addIndex(tableName, columns, { name });
    } catch (err) {
      if (!String(err.message).includes('Duplicate key name')) throw err;
    }
  }
}

export async function down({ queryInterface }) {
  const tables = [
    'retrosyn_message',
    'retrosyn_note_link',
    'retrosyn_note',
    'retrosyn_experiment_event',
    'retrosyn_experiment',
    'retrosyn_step',
    'retrosyn_route',
    'retrosyn_project'
  ];
  for (const tableName of tables) {
    try {
      await queryInterface.dropTable(tableName);
    } catch (err) {
      if (!String(err.message).includes("doesn't exist")) throw err;
    }
  }
}
