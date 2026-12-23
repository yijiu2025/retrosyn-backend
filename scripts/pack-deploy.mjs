#!/usr/bin/env node
/**
 * 生成可直接部署的干净后端目录（非 Docker 部署用）
 *
 * 用法：npm run pack:deploy
 * 输出：dist-deploy/retrosyn-backend/
 * 包含：index.js、src、migrations、运维 scripts、package.json、环境模板、README、LICENSE、运行期空目录
 * 不包含：node_modules、.env*、Docker 文件、测试、本地缓存、dist-deploy 本身
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outRoot = join(repoRoot, 'dist-deploy', 'retrosyn-backend');

const COPY_ITEMS = [
  'index.js',
  'src',
  'migrations',
  'scripts',
  'deployment',
  'package.json',
  'nodemon.json',
  'start-dev.cmd',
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

for (const dir of EMPTY_DIRS) {
  const target = join(outRoot, dir);
  mkdirSync(target, { recursive: true });
  cpSync(join(repoRoot, dir, '.gitkeep'), join(target, '.gitkeep'));
}

console.log(`✅ 已生成可部署目录：${outRoot}`);
console.log('下一步在服务器上执行：');
console.log('  cp .env.example .env.production   # 修改所有配置与密钥');
console.log('  npm install --omit=dev --ignore-scripts --no-audit --no-fund');
console.log('  npm run migrate:prod');
console.log('  npm run bootstrap:admin:prod');
console.log('  npm start');
