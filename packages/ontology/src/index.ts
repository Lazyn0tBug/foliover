/**
 * foliover 本体模型（DOC-02）：按领域汇总对象、关系、逻辑与动作。
 */
import type { ActionDef, Ontology } from './kernel.ts';
import { capabilityActions, capabilityLogic } from './capability/model.ts';
import { capabilityObjects, capabilityRelations } from './capability/objects.ts';
import { checkActions, checkLogic } from './check/model.ts';
import { checkObjects, checkRelations } from './check/objects.ts';
import { materialLogic } from './materials/model.ts';
import { materialsObjects, materialsRelations } from './materials/objects.ts';
import { peopleActions, peopleLogic } from './people/model.ts';
import { peopleObjects, peopleRelations } from './people/objects.ts';
import { conventionActions, projectSetActions } from './research/actions.ts';
import { researchLogic } from './research/logic.ts';
import { researchObjects, researchRelations } from './research/objects.ts';
import { confirmReview, reviewFactActions, startNextRound } from './review/actions.ts';
import { reviewLogic } from './review/logic.ts';
import { reviewObjects, reviewRelations } from './review/objects.ts';
import { rubricActions } from './review/rubric-actions.ts';
import { sessionActions } from './review/session-actions.ts';
import { startScoring } from './review/start-scoring.ts';
import { tasksObjects, tasksRelations } from './tasks/objects.ts';
import { assignmentLogic, assignmentObjects, assignmentRelations } from './review/assignments.ts';
import {
  notificationLogic,
  notificationObjects,
  notificationRelations,
} from './notifications/objects.ts';

export * from './kernel.ts';
export * from './dictionary.ts';
export * from './drift-ledger.ts';
export * from './research/logic.ts';
export * from './review/logic.ts';
export { startScoring } from './review/start-scoring.ts';
export type { StartScoringContext } from './review/start-scoring.ts';
export { confirmReview, startNextRound } from './review/actions.ts';
export type { RoundConfirmContext, RoundDecisionContext } from './review/actions.ts';
export { acceptanceTestResult, duplicateMonths } from './check/model.ts';
export type { TestRoundRecord } from './check/model.ts';
export { checkVersionsAppendOnly } from './materials/model.ts';
export type { VersionRef } from './materials/model.ts';
export { checkPeopleInvariants } from './people/model.ts';
export type { PeopleSnapshot } from './people/model.ts';
export { findDerivationCycle } from './capability/model.ts';

/** 领域的划分，与本体设计第 3、4 节的分组一致，供可读页面分组 */
export const domains: readonly { label: string; objects: readonly string[] }[] = [
  { label: '研发管理', objects: researchObjects.map((o) => o.name) },
  { label: '任务与元任务', objects: tasksObjects.map((o) => o.name) },
  { label: '评审', objects: [...reviewObjects, ...assignmentObjects].map((o) => o.name) },
  { label: '检查', objects: checkObjects.map((o) => o.name) },
  { label: '资料与材料', objects: materialsObjects.map((o) => o.name) },
  { label: '人员与权限', objects: peopleObjects.map((o) => o.name) },
  { label: '通知', objects: notificationObjects.map((o) => o.name) },
  { label: '能力与成果', objects: capabilityObjects.map((o) => o.name) },
];

const typed = [startScoring, startNextRound, confirmReview] as ActionDef<unknown>[];

export const ontology: Ontology = {
  objects: [
    ...researchObjects,
    ...tasksObjects,
    ...reviewObjects,
    ...assignmentObjects,
    ...checkObjects,
    ...materialsObjects,
    ...peopleObjects,
    ...notificationObjects,
    ...capabilityObjects,
  ],
  relations: [
    ...researchRelations,
    ...tasksRelations,
    ...reviewRelations,
    ...assignmentRelations,
    ...checkRelations,
    ...materialsRelations,
    ...peopleRelations,
    ...notificationRelations,
    ...capabilityRelations,
  ],
  logic: [
    ...researchLogic,
    ...reviewLogic,
    ...checkLogic,
    ...materialLogic,
    ...peopleLogic,
    ...assignmentLogic,
    ...notificationLogic,
    ...capabilityLogic,
  ],
  actions: [
    ...(conventionActions as ActionDef<unknown>[]),
    ...(rubricActions as ActionDef<unknown>[]),
    ...(projectSetActions as ActionDef<unknown>[]),
    ...typed,
    ...(reviewFactActions as ActionDef<unknown>[]),
    ...(sessionActions as ActionDef<unknown>[]),
    ...(checkActions as ActionDef<unknown>[]),
    ...(capabilityActions as ActionDef<unknown>[]),
    ...(peopleActions as ActionDef<unknown>[]),
  ],
};
