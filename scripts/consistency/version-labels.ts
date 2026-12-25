/**
 * 一致性检查·不带版本标签：测试名、代码注释、文档 DOC-01~DOC-07 正文。
 */
import fs from 'node:fs';
import path from 'pathe';
import { ROOT, rel, walkTsFiles } from './shared.ts';

/** 不带版本标签：测试名、代码注释、文档 DOC-01~DOC-07 正文 */
export function checkVersionLabels(failures: string[]): void {
  // 19. 测试按功能命名（DOC-04 §3 第 8 条）：测试文件名与 describe / test 标题写测的是什么功能，不带版本或阶段标签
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

  // 20. 代码注释不带设计版本标签（DOC-04 §3 第 8 条）：注释说明代码现在做什么、为什么，不写它是哪一版加的
  //     （如 v7.3：、P5.2 之前）；版本史在 git 记录里，注释里的版本号随迭代失效，读者还得去查它指什么。
  //     只看注释：测试数据、版本字段（versionTag）、SQL 迁移不受影响；v1 不算标签
  //     （/api/v1 与“评分模型 v1”都是现行名称）。这几条规则的说明里要举例，所以跳过本文件。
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
      if (relative === 'scripts/consistency/version-labels.ts') continue;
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

  // 21. 文档 DOC-01~DOC-07 正文不带设计版本标签（DOC-04 §3 第 8 条）：正文描述系统现状或目标模型，
  //     版本演进记在各文档末尾的「修订记录」里。
  //     行内代码与代码块（如 Mermaid 的 stateDiagram-v2）里的写法不算；标签在文档里都是小写 v，大写的 V2.1 之类是示例数据，不算；
  //     `DOC-08-IMPL-PLAN` 本身就是版本记录，不检查。
  const DESIGN_DOCS = /^(?:business-model|ontology-design|0[3-7]_.*)\.md$/;
  const docDesignLabel = /\b(?:v(?:[2-9]|[1-9]\d)(?:\.\d+)?|P\d+\.\d+)\b/;
  for (const file of fs.readdirSync(path.join(ROOT, 'docs'))) {
    if (!DESIGN_DOCS.test(file)) continue;
    const relative = `docs/${file}`;
    const lines = fs.readFileSync(path.join(ROOT, 'docs', file), 'utf8').split(/\r?\n/);
    const historyAt = lines.findIndex((line) => line.trim() === '## 修订记录');
    if (historyAt < 0) {
      failures.push(`${relative} has no "## 修订记录" section; keep the version history there`);
    }
    let inFence = false;
    lines.slice(0, historyAt < 0 ? lines.length : historyAt).forEach((line, index) => {
      if (line.trimStart().startsWith('```')) inFence = !inFence;
      if (inFence) return;
      const label = docDesignLabel.exec(line.replace(/`[^`]*`/g, ''));
      if (label) {
        failures.push(
          `${relative}:${index + 1} carries design label "${label[0]}"; describe the current behaviour and move the history to 修订记录`,
        );
      }
    });
  }
}
