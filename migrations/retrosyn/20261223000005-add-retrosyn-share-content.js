/** 为路线分享增加快照内容列（本地优先导出快照分享） */
export async function up({ queryInterface }) {
  const desc = await queryInterface.describeTable('retrosyn_share').catch(() => null);
  if (!desc) return;
  if (!desc.content) {
    await queryInterface.addColumn('retrosyn_share', 'content', {
      type: 'LONGTEXT',
      allowNull: true
    });
  }
}

export async function down({ queryInterface }) {
  const desc = await queryInterface.describeTable('retrosyn_share').catch(() => null);
  if (desc?.content) {
    await queryInterface.removeColumn('retrosyn_share', 'content');
  }
}
