/**
 * 由本体模型生成可读页面：bun run ontology:page [输出路径]，缺省写到 dist/ontology.html。
 * 页面列出对象、属性、状态、关系、逻辑与动作，各标实施状态（DOC-00 第 9 节）。
 */
import fs from 'node:fs';
import path from 'pathe';
import { domains, ontology, validateOntology } from '../packages/ontology/src/index.ts';
import { renderOntologyHtml } from '../packages/ontology/src/render.ts';

const problems = validateOntology(ontology);
if (problems.length) {
  console.error(`本体模型不完整，未生成页面：\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
const out = path.resolve(process.argv[2] ?? 'dist/ontology.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, renderOntologyHtml(ontology, 'foliover 本体模型', domains));
console.log(`已生成 ${out}`);
