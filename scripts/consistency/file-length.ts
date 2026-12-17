/**
 * 一致性检查·文件长度：前端与后端的源文件都不超过 500 行。
 */
import fs from 'node:fs';
import path from 'pathe';
import { ROOT, rel, walkTsFiles } from './shared.ts';

// 26. 单个源文件不超过 500 行（DOC-02 §3 第 8、9 点）：一个文件超过 500 行，多半是几件事挤在一起，找代码要翻很久。
//     前端（src/）超过时按规则、数据读写 Hook、展示组件拆开（「大组件的拆法」）；
//     后端（apps/*/src、packages/*/src）按职责拆成同目录的几个文件或子目录，入口文件保留原名，调用方改引用。
//     单测、测试辅助与脚本不在此列。例外写在下表并注明原因；例外文件已不超长或已不存在时报错，提醒把它从表里删掉。
const MAX_SOURCE_LINES = 500;
const lengthExemptions: Record<string, string> = {
  'packages/db/src/seed-data.ts': '演示种子数据，按表的先后排列，拆开后难对照各表之间的编号',
  'packages/contracts/src/requests.ts': '待拆：按接口分区拆开',
  'packages/application/src/reviews.ts': '待拆：评审用例',
};

function sourceRoots(): string[] {
  const roots = ['src'];
  for (const group of ['apps', 'packages']) {
    for (const entry of fs.readdirSync(path.join(ROOT, group), { withFileTypes: true })) {
      if (entry.isDirectory()) roots.push(`${group}/${entry.name}/src`);
    }
  }
  return roots;
}

function lineCount(text: string): number {
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

/** 文件长度：前后端源文件不超过 500 行，例外须注明原因且确实仍超长 */
export function checkFileLength(failures: string[]): void {
  for (const root of sourceRoots()) {
    for (const file of walkTsFiles(path.join(ROOT, root))) {
      const relative = rel(file);
      if (/(^|\/)tests\//.test(relative) || /\.test\.tsx?$/.test(relative)) continue;
      if (relative in lengthExemptions) continue;
      const lines = lineCount(fs.readFileSync(file, 'utf8'));
      if (lines > MAX_SOURCE_LINES) {
        const advice = relative.startsWith('src/')
          ? 'split it into rules, a data hook and display components'
          : 'split it by responsibility into sibling files or a subfolder, keeping the entry file name';
        failures.push(`${relative} has ${lines} lines (limit ${MAX_SOURCE_LINES}); ${advice}`);
      }
    }
  }
  for (const relative of Object.keys(lengthExemptions)) {
    const file = path.join(ROOT, relative);
    if (!fs.existsSync(file) || lineCount(fs.readFileSync(file, 'utf8')) <= MAX_SOURCE_LINES) {
      failures.push(
        `${relative} is listed as a length exemption but is missing or within ${MAX_SOURCE_LINES} lines; remove it from the list`,
      );
    }
  }
}
