/**
 * 一致性检查·前端：错误提示、接口类型、请求入口、接口层不用 any、按能力而非角色判断。
 */
import fs from 'node:fs';
import path from 'pathe';
import { ROOT, rel, walkTsFiles } from './shared.ts';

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

/** 前端：错误提示、接口类型、请求入口、接口层不用 any、按能力而非角色判断 */
export function checkFrontend(failures: string[]): void {
  // 15. 前端错误提示（DOC-04 §3 第 4 点）：界面上的 errorMessage 一律取 src/lib/errors.ts 的版本，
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

  // 22. 前端接口类型（DOC-04 §3 第 9 点）：前端从 packages/application 只取用例函数的返回类型，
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

  // 23. 页面不直接发请求（DOC-04 §3 第 9 点）：src/lib/api.ts 的 apiFetch / apiUpload / apiDownload
  //     与浏览器的 fetch 只在 src/api/ 与 src/lib/api.ts 里用，页面一律调 src/api/ 的函数。
  //     例外：下载按钮（src/components/DownloadButton.tsx）收 src/api/ 给出的下载路径，自己调 apiDownload；
  //     前端错误回报（src/lib/error-report.ts）直接用 fetch，免得回报失败又经 apiFetch 回报自己。
  const requestHelper = /\b(apiFetch|apiUpload|apiDownload)\b/g;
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

  // 24. 接口层不用 any（DOC-04 §3 第 9 点）：src/api/ 的请求体、查询参数与返回值类型都从 contracts 与用例推出，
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

  // 25. 前端不按角色判断（DOC-04 §3 第 9 点，第 17 条的前端补充）：页面按能力判断（can / isScoreBlind / canOpenRubrics），
  //     角色只用来显示名称（roleLabelOf）。除 src/app/permissions.ts（登录者类型与能力判断）、
  //     src/lib/labels.ts（角色名称）与人员、账号的维护页（编辑的就是别人的角色）外：
  //     - 不写角色名字面量 'SYS_ADMIN' / 'BIZ_ADMIN' / 'LEADER'；
  //     - 不读对象上的 accountKind / isBizAdmin / isLeader（角色只经 can 与 roleLabelOf 使用）；
  //       按账号种类筛选列表的查询参数不算读。
  //     类型里以字符串写的字段名（如 Pick<CurrentUser, 'accountKind'>）不算。
  const roleFiles = new Set([
    'src/app/permissions.ts',
    'src/lib/labels.ts',
    'src/features/admin/console/UsersAdminTab.tsx',
    'src/features/admin/console/UserModals.tsx',
    'src/features/admin/console/AdminAccountsTab.tsx',
  ]);
  for (const { relative, text } of frontendSources()) {
    if (roleFiles.has(relative)) continue;
    const noComments = maskSource(text, false);
    for (const m of noComments.matchAll(/(['"`])(SYS_ADMIN|BIZ_ADMIN|LEADER)\1/g)) {
      failures.push(
        `${relative}:${lineAt(noComments, m.index)} names role ${m[2]}; decide by capability with can() from src/app/permissions.ts`,
      );
    }
    maskSource(text, true)
      .split('\n')
      .forEach((line, index) => {
        if (/\.\s*(accountKind|isBizAdmin|isLeader)\b/.test(line)) {
          failures.push(
            `${relative}:${index + 1} reads a role flag; pages decide by capability (can / isScoreBlind) and only show roles through roleLabelOf`,
          );
        }
      });
  }

  // 25b. 运行态界面术语边界（DOC-09 P7、AGENTS.md §3）：src/ 非注释代码中不得向业务人员暴露内部术语「元任务」，
  //      统一转译为「办理步骤 / 办理步骤模板」。
  for (const { relative, text } of frontendSources()) {
    const noComments = maskSource(text, false);
    for (const m of noComments.matchAll(/元任务/g)) {
      failures.push(
        `${relative}:${lineAt(noComments, m.index)} exposes internal term "元任务" in runtime UI; use "办理步骤" (DOC-09 P7)`,
      );
    }
  }
}
