/**
 * 一致性检查入口：依次跑各分区的检查（scripts/consistency/），汇总失败项后输出。
 * 规则编号全局连续，写在各分区文件的注释里；文档里说的「一致性检查第 N 条」就是这个编号。
 */
import { checkBoundaries } from './consistency/boundaries.ts';
import { checkConventions } from './consistency/conventions.ts';
import { checkDeploymentPorts } from './consistency/deploy.ts';
import { checkDevPorts } from './consistency/dev-ports.ts';
import { checkFileLength } from './consistency/file-length.ts';
import { checkFrontend } from './consistency/frontend.ts';
import { checkOntologyModel } from './consistency/ontology.ts';
import { checkProject } from './consistency/project.ts';
import { checkVersionLabels } from './consistency/version-labels.ts';

const failures: string[] = [];

// 第 1、3–6、9 条
checkProject(failures);
// 第 2、7、8、11、12、18 条
checkBoundaries(failures);
// 第 10、13、14、16、17 条
checkConventions(failures);
// 第 19–21 条
checkVersionLabels(failures);
// 第 15、22–25 条
checkFrontend(failures);
// 第 26 条
checkFileLength(failures);
// 第 27 条
checkDeploymentPorts(failures);
// 第 28 条
checkDevPorts(failures);
// 第 29 条
checkOntologyModel(failures);

if (failures.length > 0) {
  console.error('Consistency check failed:\n' + failures.map((f) => `  - ${f}`).join('\n'));
  process.exit(1);
}

console.log(
  'foliover consistency check passed (package metadata, layer isolation, repository boundary, Hono gateway, offline assets, env vars, zod request/env boundaries, skeleton/task/activity boundary, application layer, doc scripts, cross-platform paths, structured logging, frontend error messages, UTC timestamps, permissions, app boundaries, test naming, comment version labels, doc version labels, frontend API types, frontend requests, API layer any, frontend roles, file length, deployment ports, dev ports and hosts, ontology document and model).',
);
