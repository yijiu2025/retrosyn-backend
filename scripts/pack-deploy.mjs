#!/usr/bin/env node
/**
 * 生成可直接部署的干净后端目录（非 Docker 部署用，已内置生产 node_modules）
 *
 * 用法：
 *   npm run pack:deploy                         # 按当前系统平台安装依赖
 *   npm run pack:deploy -- --platform=linux     # 为 Linux x64 安装依赖（sharp 原生二进制匹配）
 *   npm run pack:deploy -- --no-deps            # 不内置 node_modules（服务器自行 npm install）
 *
 * 输出：dist-deploy/retrosyn-backend/
 * 包含：index.js、src、migrations、运维 scripts、精简 package.json、node_modules、环境模板、部署配置、README、LICENSE、运行期空目录
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outRoot = join(repoRoot, 'dist-deploy', 'retrosyn-backend');

const args = process.argv.slice(2);
const noDeps = args.includes('--no-deps');
const platformArg = (args.find(a => a.startsWith('--platform=')) || '').split('=')[1] || 'host';

const COPY_ITEMS = [
  'index.js',
  'src',
  'migrations',
  'scripts',
  'deployment',
  'start-prod.cmd',
  'package-lock.json',
  '.env.example',
  'README.md',
  'LICENSE'
];

const EMPTY_DIRS = ['data', 'logs', 'public', 'storage'];

/** 重新打包时保留已有环境配置，避免误删服务器配置（仍在 .gitignore 内，不入库） */
const PRESERVE_ENV = ['.env', '.env.production'];
const preservedEnv = new Map();
for (const name of PRESERVE_ENV) {
  const file = join(outRoot, name);
  if (existsSync(file)) preservedEnv.set(name, readFileSync(file));
}

// 清理后重建输出目录
if (existsSync(outRoot)) rmSync(outRoot, { recursive: true, force: true });
mkdirSync(outRoot, { recursive: true });

for (const [name, content] of preservedEnv) {
  writeFileSync(join(outRoot, name), content);
  console.log(`ℹ️  已保留 ${name}`);
}

for (const item of COPY_ITEMS) {
  const src = join(repoRoot, item);
  if (!existsSync(src)) continue;
  cpSync(src, join(outRoot, item), { recursive: true });
}

/** 部署包不需要打包器本身 */
const copiedPacker = join(outRoot, 'scripts', 'pack-deploy.mjs');
if (existsSync(copiedPacker)) rmSync(copiedPacker, { force: true });

// 生成精简生产 package.json：去掉 devDependencies / lint / dev / prepare，全部脚本使用 .env.production
const sourcePkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const prodScripts = {
  start: 'node --env-file=.env.production index.js',
  prestart: 'node --env-file=.env.production scripts/bootstrap-superadmin.js',
  migrate: 'node --env-file=.env.production src/framework/persistence/db/migrate.js',
  'migrate:prod': 'node --env-file=.env.production src/framework/persistence/db/migrate.js',
  'bootstrap:admin': 'node --env-file=.env.production scripts/bootstrap-superadmin.js',
  'bootstrap:admin:prod': 'node --env-file=.env.production scripts/bootstrap-superadmin.js',
  'setup:admin': 'node --env-file=.env.production scripts/setup-superadmin.js',
  'setup:admin:prod': 'node --env-file=.env.production scripts/setup-superadmin.js',
  'revoke:admin': 'node --env-file=.env.production scripts/revoke-superadmin.js',
  'revoke:admin:prod': 'node --env-file=.env.production scripts/revoke-superadmin.js',
  'seed:buttons': 'node --env-file=.env.production scripts/seed-admin-buttons.js',
  'seed:buttons:prod': 'node --env-file=.env.production scripts/seed-admin-buttons.js',
  cli: 'node --env-file=.env.production scripts/cli.js',
  'cli:prod': 'node --env-file=.env.production scripts/cli.js'
};
const prodPkg = {
  name: sourcePkg.name,
  version: sourcePkg.version,
  description: sourcePkg.description,
  type: sourcePkg.type,
  main: sourcePkg.main,
  scripts: prodScripts,
  license: sourcePkg.license,
  dependencies: sourcePkg.dependencies,
  overrides: sourcePkg.overrides,
  engines: sourcePkg.engines
};
writeFileSync(join(outRoot, 'package.json'), JSON.stringify(prodPkg, null, 2) + '\n');

for (const dir of EMPTY_DIRS) {
  const target = join(outRoot, dir);
  mkdirSync(target, { recursive: true });
  cpSync(join(repoRoot, dir, '.gitkeep'), join(target, '.gitkeep'));
}

// 内置生产依赖：服务器无需再 npm install
if (!noDeps) {
  const installArgs = ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false'];
  if (platformArg === 'linux') installArgs.push('--os=linux', '--cpu=x64', '--libc=glibc');
  if (platformArg === 'win32') installArgs.push('--os=win32', '--cpu=x64');
  console.log(`📦 正在内置生产依赖（platform=${platformArg}）...`);
  // 通过 npm 生命周期调用时直接用当前 npm-cli.js，避免 Windows 下 shell:true 的弃用警告
  const npmCli = process.env.npm_execpath;
  const spawnCmd = npmCli ? process.execPath : 'npm';
  const spawnArgs = npmCli ? [npmCli, ...installArgs] : installArgs;
  const result = spawnSync(spawnCmd, spawnArgs, {
    cwd: outRoot,
    stdio: 'inherit',
    shell: !npmCli && process.platform === 'win32'
  });
  if (result.status !== 0) {
    throw new Error(`生产依赖安装失败（退出码 ${result.status}）`);
  }
  console.log('✅ 已内置生产 node_modules');
}

console.log(`✅ 已生成可部署目录：${outRoot}`);
console.log('下一步在服务器上执行：');
console.log('  cp .env.example .env.production   # 修改所有配置与密钥');
console.log('  npm run migrate');
console.log('  npm start                         # prestart 会幂等注入默认超管');
if (!noDeps) console.log('（node_modules 已内置，不需要在服务器执行 npm install）');
