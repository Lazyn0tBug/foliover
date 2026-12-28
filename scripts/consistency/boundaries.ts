/**
 * 一致性检查·分层与依赖边界：领域与评分核心、仓储、Hono 网关、领域模块、用例层、应用之间。
 */
import fs from 'node:fs';
import path from 'pathe';
import { ROOT, rel, walkTsFiles } from './shared.ts';

/** 分层与依赖边界：领域与评分核心、仓储、Hono 网关、领域模块、用例层、应用之间 */
export function checkBoundaries(failures: string[]): void {
  // 2. Domain & rubric-core layer isolation (DOC-08 Gate #1)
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

  // 本体模型（packages/ontology）同样只宣告与求值，不碰框架、数据库与日志
  for (const pkgDir of [
    'packages/domain/src',
    'packages/rubric-core/src',
    'packages/ontology/src',
  ]) {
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

  // 11. 领域模块边界（DOC-04 §1.1）：领域层按本体模块分子域；研发管理与通用任务不得引用任务种类（评审、检查、能力）
  //     与评分模型内核；评审分派不得引用评审的其他部分
  const domainSrc = path.join(ROOT, 'packages/domain/src');
  const taskKindModules = /(^|\/)(review|check|capability)\/|rubric-core/;
  const importsOf = (file: string) =>
    [...fs.readFileSync(file, 'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  for (const dir of ['research', 'tasks']) {
    for (const file of walkTsFiles(path.join(domainSrc, dir))) {
      for (const spec of importsOf(file)) {
        if (taskKindModules.test(spec)) {
          failures.push(
            `Domain module boundary violation in ${rel(file)}: ${dir}/ must not import task-kind module "${spec}"`,
          );
        }
      }
    }
  }
  for (const file of walkTsFiles(path.join(domainSrc, 'review/assignments'))) {
    for (const spec of importsOf(file)) {
      const target = rel(path.resolve(path.dirname(file), spec));
      if (
        /rubric-core/.test(spec) ||
        (target.startsWith('packages/domain/src/review/') &&
          !target.startsWith('packages/domain/src/review/assignments/'))
      ) {
        failures.push(
          `Assignment boundary violation in ${rel(file)}: review/assignments must not import "${spec}"`,
        );
      }
    }
  }
  const allowedDomainDirs = new Set([
    'common',
    'ports',
    'research',
    'tasks',
    'review',
    'materials',
    'check',
    'capability',
    'people',
    'notifications',
  ]);
  for (const entry of fs.readdirSync(domainSrc, { withFileTypes: true })) {
    if (entry.isDirectory() && !allowedDomainDirs.has(entry.name)) {
      failures.push(
        `Unexpected domain module packages/domain/src/${entry.name}; business logic belongs under one of the ontology modules (${[...allowedDomainDirs].join(', ')})`,
      );
    }
  }

  // 12. 用例层边界（DOC-04 §2）：packages/application 只编排领域规则，依赖 domain / contracts / rubric-core 与端口，
  //     不碰 HTTP、数据库驱动与 infrastructure；API 路由不直接调用领域模块的规则，而是调用用例；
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
      if (
        /packages\/domain\/src\/(research|tasks|review|materials|check|capability|people|notifications)\//.test(
          m[1],
        )
      ) {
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

  // 18. 应用之间不互相引用（DOC-04 §2）：维护动作（备份、AI 执行记录清理）在用例层 application/maintenance.ts，
  //     接口层与 worker 都调用它；apps/api 只有进程入口 index.ts 可以引用 apps/worker（内嵌 worker 时启动调度循环），
  //     apps/worker 不引用 apps/api
  for (const [fromApp, toApp, allowed] of [
    ['api', 'worker', new Set(['apps/api/src/index.ts'])],
    ['worker', 'api', new Set<string>()],
  ] as const) {
    for (const file of walkTsFiles(path.join(ROOT, `apps/${fromApp}/src`))) {
      const relative = rel(file);
      if (allowed.has(relative)) continue;
      for (const m of fs
        .readFileSync(file, 'utf8')
        .matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) {
        if (new RegExp(`(^|/)${toApp}/src/`).test(m[1]) && m[1].startsWith('../')) {
          failures.push(
            `${relative} imports apps/${toApp} ("${m[1]}"); share the flow through packages/application instead`,
          );
        }
      }
    }
  }
}
