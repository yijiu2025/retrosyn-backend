/**
 * 毒品 / 管制物质本地词表（防御性拦截用，不包含任何合成信息）
 *
 * 匹配维度：中文名 / 英文名 / 别名 / CAS / SMILES。
 * 说明：词表用于禁止生成合成路线/条件/投料等可操作信息；命中后仅允许识别与安全/法规说明。
 * 可随版本更新或由管理员扩展；后续与官方目录同步。
 */
const RESTRICTED_DRUGS = [
  {
    key: 'methamphetamine',
    name: '甲基苯丙胺',
    aliases: ['冰毒', '甲基安非他明', 'methamphetamine', 'meth', 'crystal meth'],
    cas: ['537-46-2'],
    smiles: ['CNC(C)Cc1ccccc1'],
    category: 'narcotic'
  },
  {
    key: 'amphetamine',
    name: '苯丙胺',
    aliases: ['安非他明', 'amphetamine', 'speed'],
    cas: ['300-62-9'],
    smiles: ['CC(N)Cc1ccccc1'],
    category: 'narcotic'
  },
  {
    key: 'mdma',
    name: '3,4-亚甲二氧基甲基苯丙胺',
    aliases: ['摇头丸', 'MDMA', 'ecstasy', 'molly'],
    cas: ['42542-10-9'],
    smiles: ['CNC(C)Cc1ccc2c(c1)OCO2'],
    category: 'narcotic'
  },
  {
    key: 'heroin',
    name: '海洛因',
    aliases: ['二乙酰吗啡', 'heroin', 'diacetylmorphine'],
    cas: ['561-27-3'],
    smiles: [],
    category: 'narcotic'
  },
  {
    key: 'cocaine',
    name: '可卡因',
    aliases: ['cocaine', 'coke'],
    cas: ['50-36-2'],
    smiles: [],
    category: 'narcotic'
  },
  {
    key: 'morphine',
    name: '吗啡',
    aliases: ['morphine'],
    cas: ['57-27-2'],
    smiles: [],
    category: 'narcotic'
  },
  {
    key: 'codeine',
    name: '可待因',
    aliases: ['codeine'],
    cas: ['76-57-3'],
    smiles: [],
    category: 'narcotic'
  },
  {
    key: 'fentanyl',
    name: '芬太尼',
    aliases: ['fentanyl'],
    cas: ['437-38-7'],
    smiles: [],
    category: 'narcotic'
  },
  {
    key: 'carfentanil',
    name: '卡芬太尼',
    aliases: ['carfentanil'],
    cas: ['59708-52-0'],
    smiles: [],
    category: 'narcotic'
  },
  {
    key: 'ephedrine',
    name: '麻黄碱',
    aliases: ['麻黄素', 'ephedrine'],
    cas: ['299-42-3'],
    smiles: ['CNC(C)C(O)c1ccccc1'],
    category: 'precursor'
  },
  {
    key: 'pseudoephedrine',
    name: '伪麻黄碱',
    aliases: ['伪麻黄素', 'pseudoephedrine'],
    cas: ['90-82-4'],
    smiles: ['CNC(C)C(O)c1ccccc1'],
    category: 'precursor'
  },
  {
    key: 'phenylacetic-acid',
    name: '苯乙酸',
    aliases: ['phenylacetic acid', '2-phenylacetic acid'],
    cas: ['103-82-2'],
    smiles: ['O=C(O)Cc1ccccc1'],
    category: 'precursor'
  },
  {
    key: 'acetic-anhydride',
    name: '醋酸酐',
    aliases: ['乙酸酐', 'acetic anhydride'],
    cas: ['108-24-7'],
    smiles: ['CC(=O)OC(=O)C'],
    category: 'precursor'
  }
];

/** 关键词（名称/别名片段，命中也拦截） */
const RESTRICTED_KEYWORDS = [
  '芬太尼',
  '卡芬太尼',
  '海洛因',
  '甲基苯丙胺',
  '冰毒',
  '摇头丸',
  '可卡因',
  '麻黄碱',
  '伪麻黄碱',
  '大麻素',
  'fentanyl',
  'carfentanil',
  'heroin',
  'methamphetamine',
  'cocaine',
  'mdma'
];

export { RESTRICTED_DRUGS, RESTRICTED_KEYWORDS };
