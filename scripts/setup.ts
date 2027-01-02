/**
 * 本地初始化：
 * 1. 配置仓库内置的 Git hooks（`.githooks`），使 `pre-commit` 门禁默认生效；
 * 2. 把 `.env.example` 复制成 `.env`，并为 `APP_MASTER_KEY` 生成一个随机密钥。
 *
 * 只处理还没有 `.env` 的机器；已经存在的 `.env` 一个字也不改，密钥为空时只提示怎么生成。
 * 数据目录由应用在首次写入时自建（`openDatabase`、日志、存储都会 `ensureDir`），这里不建。
 *
 * 用法：`bun run setup`
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'pathe';

const ENV_PATH = path.resolve(process.cwd(), '.env');
const EXAMPLE_PATH = path.resolve(process.cwd(), '.env.example');
const GIT_DIR = path.resolve(process.cwd(), '.git');
const HOOKS_DIR = path.resolve(process.cwd(), '.githooks');
const KEY_PATTERN = /^APP_MASTER_KEY=(.*)$/m;

function configureGitHooks(): void {
  if (!fs.existsSync(GIT_DIR) || !fs.existsSync(HOOKS_DIR)) return;
  const current = spawnSync('git', ['config', '--get', 'core.hooksPath'], { encoding: 'utf8' });
  if (current.status === 0 && current.stdout.trim() === '.githooks') return;
  const res = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { encoding: 'utf8' });
  if (res.status === 0) {
    console.log('[setup] 已启用仓库 Git hooks（core.hooksPath = .githooks）');
  } else {
    console.warn(
      '[setup] 未能自动配置 core.hooksPath，请手动执行：git config core.hooksPath .githooks',
    );
  }
}

configureGitHooks();

if (!fs.existsSync(EXAMPLE_PATH)) {
  console.error('[setup] 找不到 .env.example，请在仓库根目录执行');
  process.exit(1);
}

if (fs.existsSync(ENV_PATH)) {
  const current = fs.readFileSync(ENV_PATH, 'utf8');
  const key = KEY_PATTERN.exec(current)?.[1].trim() ?? '';
  if (key === '') {
    console.log('[setup] .env 已存在，未做改动；APP_MASTER_KEY 还是空的。');
    console.log('[setup] 生成一个并填进去：');
    console.log(
      `        bun -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`,
    );
  } else {
    console.log('[setup] .env 已存在，未做改动。');
  }
  console.log('[setup] 下一步：bun run dev');
  process.exit(0);
}

const template = fs.readFileSync(EXAMPLE_PATH, 'utf8');
if (!KEY_PATTERN.test(template)) {
  console.error('[setup] .env.example 里没有 APP_MASTER_KEY 这一行，无法生成');
  process.exit(1);
}

const masterKey = randomBytes(32).toString('hex');
fs.writeFileSync(ENV_PATH, template.replace(KEY_PATTERN, `APP_MASTER_KEY=${masterKey}`), 'utf8');

console.log('[setup] 已从 .env.example 生成 .env');
console.log('[setup] APP_MASTER_KEY 已生成（32 字节，十六进制）');
console.log('[setup] 下一步：bun run dev');
