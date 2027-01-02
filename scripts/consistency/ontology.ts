/**
 * 一致性检查·本体设计与本体模型：docs/02_ontology_design.md（DOC-02）与 packages/ontology 逐项一致。
 */
import fs from 'node:fs';
import path from 'pathe';
import {
  listCodeRefs,
  ONTOLOGY_DRIFT_LEDGER,
  ontology,
  validateDriftLedger,
  validateOntology,
  type PropertyType,
} from '../../packages/ontology/src/index.ts';
import { ROOT } from './shared.ts';

const DOC = 'docs/02_ontology_design.md';

/** 取以 heading 开头的一节（## 或 ###），到下一个同级或上级标题为止 */
function sectionLines(lines: string[], heading: string): string[] {
  const start = lines.findIndex((l) => l.startsWith(heading));
  if (start < 0) return [];
  const level = heading.indexOf(' ');
  const end = lines.findIndex((l, i) => i > start && /^#{2,3} /.test(l) && l.indexOf(' ') <= level);
  return lines.slice(start, end < 0 ? lines.length : end);
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());

function enumValues(type: PropertyType): string[] | null {
  if (type.kind === 'enum') return [...type.values];
  if (type.kind === 'list') return enumValues(type.of);
  return null;
}

/** 本体设计与本体模型一致 */
export function checkOntologyModel(failures: string[]): void {
  // 29. 本体设计与本体模型同步（DOC-02 §1）：
  //     (a) 第 3 节以「中文（`Name`）」列出的对象，与模型的对象一一对应；
  //     (b) 每个对象在它 docRef 指向的第 4 节小节里有属性表，属性的代码名、是否必填与枚举取值都与模型一致；
  //     (c) 第 8 节各表列出的动作与模型的动作一一对应，并在它 docRef 指向的小节里；
  //     (d) 第 7.1 节列出的推出值与模型的推出值一一对应；不变量指向第 7.2 节存在的条目。
  //     文档改了而模型没改，或模型改了而文档没写，都在这里报出来。
  const file = path.join(ROOT, DOC);
  if (!fs.existsSync(file)) {
    failures.push(`${DOC} is missing; cannot compare with packages/ontology`);
    return;
  }
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const s3 = sectionLines(lines, '## 3. ');
  const s4 = sectionLines(lines, '## 4. ');
  const s7 = sectionLines(lines, '## 7. ');
  const s8 = sectionLines(lines, '## 8. ');
  if (!s3.length || !s4.length || !s7.length || !s8.length) {
    failures.push(`${DOC} lacks section 3, 4, 7 or 8; cannot compare with packages/ontology`);
    return;
  }

  // (a)
  const listed = new Set<string>();
  for (const l of s3) {
    const m = /^\|\s*[^|]+（`([A-Z][A-Za-z]+)`）\s*\|/.exec(l);
    if (m) listed.add(m[1]);
  }
  const modelObjects = new Map(ontology.objects.map((o) => [o.name, o]));
  for (const name of listed) {
    if (!modelObjects.has(name))
      failures.push(`${DOC} §3 lists \`${name}\`, but packages/ontology has no such object`);
  }
  for (const name of modelObjects.keys()) {
    if (!listed.has(name)) failures.push(`Ontology object ${name} is not listed in ${DOC} §3`);
  }

  // (b)
  for (const obj of ontology.objects) {
    const sub = /^DOC-02 §(4\.\d+)$/.exec(obj.docRef)?.[1];
    if (!sub) {
      failures.push(
        `Ontology object ${obj.name} should point to a subsection of ${DOC} §4, not ${obj.docRef}`,
      );
      continue;
    }
    const block = sectionLines(lines, `### ${sub} `);
    const at = block.findIndex((l) =>
      new RegExp(`^\\*\\*[^*]*（\`${obj.name}\`[^）]*）\\*\\*`).test(l),
    );
    if (at < 0) {
      failures.push(`${DOC} §${sub} has no property table for ${obj.name}`);
      continue;
    }
    const rows = new Map<string, string[]>();
    for (const l of block.slice(at + 1)) {
      if (l.startsWith('**')) break;
      const m = /^\|\s*`(\w+)`\s*\|/.exec(l);
      if (m) rows.set(m[1], cells(l));
    }
    const keys = Object.keys(obj.properties).filter((k) => !(k === 'id' && !obj.specializes));
    for (const key of keys) {
      const row = rows.get(key);
      const prop = obj.properties[key];
      if (!row) {
        failures.push(`${obj.name}.${key} is in packages/ontology but not in ${DOC} §${sub}`);
        continue;
      }
      if ((row[3] === '是') !== prop.required) {
        failures.push(`${obj.name}.${key}: required differs between ${DOC} and packages/ontology`);
      }
      const values = enumValues(prop.type);
      if (values) {
        const documented = [...row[2].matchAll(/`([A-Z_]+)`/g)].map((m) => m[1]);
        const same =
          row[2].includes('同') || documented.sort().join() === [...values].sort().join();
        if (!same)
          failures.push(
            `${obj.name}.${key}: enum values differ between ${DOC} and packages/ontology`,
          );
      }
    }
    for (const key of rows.keys()) {
      if (!keys.includes(key))
        failures.push(
          `${DOC} §${sub} lists ${obj.name}.${key}, but packages/ontology has no such property`,
        );
    }
  }

  // (c)
  const actionAt = new Map<string, string>();
  let current = '';
  for (const l of s8) {
    const h = /^### (8\.\d+) /.exec(l);
    if (h) current = h[1];
    const m = /^\|\s*[^|`]+（`(\w+)`）\s*\|/.exec(l);
    if (m) actionAt.set(m[1], current);
  }
  const modelActions = new Map(ontology.actions.map((a) => [a.name, a]));
  for (const [name, sub] of actionAt) {
    const action = modelActions.get(name);
    if (!action)
      failures.push(
        `${DOC} §${sub} lists action \`${name}\`, but packages/ontology has no such action`,
      );
    else if (action.docRef !== `DOC-02 §${sub}`)
      failures.push(
        `Ontology action ${name} points to ${action.docRef}, but ${DOC} lists it in §${sub}`,
      );
  }
  for (const name of modelActions.keys()) {
    if (!actionAt.has(name)) failures.push(`Ontology action ${name} is not listed in ${DOC} §8`);
  }

  // (d)
  const derived = new Set<string>();
  for (const l of sectionLines(s7, '### 7.1 ')) {
    const m = /^\|\s*[^|`]+（`(\w+)`）\s*\|/.exec(l);
    if (m) derived.add(m[1]);
  }
  const invariantCount = sectionLines(s7, '### 7.2 ').filter((l) => /^\d+\. /.test(l)).length;
  for (const l of ontology.logic) {
    if (l.kind === 'DERIVED' && !derived.has(l.name))
      failures.push(`Derived logic ${l.name} is not listed in ${DOC} §7.1`);
    if (l.kind === 'INVARIANT') {
      const n = Number(/^DOC-02 §7\.2 第 (\d+) 条$/.exec(l.docRef)?.[1] ?? 0);
      if (n < 1 || n > invariantCount)
        failures.push(
          `Invariant ${l.name} should point to an item of ${DOC} §7.2, not ${l.docRef}`,
        );
    }
  }
  const modelDerived = new Set(
    ontology.logic.filter((l) => l.kind === 'DERIVED').map((l) => l.name),
  );
  for (const name of derived) {
    if (!modelDerived.has(name))
      failures.push(
        `${DOC} §7.1 lists \`${name}\`, but packages/ontology has no such derived logic`,
      );
  }

  // (e) 本体模型内部结构自洽与 implementedBy 指向真实文件/导出（在 pre-commit 阶段即拦截悬空引用）
  for (const problem of validateOntology(ontology)) {
    failures.push(`Ontology model validation failed: ${problem}`);
  }
  const sourceCache = new Map<string, string>();
  for (const { owner, ref } of listCodeRefs(ontology)) {
    const abs = path.join(ROOT, ref.file);
    if (!fs.existsSync(abs)) {
      failures.push(`Ontology ${owner} implementedBy missing file: ${ref.file}`);
      continue;
    }
    let src = sourceCache.get(abs);
    if (src === undefined) {
      src = fs.readFileSync(abs, 'utf8');
      sourceCache.set(abs, src);
    }
    const exported = new RegExp(
      `^export\\s+(?:async\\s+)?(?:function\\*?|const|let|class|type|interface|enum)\\s+${ref.exportName}\\b|^export\\s*\\{[^}]*\\b${ref.exportName}\\b(?!\\s+as\\b)`,
      'm',
    );
    if (!exported.test(src)) {
      failures.push(
        `Ontology ${owner} implementedBy missing export \`${ref.exportName}\` in ${ref.file}`,
      );
    }
  }

  // (f) 标为 IMPLEMENTED 的逻辑与动作必须声明 implementedBy
  for (const l of ontology.logic) {
    if (l.implStatus === 'IMPLEMENTED' && !l.implementedBy) {
      failures.push(`Implemented ontology logic \`${l.name}\` must declare implementedBy`);
    }
  }
  for (const a of ontology.actions) {
    if (a.implStatus === 'IMPLEMENTED' && (!a.implementedBy || a.implementedBy.length === 0)) {
      failures.push(`Implemented ontology action \`${a.name}\` must declare implementedBy`);
    }
  }

  // (g) 受控差异清单双向校验：所有 PARTIAL / PLANNED 必须显式登记，收口翻绿后必须移除
  for (const problem of validateDriftLedger(ontology, ONTOLOGY_DRIFT_LEDGER)) {
    failures.push(problem);
  }
}
