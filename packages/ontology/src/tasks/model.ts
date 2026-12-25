/**
 * 任务与通知的推出值（DOC-02 §7.1）：任务状态与日程。生成任务的动作在评审里（DOC-02 §8.3）。
 */
import type { LogicDef } from '../kernel.ts';
import { at } from '../define.ts';

export const taskLogic: LogicDef[] = [
  {
    name: 'taskStatus',
    label: '任务状态',
    kind: 'DERIVED',
    on: ['Task', 'TaskProject', 'Score'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'IMPLEMENTED',
    rule: '任务中的项目在该轮都已提交打分即已完成；评审会关闭前更换专家即已取消。',
    implementedBy: at('packages/domain/src/tasks/dispatch.ts', 'projectTaskStatus'),
  },
  {
    name: 'schedule',
    label: '日程',
    kind: 'DERIVED',
    on: ['Arrangement', 'Task'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PLANNED',
    rule: '与本人有关的组织安排：参与的项目、参与的人员、任务；不单独保存。',
  },
];
