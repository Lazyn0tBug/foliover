import fs from 'node:fs';
import path from 'pathe';

const ROOT = process.cwd();
const failures: string[] = [];

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      out.push(...walkTsFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function rel(p: string): string {
  return path.relative(ROOT, p);
}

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

// 2. Domain & rubric-core layer isolation (DOC-06 Gate #1)
const forbiddenDomainImports = [
  'express',
  'hono',
  'react',
  'node:sqlite',
  'pg',
  'postgres',
  '@google/genai',
  'multer',
  'pino',
];

for (const pkgDir of ['packages/domain/src', 'packages/rubric-core/src']) {
  for (const file of walkTsFiles(path.join(ROOT, pkgDir))) {
    const content = fs.readFileSync(file, 'utf8');
    const importMatches = content.matchAll(/from\s+['"]([^'"]+)['"]/g);
    for (const m of importMatches) {
      const spec = m[1];
      if (forbiddenDomainImports.some((bad) => spec === bad || spec.startsWith(`${bad}/`))) {
        failures.push(`Layer isolation violation in ${rel(file)}: forbidden import "${spec}"`);
      }
    }
    if (/\bconsole\.(log|info|warn|error)\b/.test(content)) {
      failures.push(`Forbidden console.* usage in pure domain/core module ${rel(file)}`);
    }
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

// 7. Phase 1 repository boundary check: apps/, agent-harness, and scripts/dev.ts must stay DB-driver agnostic
const forbiddenRuntimeDbPatterns = [
  /from\s+['"][^'"]*node:sqlite[^'"]*['"]/,
  /from\s+['"][^'"]*packages\/db\/[^'"]*['"]/,
  /from\s+['"][^'"]*infrastructure\/src\/audit[^'"]*['"]/,
  /\b(DbClient|withTransaction|openDatabase|runMigrations|seedDatabase)\b/,
];
for (const file of [
  ...walkTsFiles(path.join(ROOT, 'apps')),
  ...walkTsFiles(path.join(ROOT, 'packages/agent-harness')),
  path.join(ROOT, 'scripts/dev.ts'),
]) {
  const content = fs.readFileSync(file, 'utf8');
  for (const rx of forbiddenRuntimeDbPatterns) {
    if (rx.test(content)) {
      failures.push(`Phase 1 repository boundary violation in ${rel(file)}: matched ${rx}`);
    }
  }
}

// 8. Phase 3 API gateway check: apps/api/src must stay pure Hono (no Express/Multer/cookie-parser)
const forbiddenApiGatewayImports = ['express', 'multer', 'cookie-parser'];
for (const file of walkTsFiles(path.join(ROOT, 'apps/api/src'))) {
  const content = fs.readFileSync(file, 'utf8');
  for (const m of content.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
    const spec = m[1];
    if (forbiddenApiGatewayImports.some((bad) => spec === bad || spec.startsWith(`${bad}/`))) {
      failures.push(`Phase 3 Hono gateway violation in ${rel(file)}: forbidden import "${spec}"`);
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

// 10. API 路由的請求內容、查詢參數與路徑參數都要經過 zod（apps/api/src/http/request.ts 的 parseJsonBody / parseQuery / parseFormFields / pathId / pathText）
for (const file of walkTsFiles(path.join(ROOT, 'apps/api/src'))) {
  const relative = rel(file);
  if (relative === 'apps/api/src/http/request.ts') continue;
  const content = fs.readFileSync(file, 'utf8');
  if (/c\.req\.(json|query|queries|parseBody|param)\(|readJsonBody\(/.test(content)) {
    failures.push(
      `Unvalidated request read in ${relative}; use parseJsonBody/parseQuery/parseFormFields/pathId/pathText with a schema from packages/contracts`,
    );
  }
}

// 11. 骨架与活动插件边界（DOC-02 §1.1）：skeleton/ 与 tasks/ 不得引用任何活动细节；领域层只保留 common / ports / skeleton / activities / tasks
const domainSrc = path.join(ROOT, 'packages/domain/src');
for (const file of walkTsFiles(path.join(domainSrc, 'skeleton'))) {
  for (const m of fs.readFileSync(file, 'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)) {
    if (/activities\//.test(m[1]) || /rubric-core/.test(m[1])) {
      failures.push(
        `Skeleton boundary violation in ${rel(file)}: skeleton must not import "${m[1]}"`,
      );
    }
  }
}
// tasks/ 是通用任务子域，不得引用任何活动细节（DOC-02 §1.1）
for (const file of walkTsFiles(path.join(domainSrc, 'tasks'))) {
  for (const m of fs.readFileSync(file, 'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)) {
    if (/activities\//.test(m[1]) || /rubric-core/.test(m[1])) {
      failures.push(`Task boundary violation in ${rel(file)}: tasks must not import "${m[1]}"`);
    }
  }
}
const allowedDomainDirs = new Set(['common', 'ports', 'skeleton', 'activities', 'tasks']);
for (const entry of fs.readdirSync(domainSrc, { withFileTypes: true })) {
  if (entry.isDirectory() && !allowedDomainDirs.has(entry.name)) {
    failures.push(
      `Unexpected domain module packages/domain/src/${entry.name}; new business logic belongs under skeleton/, tasks/ or activities/<type>/`,
    );
  }
}

// 12. 用例层边界（DOC-02 §2）：packages/application 只编排领域规则，依赖 domain / contracts / rubric-core 与端口，
//     不碰 HTTP、数据库驱动与 infrastructure；API 路由不直接调用骨架或活动插件的规则，而是调用用例；
//     路由也不直接引用 agent-harness 与 infrastructure（日志工具除外），这些能力经平台服务端口交给用例
// 相对路径按所在文件解析后再判断，用例层可以分子目录（如 executions/）
const allowedApplicationDirs = [
  'packages/application/src/',
  'packages/domain/src/',
  'packages/contracts/src/',
  'packages/rubric-core/src/',
];
const allowedApplicationImport = (file: string, spec: string): boolean => {
  if (spec === 'zod' || spec === 'node:crypto' || spec === 'pathe') return true;
  if (!spec.startsWith('.')) return false;
  const target = rel(path.resolve(path.dirname(file), spec));
  return allowedApplicationDirs.some((dir) => target.startsWith(dir));
};
for (const file of walkTsFiles(path.join(ROOT, 'packages/application/src'))) {
  const content = fs.readFileSync(file, 'utf8');
  for (const m of content.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) {
    if (!allowedApplicationImport(file, m[1])) {
      failures.push(
        `Application layer violation in ${rel(file)}: forbidden import "${m[1]}" (use a port in packages/domain/src/ports)`,
      );
    }
  }
  if (/\bconsole\.(log|info|warn|error)\b/.test(content)) {
    failures.push(`Forbidden console.* usage in application module ${rel(file)}`);
  }
}
for (const file of walkTsFiles(path.join(ROOT, 'apps/api/src'))) {
  if (!/\/routes-[^/]+\.ts$/.test(file)) continue;
  for (const m of fs.readFileSync(file, 'utf8').matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) {
    if (/packages\/domain\/src\/(skeleton|activities|tasks)\//.test(m[1])) {
      failures.push(
        `Route ${rel(file)} imports domain rules "${m[1]}" directly; move the flow into packages/application`,
      );
    }
    // 解析文件、调用 AI 等能力经平台服务端口交给用例；路由只可引用 infrastructure 的日志工具
    if (
      /packages\/agent-harness\//.test(m[1]) ||
      (/packages\/infrastructure\//.test(m[1]) && !m[1].endsWith('infrastructure/src/logger.ts'))
    ) {
      failures.push(
        `Route ${rel(file)} imports "${m[1]}" directly; expose it through PlatformServices and call a use case`,
      );
    }
  }
}

// 13. 路径一律用 pathe（任何系统都输出 `/`），不直接用 node:path；
//     判断路径是否在某目录内用 packages/infrastructure/src/paths.ts 的 isInside/resolveInside，不用字符串前缀比较
for (const scanDir of ['apps', 'packages', 'scripts', 'tests']) {
  for (const file of walkTsFiles(path.join(ROOT, scanDir))) {
    const content = fs.readFileSync(file, 'utf8');
    if (/(?:from|import)\s+['"](?:node:)?path['"]/.test(content)) {
      failures.push(`Use "pathe" instead of node:path in ${rel(file)} (cross-platform paths)`);
    }
    if (/startsWith\([^)]*path\.sep\)/.test(content)) {
      failures.push(
        `Prefix check with path.sep in ${rel(file)}; use isInside/resolveInside from packages/infrastructure/src/paths.ts`,
      );
    }
  }
}

// 14. 日志（DOC-02 §3 第 4 点）：服务端代码只用 packages/infrastructure/src/logger.ts 的 log（事件式、结构化），
//     不直接用 pino，也不用 console（只有两个入口文件在启动失败时同时打到控制台）；
//     事件名是小写、以点分层的固定字符串，便于按事件检索与统计。
const loggerModule = rel(path.join(ROOT, 'packages/infrastructure/src/logger.ts'));
const consoleAllowList = new Set(['apps/api/src/index.ts', 'apps/worker/src/index.ts']);
const eventNamePattern = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
for (const scanDir of ['apps/api/src', 'apps/worker/src', 'packages']) {
  for (const file of walkTsFiles(path.join(ROOT, scanDir))) {
    const relative = rel(file);
    if (relative.includes('/tests/') || relative === loggerModule) continue;
    // packages/db 下的命令行脚本（迁移、种子）直接输出到控制台
    if (relative.startsWith('packages/db/')) continue;
    const content = fs.readFileSync(file, 'utf8');
    if (/from\s+['"]pino['"]/.test(content)) {
      failures.push(`Import pino directly in ${relative}; use log from ${loggerModule}`);
    }
    if (
      !consoleAllowList.has(relative) &&
      /\bconsole\.(log|info|warn|error|debug)\(/.test(content)
    ) {
      failures.push(`console.* in server module ${relative}; use log from ${loggerModule}`);
    }
    for (const m of content.matchAll(
      /\b\w*[lL]og(?:\([^)]*\))?\.(debug|info|warn|error|fatal)\(\s*['"]([^'"]*)['"]/g,
    )) {
      if (!eventNamePattern.test(m[2])) {
        failures.push(
          `Log event "${m[2]}" in ${relative} must be lower-case dotted (e.g. http.request)`,
        );
      }
    }
  }
}

// 15. 前端错误提示（DOC-02 §3 第 4 点）：界面上的 errorMessage 一律取 src/lib/errors.ts 的版本，
//     服务端故障与网络失败才会带上追踪号；直接用 packages/domain 的版本会丢掉追踪号。
const frontendErrorsModule = 'src/lib/errors.ts';
for (const file of walkTsFiles(path.join(ROOT, 'src'))) {
  const relative = rel(file);
  if (relative === frontendErrorsModule || relative.includes('/tests/')) continue;
  const content = fs.readFileSync(file, 'utf8');
  for (const m of content.matchAll(
    /import\s*\{([^}]*)\}\s*from\s*['"][^'"]*packages\/domain\/src\/common\/errors(?:\.ts)?['"]/g,
  )) {
    if (/\berrorMessage\b/.test(m[1])) {
      failures.push(
        `Frontend ${relative} imports errorMessage from packages/domain; use ${frontendErrorsModule}`,
      );
    }
  }
}

// 16. 时间统一（DOC-02 §3 第 7 点）：接口里的时间一律是 ISO 8601 UTC。
//     SQLite 仓储读出时间列必须经 sqliteTimeToIso（SQLite 存的 UTC 文本不带时区，直接交给 new Date 会差一个时区）；
//     前端解析与显示服务端时间只在 src/lib/api.ts（parseServerTime / formatDateTime / formatDate）。
//     SQLite 仓储按领域拆成多个文件（sqlite/ 目录），逐个检查；两种数据库共用的行转换（repositories/row-mappers.ts）
//     经 RowCodec 的 time / timeRequired 转换，SQLite 的 RowCodec 再交给 sqliteTimeToIso。
const repositoriesDir = path.join(ROOT, 'packages/infrastructure/src/repositories');
for (const file of [
  ...walkTsFiles(path.join(repositoriesDir, 'sqlite')),
  path.join(repositoriesDir, 'row-mappers.ts'),
]) {
  const relative = rel(file);
  const content = fs.readFileSync(file, 'utf8');
  for (const m of content.matchAll(/^\s+\w+(?:At|Until):\s*\w+\.\w+_(?:at|until)\b.*$/gm)) {
    if (!/sqliteTimeToIso\(|\bc\.time(?:Required)?\(/.test(m[0])) {
      failures.push(
        `${relative} maps a time column without sqliteTimeToIso or RowCodec: ${m[0].trim()}`,
      );
    }
  }
}
const frontendTimeModule = 'src/lib/api.ts';
for (const file of walkTsFiles(path.join(ROOT, 'src'))) {
  const relative = rel(file);
  if (relative === frontendTimeModule || relative.includes('/tests/')) continue;
  const content = fs.readFileSync(file, 'utf8');
  if (/new Date\(\s*[^)\s]/.test(content) || /\.toLocale(?:Date|Time)String\(/.test(content)) {
    failures.push(
      `Frontend ${relative} parses or formats dates itself; use parseServerTime / formatDateTime / formatDate from ${frontendTimeModule}`,
    );
  }
}

// 17. 权限（DOC-02 §3）：角色与能力的对应只定义在 packages/domain/src/common/permissions.ts；
//     路由用 requireCapability(能力) 放行，用例与领域规则用 can / assertCan / isScoreBlind，
//     前端页面同样用 can / isScoreBlind（经 src/app/permissions.ts 转出）；
//     除定义处外，任何代码都不拿 platformRole 和角色名字面量比较
const permissionModules = new Set(['packages/domain/src/common/permissions.ts']);
for (const scanDir of ['apps', 'packages', 'src']) {
  for (const file of walkTsFiles(path.join(ROOT, scanDir))) {
    const relative = rel(file);
    if (permissionModules.has(relative) || relative.includes('/tests/')) continue;
    const content = fs.readFileSync(file, 'utf8');
    if (/platformRole\s*[!=]==\s*['"](SYS_ADMIN|BIZ_ADMIN|USER)['"]/.test(content)) {
      failures.push(
        `Role literal comparison in ${relative}; use can / assertCan / isScoreBlind from packages/domain/src/common/permissions.ts`,
      );
    }
    if (/\brequirePlatformRole\(/.test(content)) {
      failures.push(
        `requirePlatformRole in ${relative}; guard routes with requireCapability(capability)`,
      );
    }
  }
}

// 18. 应用之间不互相引用（DOC-02 §2）：维护动作（备份、AI 执行记录清理）在用例层 application/maintenance.ts，
//     接口层与 worker 都调用它；apps/api 只有进程入口 index.ts 可以引用 apps/worker（内嵌 worker 时启动调度循环），
//     apps/worker 不引用 apps/api
for (const [fromApp, toApp, allowed] of [
  ['api', 'worker', new Set(['apps/api/src/index.ts'])],
  ['worker', 'api', new Set<string>()],
] as const) {
  for (const file of walkTsFiles(path.join(ROOT, `apps/${fromApp}/src`))) {
    const relative = rel(file);
    if (allowed.has(relative)) continue;
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) {
      if (new RegExp(`(^|/)${toApp}/src/`).test(m[1]) && m[1].startsWith('../')) {
        failures.push(
          `${relative} imports apps/${toApp} ("${m[1]}"); share the flow through packages/application instead`,
        );
      }
    }
  }
}

// 19. 测试按功能命名（DOC-02 §3 第 8 条）：测试文件名与 describe / test 标题写测的是什么功能，不带版本或阶段标签
//     （如 v6-、v7.3、P3.3、w3-）；版本号会随迭代失效，按功能命名才能从名字找到测试。
const versionLabel = /\b(?:[vVwW]\d+(?:\.\d+)?|P\d+(?:\.\d+)?)\b/;
for (const scanDir of ['apps', 'packages', 'src', 'tests']) {
  for (const file of walkTsFiles(path.join(ROOT, scanDir))) {
    if (!/\.test\.tsx?$/.test(file)) continue;
    const relative = rel(file);
    if (/^[vVwW]\d/.test(path.basename(file))) {
      failures.push(
        `Test file ${relative} is named after a version; name it after the feature it covers`,
      );
    }
    for (const m of fs
      .readFileSync(file, 'utf8')
      .matchAll(/\b(?:describe|test|it)\(\s*(['"`])((?:(?!\1).)*)\1/g)) {
      if (versionLabel.test(m[2])) {
        failures.push(
          `Test title "${m[2]}" in ${relative} carries a version label; describe the behaviour instead`,
        );
      }
    }
  }
}

// 20. 代码注释不带设计版本标签（DOC-02 §3 第 8 条）：注释说明代码现在做什么、为什么，不写它是哪一版加的
//     （如 v7.3：、P5.2 之前）；版本史在 git 记录里，注释里的版本号随迭代失效，读者还得去查它指什么。
//     只看注释：测试数据、版本字段（versionTag）、SQL 迁移不受影响；v1 不算标签
//     （/api/v1 与“评分模型 v1”都是现行名称）。本脚本自己的说明里要举例，所以跳过本文件。
const designLabel = /\b(?:[vV](?:[2-9]|[1-9]\d)(?:\.\d+)?|P\d+\.\d+)\b/;
function commentText(line: string): string | null {
  const trimmed = line.trim();
  if (trimmed.startsWith('/*') || trimmed.startsWith('*')) return trimmed;
  const jsx = line.indexOf('{/*');
  if (jsx >= 0) return line.slice(jsx);
  const slash = /(?:^|\s)\/\/(.*)$/.exec(line);
  return slash ? slash[1] : null;
}
for (const scanDir of ['apps', 'packages', 'src', 'tests', 'scripts']) {
  for (const file of walkTsFiles(path.join(ROOT, scanDir))) {
    const relative = rel(file);
    if (relative === 'scripts/check-consistency.ts') continue;
    fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .forEach((line, index) => {
        const comment = commentText(line);
        const label = comment === null ? null : designLabel.exec(comment);
        if (label) {
          failures.push(
            `Comment at ${relative}:${index + 1} carries design label "${label[0]}"; say what the code does now and leave the history to git`,
          );
        }
      });
  }
}

// 21. 文档 00–05 正文不带设计版本标签（DOC-02 §3 第 8 条）：正文描述系统现状，版本演进记在各文档末尾的「修订记录」里。
//     行内代码（反引号内）里的举例不算；标签在文档里都是小写 v，大写的 V2.1 之类是示例数据，不算；
//     `DOC-06-IMPL-PLAN` 本身就是版本记录，不检查。
const docDesignLabel = /\b(?:v(?:[2-9]|[1-9]\d)(?:\.\d+)?|P\d+\.\d+)\b/;
for (const file of fs.readdirSync(path.join(ROOT, 'docs'))) {
  if (!/^0[0-5]_.*\.md$/.test(file)) continue;
  const relative = `docs/${file}`;
  const lines = fs.readFileSync(path.join(ROOT, 'docs', file), 'utf8').split(/\r?\n/);
  const historyAt = lines.findIndex((line) => line.trim() === '## 修订记录');
  if (historyAt < 0) {
    failures.push(`${relative} has no "## 修订记录" section; keep the version history there`);
  }
  lines.slice(0, historyAt < 0 ? lines.length : historyAt).forEach((line, index) => {
    const label = docDesignLabel.exec(line.replace(/`[^`]*`/g, ''));
    if (label) {
      failures.push(
        `${relative}:${index + 1} carries design label "${label[0]}"; describe the current behaviour and move the history to 修订记录`,
      );
    }
  });
}

// 22. 前端接口类型（DOC-02 §3 第 9 点）：前端从 packages/application 只取用例函数的返回类型，
//     只许 src/api/ 下的接口模块以 `import type` / `export type` 引用，打包时不会把服务端代码带进浏览器；
//     页面一律经 src/api/ 的函数和类型，不直接碰用例层。
const applicationImport =
  /\b(import|export)\s+(type\s+)?(?:[^;'"]*?\s+from\s+)?['"]([^'"]*packages\/application\/[^'"]*)['"]|\bimport\(\s*['"]([^'"]*packages\/application\/[^'"]*)['"]/g;
for (const file of walkTsFiles(path.join(ROOT, 'src'))) {
  const relative = rel(file);
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(applicationImport)) {
    const line = text.slice(0, m.index).split('\n').length;
    if (m[4] !== undefined || m[2] === undefined) {
      failures.push(
        `${relative}:${line} loads "${m[3] ?? m[4]}" at runtime; the frontend may only use \`import type\` from packages/application`,
      );
    } else if (!relative.startsWith('src/api/')) {
      failures.push(
        `${relative}:${line} imports types from "${m[3]}"; pages take API types from src/api/ instead`,
      );
    }
  }
}

// 23–26 只看前端源码（src/，单测除外），都要先去掉注释；需要时连字符串内容一起去掉。
// 去掉的部分换成空格、保留换行，行号不变。
function maskSource(text: string, maskStrings: boolean): string {
  let out = '';
  let i = 0;
  // 模板字符串里的 `${ … }` 回到代码；栈里记每一层花括号是不是插值的
  const braces: boolean[] = [];
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  const readString = (quote: string): string => {
    let s = quote;
    i += 1;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\\') {
        s += text.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (quote === '`' && ch === '$' && text[i + 1] === '{') {
        braces.push(true);
        i += 2;
        return maskStrings ? quote + blank(s.slice(1)) + '${' : s + '${';
      }
      s += ch;
      i += 1;
      if (ch === quote || (quote !== '`' && ch === '\n')) break;
    }
    return maskStrings ? quote + blank(s.slice(1, -1)) + s.slice(-1) : s;
  };
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      out += blank(text.slice(i, stop));
      i = stop;
    } else if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += blank(text.slice(i, stop));
      i = stop;
    } else if (ch === "'" || ch === '"') {
      out += readString(ch);
    } else if (ch === '`') {
      out += readString('`');
    } else if (ch === '{') {
      braces.push(false);
      out += ch;
      i += 1;
    } else if (ch === '}' && braces.length > 0) {
      const wasTemplate = braces.pop();
      i += 1;
      // 插值结束，接着读模板字符串剩下的部分（readString 从引号后一位开始读，所以退一格）
      if (wasTemplate) {
        out += '}';
        i -= 1;
        const rest = readString('`');
        out += rest.slice(1);
      } else {
        out += '}';
      }
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

function frontendSources(): { relative: string; text: string }[] {
  return walkTsFiles(path.join(ROOT, 'src'))
    .map((file) => ({ relative: rel(file), text: fs.readFileSync(file, 'utf8') }))
    .filter(({ relative }) => !/(^|\/)tests\//.test(relative) && !/\.test\.tsx?$/.test(relative));
}

function lineAt(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

// 23. 页面不直接发请求（DOC-02 §3 第 9 点）：src/lib/api.ts 的 apiFetch / apiUpload / apiSsePost / apiDownload
//     与浏览器的 fetch 只在 src/api/ 与 src/lib/api.ts 里用，页面一律调 src/api/ 的函数。
//     例外：下载按钮（src/components/DownloadButton.tsx）收 src/api/ 给出的下载路径，自己调 apiDownload；
//     前端错误回报（src/lib/error-report.ts）直接用 fetch，免得回报失败又经 apiFetch 回报自己。
const requestHelper = /\b(apiFetch|apiUpload|apiSsePost|apiDownload)\b/g;
const rawFetch = /(?:^|[^\w.$]|\b(?:window|globalThis|self)\.)(fetch)\s*\(/g;
const requestExceptions: Record<string, string[]> = {
  'src/components/DownloadButton.tsx': ['apiDownload'],
  'src/lib/error-report.ts': ['fetch'],
};
for (const { relative, text } of frontendSources()) {
  if (relative.startsWith('src/api/') || relative === 'src/lib/api.ts') continue;
  const code = maskSource(text, true);
  const allowed = requestExceptions[relative] ?? [];
  for (const pattern of [requestHelper, rawFetch]) {
    for (const m of code.matchAll(pattern)) {
      if (allowed.includes(m[1])) continue;
      failures.push(
        `${relative}:${lineAt(code, m.index)} uses ${m[1]} directly; call the matching function in src/api/ instead`,
      );
    }
  }
}

// 24. 接口层不用 any（DOC-02 §3 第 9 点）：src/api/ 的请求体、查询参数与返回值类型都从 contracts 与用例推出，
//     写成 any 编译器就查不出前后端不一致；拿不准的形状用 unknown 再收窄。
for (const { relative, text } of frontendSources()) {
  if (!relative.startsWith('src/api/')) continue;
  const code = maskSource(text, true);
  for (const m of code.matchAll(/\bany\b/g)) {
    failures.push(
      `${relative}:${lineAt(code, m.index)} uses \`any\`; derive the type from packages/contracts or the use case, or use unknown`,
    );
  }
}

// 25. 前端不按角色判断（DOC-02 §3 第 9 点，第 17 条的前端补充）：页面按能力判断（can / isScoreBlind / canOpenRubrics），
//     角色只用来显示名称。除 src/app/permissions.ts（登录者类型与能力判断）与
//     src/features/admin/console/UserModals.tsx（系统管理里编辑用户的角色）外：
//     - 不写角色名字面量 'SYS_ADMIN' / 'BIZ_ADMIN'；
//     - 读 platformRole 只为显示角色简称，同一行要经 PLATFORM_ROLE_LABELS[…]。
//     类型里以字符串写的字段名（如 Pick<CurrentUser, 'platformRole'>）不算。
const roleFiles = new Set(['src/app/permissions.ts', 'src/features/admin/console/UserModals.tsx']);
for (const { relative, text } of frontendSources()) {
  if (roleFiles.has(relative)) continue;
  const noComments = maskSource(text, false);
  for (const m of noComments.matchAll(/(['"`])(SYS_ADMIN|BIZ_ADMIN)\1/g)) {
    failures.push(
      `${relative}:${lineAt(noComments, m.index)} names role ${m[2]}; decide by capability with can() from src/app/permissions.ts`,
    );
  }
  maskSource(text, true)
    .split('\n')
    .forEach((line, index) => {
      if (/\bplatformRole\b/.test(line) && !line.includes('PLATFORM_ROLE_LABELS[')) {
        failures.push(
          `${relative}:${index + 1} reads platformRole; pages decide by capability (can / isScoreBlind) and only show the role through PLATFORM_ROLE_LABELS`,
        );
      }
    });
}

// 26. 前端单个文件不超过 500 行（DOC-02 §3 第 9 点「大组件的拆法」）：超过时按规则、数据读写 Hook、展示组件拆开。
//     只管 src/（单测除外）；后端与脚本另有几处超长文件，尚未拆，暂不纳入。
const MAX_FRONTEND_LINES = 500;
for (const { relative, text } of frontendSources()) {
  const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  if (lines > MAX_FRONTEND_LINES) {
    failures.push(
      `${relative} has ${lines} lines (limit ${MAX_FRONTEND_LINES}); split it into rules, a data hook and display components`,
    );
  }
}

if (failures.length > 0) {
  console.error('Consistency check failed:\n' + failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}

console.log(
  'foliover consistency check passed (package metadata, layer isolation, repository boundary, Hono gateway, offline assets, env vars, zod request/env boundaries, skeleton/task/activity boundary, application layer, doc scripts, cross-platform paths, structured logging, frontend error messages, UTC timestamps, permissions, app boundaries, test naming, comment version labels, doc version labels, frontend API types, frontend requests, API layer any, frontend roles, frontend file length).',
);
