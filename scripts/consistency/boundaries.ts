/**
 * 一致性检查·分层与依赖边界：领域与评分核心、仓储、Hono 网关、领域模块、用例层、应用之间。
 */
import fs from 'node:fs';
import path from 'pathe';
import { PORT_GROUPS } from '../../packages/domain/src/ports/repository-context.ts';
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

  // 2b. Common data-io package isolation (DOC-10-COMMON-CAPABILITIES §1.2):
  //     packages/data-io 零业务域依赖；data-io/json 仅允许外部依赖 zod（白名单）。
  const dataIoDir = path.join(ROOT, 'packages/data-io/src');
  if (fs.existsSync(dataIoDir)) {
    const forbiddenBusinessRefs = [
      'packages/domain',
      'packages/application',
      'packages/ontology',
      'packages/rubric-core',
      'packages/infrastructure',
      'packages/db',
      'packages/agent-harness',
      'apps/',
      'src/',
    ];
    const allowedJsonExternalImports = new Set(['zod']);
    const importSpecRx = /(?:(?:from|import)\s+|(?:import|require)\(\s*)['"]([^'"]+)['"]/g;
    for (const file of walkTsFiles(dataIoDir)) {
      const relative = rel(file);
      const content = fs.readFileSync(file, 'utf8');
      if (/\bconsole\.(log|info|warn|error)\b/.test(content)) {
        failures.push(`Forbidden console.* usage in data-io module ${relative}`);
      }
      for (const m of content.matchAll(importSpecRx)) {
        const spec = m[1];
        if (spec.startsWith('.')) {
          const target = rel(path.resolve(path.dirname(file), spec));
          if (forbiddenBusinessRefs.some((p) => target.startsWith(p))) {
            failures.push(`data-io isolation violation in ${relative}: imports ${target}`);
          }
        } else if (relative.startsWith('packages/data-io/src/json/')) {
          const pkgName = spec.startsWith('@')
            ? spec.split('/').slice(0, 2).join('/')
            : spec.split('/')[0];
          if (!allowedJsonExternalImports.has(pkgName)) {
            failures.push(
              `data-io/json pure isolation violation in ${relative}: imports "${spec}"`,
            );
          }
        }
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

  // 11. 领域模块边界（DOC-04 §1.1）：领域层按 5 大应用域与本体模块隔离
  const domainSrc = path.join(ROOT, 'packages/domain/src');
  const importsOf = (file: string) =>
    [...fs.readFileSync(file, 'utf8').matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)].map(
      (m) => m[1],
    );
  const domainBoundaryRules: Array<{
    dirs: readonly string[];
    forbidden: RegExp;
    label: string;
  }> = [
    {
      dirs: ['people', 'research', 'materials', 'tasks'],
      forbidden: /(^|\/)(review|check|capability)\/|rubric-core/,
      label: 'must not import task-kind or rubric-core module',
    },
    {
      dirs: ['capability'],
      forbidden: /(^|\/)(tasks|review|check)\/|rubric-core/,
      label: 'must stay decoupled from scheduler, review, and check modules',
    },
    {
      dirs: ['notifications'],
      forbidden: /(^|\/)(tasks|review|check|capability)\/|rubric-core/,
      label: 'must stay decoupled from business domain modules',
    },
    {
      dirs: ['check'],
      forbidden: /(^|\/)(review|capability)\/|rubric-core/,
      label: 'must not import review, capability, or rubric-core module',
    },
    {
      dirs: ['review'],
      forbidden: /(^|\/)(check|capability)\//,
      label: 'must not import check or capability module',
    },
  ];
  for (const rule of domainBoundaryRules) {
    for (const dir of rule.dirs) {
      const fullDir = path.join(domainSrc, dir);
      if (!fs.existsSync(fullDir)) continue;
      for (const file of walkTsFiles(fullDir)) {
        for (const spec of importsOf(file)) {
          if (rule.forbidden.test(spec)) {
            failures.push(
              `Domain module boundary violation in ${rel(file)}: ${dir}/ ${rule.label} ("${spec}")`,
            );
          }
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

  // 11b. 跨应用域边界与窄仓储端口守卫（DOC-04 §1.1）
  const appSrc = path.join(ROOT, 'packages/application/src');
  const allKnownRepos = new Set<string>(Object.values(PORT_GROUPS).flat());
  const repoAccessesOf = (content: string): string[] => {
    const out = new Set<string>();
    for (const m of content.matchAll(/\b(?:repos|tx|txRepos)\.([a-zA-Z]+)\b/g)) {
      if (allKnownRepos.has(m[1])) out.add(m[1]);
    }
    for (const m of content.matchAll(
      /\{([^}]+)\}\s*=\s*(?:[a-zA-Z_$][\w$]*\.)?(?:repos|tx|txRepos)\b/g,
    )) {
      for (const ident of m[1].matchAll(/\b([a-zA-Z]+)\b/g)) {
        if (allKnownRepos.has(ident[1])) out.add(ident[1]);
      }
    }
    return [...out];
  };
  const notifAllowed = new Set([
    'packages/application/src/domain-events.ts',
    'packages/application/src/inbox.ts',
    'packages/application/src/account.ts',
  ]);
  const appDomainRules: Array<{
    match: (relativePath: string) => boolean;
    allowedPorts?: Set<string>;
    forbiddenImports?: RegExp;
    label: string;
  }> = [
    {
      match: (p) => p.startsWith('packages/application/src/capabilities/'),
      allowedPorts: new Set<string>([
        ...PORT_GROUPS.base,
        ...PORT_GROUPS.capability,
        'taskConclusions',
      ]),
      forbiddenImports:
        /^packages\/application\/src\/(review|reviews\/|executions\/|assignments\/|checks\/|tasks|task-|delivery\/)/,
      label: 'Capability domain',
    },
    {
      match: (p) => p.startsWith('packages/application/src/checks/'),
      allowedPorts: new Set<string>([
        ...PORT_GROUPS.base,
        ...PORT_GROUPS.scheduler,
        ...PORT_GROUPS.check,
      ]),
      forbiddenImports:
        /^packages\/application\/src\/(capabilities\/|delivery\/|executions\/|reviews\/|assignments\/)/,
      label: 'Check domain',
    },
    {
      match: (p) => /^packages\/application\/src\/dashboard(-analysis(-data)?)?\.ts$/.test(p),
      allowedPorts: new Set<string>([
        ...PORT_GROUPS.base,
        ...PORT_GROUPS.dashboard,
        'reviews',
        'activities',
        'executions',
      ]),
      forbiddenImports:
        /^packages\/application\/src\/(capabilities\/|checks\/|delivery\/|tasks|task-)/,
      label: 'Dashboard read-only domain',
    },
    {
      match: (p) =>
        /^packages\/application\/src\/(tasks|task-progress|task-templates|meta-task-templates)\.ts$/.test(
          p,
        ),
      forbiddenImports:
        /^packages\/application\/src\/(capabilities\/|checks\/|delivery\/|executions\/|assignments\/)/,
      label: 'Scheduler core',
    },
    {
      match: (p) => /^packages\/application\/src\/(termination|initiation)\.ts$/.test(p),
      forbiddenImports: /^packages\/application\/src\/(capabilities\/|checks\/)/,
      label: 'Project lifecycle',
    },
  ];
  for (const file of walkTsFiles(appSrc)) {
    const relative = rel(file);
    const content = fs.readFileSync(file, 'utf8');
    const accesses = repoAccessesOf(content);
    if (accesses.includes('notifications') && !notifAllowed.has(relative)) {
      failures.push(
        `Notification boundary violation in ${relative}: direct .notifications access forbidden (publish via domain-events.ts)`,
      );
    }
    const resolvedImports = importsOf(file)
      .filter((s) => s.startsWith('.'))
      .map((s) => rel(path.resolve(path.dirname(file), s)));
    for (const rule of appDomainRules) {
      if (!rule.match(relative)) continue;
      if (rule.allowedPorts) {
        for (const repo of accesses) {
          if (!rule.allowedPorts.has(repo)) {
            failures.push(
              `Narrow port violation in ${relative}: ${rule.label} must not access repos.${repo}`,
            );
          }
        }
      }
      if (rule.forbiddenImports) {
        for (const target of resolvedImports) {
          if (rule.forbiddenImports.test(target)) {
            failures.push(
              `Cross-domain import violation in ${relative}: ${rule.label} must not import "${target}"`,
            );
          }
        }
      }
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
