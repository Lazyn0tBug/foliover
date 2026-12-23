/**
 * 一致性检查·本体文档与本体模型：DOC-00 第 3 节定义的对象与 packages/ontology 的对象清单一致。
 */
import fs from 'node:fs';
import path from 'pathe';
import { ontology } from '../../packages/ontology/src/index.ts';
import { ROOT } from './shared.ts';

/** 第 3 节里以「中文（`Name`）」定义、但不是业务对象的实现机制 */
const MECHANISMS = new Set(['TaskTypeHandler']);

/** 取 DOC-00 某一节（### x.y）的正文，到下一个同级或上级标题为止 */
function sectionText(lines: string[], section: string): string | null {
  const start = lines.findIndex((l) => l.startsWith(`### ${section} `));
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && /^#{2,3} /.test(l));
  return lines.slice(start, end < 0 ? lines.length : end).join('\n');
}

/** 本体文档与本体模型的对象清单一致 */
export function checkOntologyModel(failures: string[]): void {
  // 29. 本体文档与本体模型同步（DOC-00 第 9 节）：
  //     (a) 第 3 节标题与加粗条目里以「中文（`Name`）」定义的每个概念，都是模型里的对象，
  //         或是模型动作宣告的概念（如分派 `Dispatch` 落成动作 confirmDispatch）；实现机制列在 MECHANISMS。
  //     (b) 模型里的每个对象，都在它的 docRef 指向的小节里以 `Name` 出现。
  //     两者都满足，文档改了对象而模型没改、或模型加了对象而文档没写，就会在这里报出来。
  const doc = fs.readFileSync(path.join(ROOT, 'docs/00_ontology.md'), 'utf8');
  const lines = doc.split(/\r?\n/);
  const s3start = lines.findIndex((l) => l.startsWith('## 3. '));
  const s3end = lines.findIndex((l, i) => i > s3start && l.startsWith('## 4. '));
  if (s3start < 0 || s3end < 0) {
    failures.push(
      'docs/00_ontology.md has no "## 3." / "## 4." sections; cannot compare with packages/ontology',
    );
    return;
  }

  const objectNames = new Set(ontology.objects.map((o) => o.name));
  const concepts = new Set(ontology.actions.flatMap((a) => (a.concept ? [a.concept] : [])));
  const defined = new Set<string>();
  for (const line of lines.slice(s3start, s3end)) {
    const isHeading = line.startsWith('### ');
    const chunks = isHeading ? [line] : [...line.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]);
    for (const chunk of chunks) {
      for (const m of chunk.matchAll(/（`([A-Z][A-Za-z]+)`）/g)) defined.add(m[1]);
    }
  }
  for (const name of defined) {
    if (!objectNames.has(name) && !concepts.has(name) && !MECHANISMS.has(name)) {
      failures.push(
        `DOC-00 §3 defines \`${name}\` but packages/ontology has no such object or action concept; add it to the ontology model`,
      );
    }
  }

  for (const obj of ontology.objects) {
    const section = /§(\d+\.\d+)/.exec(obj.docRef)?.[1];
    const text = section ? sectionText(lines, section) : null;
    if (!text) {
      failures.push(
        `Ontology object ${obj.name} points to ${obj.docRef}, which is not a section of DOC-00`,
      );
    } else if (!text.includes(`\`${obj.name}\``)) {
      failures.push(
        `Ontology object ${obj.name} is not named in ${obj.docRef}; write \`${obj.name}\` there`,
      );
    }
  }
}
