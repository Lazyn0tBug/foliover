/**
 * 一致性检查·项目配置：包元数据、脚手架残留、离线资源、环境变量的登记与读取、文档引用的脚本。
 */
import fs from 'node:fs';
import path from 'pathe';
import { ROOT, rel, walkTsFiles } from './shared.ts';

/** 项目配置：包元数据、脚手架残留、离线资源、环境变量的登记与读取、文档引用的脚本 */
export function checkProject(failures: string[]): void {
  // 1. Package metadata & scaffold cleanup checks
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
    name: string;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  if (pkg.name !== 'foliover') {
    failures.push(`package.json name must be "foliover", found "${pkg.name}"`);
  }
  if (pkg.dependencies?.['@google/genai'] || pkg.devDependencies?.['@google/genai']) {
    failures.push('package.json still contains unused scaffold dependency "@google/genai"');
  }
  for (const legacyDep of [
    'multer',
    'cookie-parser',
    'tsx',
    '@types/multer',
    '@types/cookie-parser',
    'express',
    '@types/express',
    '@hono/node-server',
  ]) {
    if (pkg.dependencies?.[legacyDep] || pkg.devDependencies?.[legacyDep]) {
      failures.push(`package.json still contains unused legacy dependency "${legacyDep}"`);
    }
  }

  // 3. No scaffold @google/genai or GEMINI_API_KEY references in runtime source
  for (const scanDir of ['packages', 'apps', 'src']) {
    for (const file of walkTsFiles(path.join(ROOT, scanDir))) {
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes('@google/genai') || content.includes('GEMINI_API_KEY')) {
        failures.push(`Scaffold reference (@google/genai or GEMINI_API_KEY) found in ${rel(file)}`);
      }
    }
  }
  if (fs.existsSync(path.join(ROOT, 'server.ts'))) {
    failures.push(
      'Legacy Express entry server.ts is back; dev runs through scripts/dev.ts, production through apps/api/src/index.ts',
    );
  }

  // 4. No external Google Fonts links in index.html
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  if (/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(indexHtml)) {
    failures.push('index.html still references external Google Fonts URLs');
  }

  // 5. Env var coverage against .env.example
  const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  if (/^\s*GEMINI_API_KEY\s*=|^\s*APP_URL\s*=/m.test(envExample)) {
    failures.push('.env.example still contains scaffold GEMINI_API_KEY or APP_URL variables');
  }
  const documentedEnv = new Set(
    Array.from(envExample.matchAll(/^\s*#?\s*([A-Z][A-Z0-9_]+)\s*=/gm)).map((m) => m[1]),
  );
  const allowedImplicitEnv = new Set(['NODE_ENV', 'DISABLE_HMR']);

  for (const file of [
    ...walkTsFiles(path.join(ROOT, 'packages')),
    ...walkTsFiles(path.join(ROOT, 'apps')),
    path.join(ROOT, 'scripts/dev.ts'),
  ]) {
    const content = fs.readFileSync(file, 'utf8');
    for (const m of content.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) {
      const key = m[1];
      if (!documentedEnv.has(key) && !allowedImplicitEnv.has(key)) {
        failures.push(
          `Undocumented env var process.env.${key} in ${rel(file)} (missing from .env.example)`,
        );
      }
    }
  }
  // 伺服器環境變數集中在 packages/infrastructure/src/env.ts 的 zod 結構，裡面每個鍵也要寫進 .env.example
  const envModule = path.join(ROOT, 'packages/infrastructure/src/env.ts');
  const envModuleText = fs.readFileSync(envModule, 'utf8');
  const envSchemaBody = envModuleText.slice(envModuleText.indexOf('export const EnvSchema'));
  for (const m of envSchemaBody.matchAll(/^\s{2}([A-Z][A-Z0-9_]+):/gm)) {
    const key = m[1];
    if (!documentedEnv.has(key) && !allowedImplicitEnv.has(key)) {
      failures.push(`Undocumented env var ${key} in ${rel(envModule)} (missing from .env.example)`);
    }
  }

  // 6. bun/npm scripts referenced in README.md / tutorial.md exist in package.json
  const definedScripts = new Set(Object.keys(pkg.scripts ?? {}));
  for (const docName of ['README.md', 'tutorial.md']) {
    const docText = fs.readFileSync(path.join(ROOT, docName), 'utf8');
    for (const m of docText.matchAll(/\b(?:bun|npm)\s+run\s+([a-zA-Z0-9:_-]+)(?![./])/g)) {
      const scriptName = m[1];
      if (!definedScripts.has(scriptName)) {
        failures.push(`${docName} references missing package.json script "${scriptName}"`);
      }
    }
  }

  // 9. 伺服器程式只透過 readEnv()/assertEnv() 讀環境變數（測試與 seed 的預設參數除外）
  const envReadAllowList = new Set([rel(envModule), 'packages/db/src/seed-data.ts']);
  for (const file of [
    ...walkTsFiles(path.join(ROOT, 'apps')),
    ...walkTsFiles(path.join(ROOT, 'packages')),
  ]) {
    const relative = rel(file);
    if (envReadAllowList.has(relative) || /\/tests\//.test(relative)) continue;
    if (/process\.env\b/.test(fs.readFileSync(file, 'utf8'))) {
      failures.push(
        `Direct process.env access in ${relative}; read it through packages/infrastructure/src/env.ts`,
      );
    }
  }
}
