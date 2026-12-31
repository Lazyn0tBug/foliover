/**
 * 项目终止与立项退回、撤回（DOC-02 §8.2）：研发中止、立项退回与立项撤回均不可撤销；
 * 评审结果不决定结局，由业务管理员（退回/中止）或项目负责人（主动撤回）确认登记。
 */
import type { ActionDef } from '../kernel.ts';
import { at, block, listOf, p, ref, str, type Facts } from '../define.ts';

const APP = 'packages/application/src';
const DOMAIN = 'packages/domain/src';

export const terminationActions: ActionDef<Facts>[] = [
  {
    name: 'registerTermination',
    label: '登记研发中止',
    on: 'ProjectTermination',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.2',
    implStatus: 'IMPLEMENTED',
    params: {
      projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN'),
      reason: p('中止原因', str, true, 'BIZ_ADMIN'),
      materialIds: p('依据资料', listOf(ref('Material')), false, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('afterInitiation', '项目已立项且处于有效运行中（未交付、未中止）', 'IMPLEMENTED'),
      block('notScoring', '项目没有正在打分的评审', 'IMPLEMENTED'),
      block('notTerminated', '项目没有登记研发中止', 'IMPLEMENTED'),
    ],
    effects: [
      '项目的结局为研发中止（不可撤销）',
      '筹备中的那一轮作废，没有结论的评审项关闭',
      '项目移出还没有开始的任务，不再进入之后开始的任务',
      '项目人员收到通知',
    ],
    audit: '记录登记人、时间、原因与依据资料',
    implementedBy: [
      at(`${APP}/termination.ts`, 'registerTermination'),
      at(`${DOMAIN}/research/termination.ts`, 'planTermination'),
    ],
  },
  {
    name: 'returnInitiation',
    label: '立项退回',
    on: 'ProjectTermination',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.2',
    implStatus: 'IMPLEMENTED',
    params: {
      projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN'),
      reason: p('退回原因', str, true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('inInitiation', '项目尚未立项且处于进行中', 'IMPLEMENTED'),
      block('notScoring', '项目没有正在打分的评审', 'IMPLEMENTED'),
    ],
    effects: [
      '项目的结局为未立项（不可撤销）',
      '筹备中的评审作废，未结评审项关闭，移出未开始任务',
      '项目人员收到通知',
    ],
    audit: '记录操作人、时间与退回原因',
    implementedBy: [
      at(`${APP}/initiation.ts`, 'returnInitiationProject'),
      at(`${DOMAIN}/research/initiation.ts`, 'planInitiationTermination'),
    ],
  },
  {
    name: 'withdrawInitiation',
    label: '立项撤回',
    on: 'ProjectTermination',
    actor: 'PROJECT_MEMBER',
    docRef: 'DOC-02 §8.2',
    implStatus: 'IMPLEMENTED',
    params: {
      projectId: p('项目', ref('Project'), true, 'PROJECT_MEMBER'),
      reason: p('撤回原因', str, true, 'PROJECT_MEMBER'),
    },
    preconditions: [
      block('isOwner', '操作人为项目负责人', 'IMPLEMENTED'),
      block('inInitiation', '项目尚未立项且处于进行中', 'IMPLEMENTED'),
      block('notScoring', '项目没有正在打分的评审', 'IMPLEMENTED'),
    ],
    effects: [
      '项目的结局为未立项（不可撤销）',
      '筹备中的评审作废，未结评审项关闭，移出未开始任务',
      '业务管理员收到通知',
    ],
    audit: '记录操作人、时间与撤回原因',
    implementedBy: [
      at(`${APP}/initiation.ts`, 'withdrawInitiationProject'),
      at(`${DOMAIN}/research/initiation.ts`, 'planInitiationTermination'),
    ],
  },
];
