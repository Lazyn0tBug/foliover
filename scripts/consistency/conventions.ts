/**
 * 一致性检查·前后端共同的写法约定：请求校验、跨平台路径、结构化日志、UTC 时间、按能力判断权限。
 */
import fs from 'node:fs';
import path from 'pathe';
import { ROOT, rel, walkTsFiles } from './shared.ts';

/** 前后端共同的写法约定：请求校验、跨平台路径、结构化日志、UTC 时间、按能力判断权限 */
export function checkConventions(failures: string[]): void {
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

  // 14. 日志（DOC-04 §3 第 4 点）：服务端代码只用 packages/infrastructure/src/logger.ts 的 log（事件式、结构化），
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

  // 16. 时间统一（DOC-04 §3 第 7 点）：接口里的时间一律是 ISO 8601 UTC。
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

  // 17. 权限（DOC-04 §3）：角色与能力的对应只定义在 packages/domain/src/common/permissions.ts；
  //     路由用 requireCapability(能力) 放行，用例与领域规则用 can / assertCan / isScoreBlind，
  //     前端页面同样用 can / isScoreBlind（经 src/app/permissions.ts 转出）；
  //     除定义处外，任何代码都不拿账号种类和字面量比较（判断管理账号用 isAdminAccount）
  const permissionModules = new Set(['packages/domain/src/common/permissions.ts']);
  for (const scanDir of ['apps', 'packages', 'src']) {
    for (const file of walkTsFiles(path.join(ROOT, scanDir))) {
      const relative = rel(file);
      if (permissionModules.has(relative) || relative.includes('/tests/')) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (/accountKind\s*[!=]==\s*['"](ADMIN|PERSON)['"]/.test(content)) {
        failures.push(
          `Account kind literal comparison in ${relative}; use can / assertCan / isScoreBlind / isAdminAccount from packages/domain/src/common/permissions.ts`,
        );
      }
      if (/\brequirePlatformRole\(/.test(content)) {
        failures.push(
          `requirePlatformRole in ${relative}; guard routes with requireCapability(capability)`,
        );
      }
    }
  }

  // 17b. 密码与加密原语统一（DOC-10-COMMON-CAPABILITIES §5.4）：
  //      禁止弱散列（md5/sha1）；密码哈希（Bun.password）与对称加解密（createCipheriv/createDecipheriv）
  //      只允许收口在 packages/infrastructure/src/security.ts，避免算法或参数漂移。
  const securityModule = 'packages/infrastructure/src/security.ts';
  for (const scanDir of ['apps', 'packages']) {
    for (const file of walkTsFiles(path.join(ROOT, scanDir))) {
      const relative = rel(file);
      if (relative.includes('/tests/')) continue;
      const content = fs.readFileSync(file, 'utf8');
      if (/createHash\(\s*['"](?:md5|sha1)['"]\s*\)/i.test(content)) {
        failures.push(`Weak hash algorithm (md5/sha1) in ${relative}; use sha256 or Argon2id`);
      }
      if (relative !== securityModule) {
        if (/\bBun\.password\b/.test(content)) {
          failures.push(
            `Direct Bun.password usage in ${relative}; use hashPassword/verifyPassword from ${securityModule}`,
          );
        }
        if (/\bcreate(?:Cipher|Decipher)iv\s*\(/.test(content)) {
          failures.push(
            `Direct cipher usage in ${relative}; use encryptSecret/decryptSecret from ${securityModule}`,
          );
        }
      }
    }
  }
}
