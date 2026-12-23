/**
 * foliover 本体模型（DOC-00 第 9 节）：按领域汇总对象、关系、逻辑与动作。
 */
import {
  capabilityActions,
  capabilityLogic,
  capabilityObjects,
  capabilityRelations,
} from './capability/model.ts';
import {
  consensusActions,
  consensusLogic,
  consensusObjects,
  consensusRelations,
} from './consensus/model.ts';
import type { ActionDef, Ontology } from './kernel.ts';
import {
  materialActions,
  materialLogic,
  materialObjects,
  materialRelations,
} from './materials/model.ts';
import { peopleActions, peopleLogic, peopleObjects, peopleRelations } from './people/model.ts';
import { researchActions } from './research/actions.ts';
import { researchLogic } from './research/logic.ts';
import { researchObjects, researchRelations } from './research/objects.ts';
import { reviewActions } from './review/actions.ts';
import { reviewLogic } from './review/logic.ts';
import { reviewObjects, reviewRelations } from './review/objects.ts';
import { startScoring } from './review/start-scoring.ts';
import { taskActions, taskLogic, taskObjects, taskRelations } from './tasks/model.ts';

export * from './kernel.ts';
export * from './research/actions.ts';
export {
  checkResearchInvariants,
  currentGateStage,
  isInDailyManagement,
  isStagePassed,
} from './research/logic.ts';
export type { ResearchSnapshot, ResearchViolation, StageRef } from './research/logic.ts';
export * from './review/actions.ts';
export { checkReviewSliceInvariants, isReviewItemEnded } from './review/logic.ts';
export type { InvariantViolation, ReviewItemResult, ReviewSliceSnapshot } from './review/logic.ts';
export { startScoring } from './review/start-scoring.ts';
export type { StartScoringContext } from './review/start-scoring.ts';
export {
  checkVersionsAppendOnly,
  documentBaselineAt,
  missingDueDocuments,
  uploadDocumentVersion,
  uploadManagementMaterial,
} from './materials/model.ts';
export type { VersionRef } from './materials/model.ts';
export { confirmBaseline, saveBaseline } from './consensus/model.ts';
export {
  addPerson,
  checkPeopleInvariants,
  grantPermission,
  resetPassword,
} from './people/model.ts';
export { confirmDispatch, sendSessionNotice } from './tasks/model.ts';
export {
  checkCapabilityDuplicates,
  findDerivationCycle,
  registerDelivery,
} from './capability/model.ts';

/** 领域的划分，供可读页面分组 */
export const domains: readonly { label: string; objects: readonly string[] }[] = [
  { label: '研发管理', objects: researchObjects.map((o) => o.name) },
  { label: '评审', objects: reviewObjects.map((o) => o.name) },
  { label: '文档与研发管理材料', objects: materialObjects.map((o) => o.name) },
  { label: '评分模型（基础业务共识）', objects: consensusObjects.map((o) => o.name) },
  { label: '人员与账号', objects: peopleObjects.map((o) => o.name) },
  { label: '任务、分派与通知', objects: taskObjects.map((o) => o.name) },
  { label: '能力与成果', objects: capabilityObjects.map((o) => o.name) },
];

export const ontology: Ontology = {
  objects: [
    ...researchObjects,
    ...reviewObjects,
    ...materialObjects,
    ...consensusObjects,
    ...peopleObjects,
    ...taskObjects,
    ...capabilityObjects,
  ],
  relations: [
    ...researchRelations,
    ...reviewRelations,
    ...materialRelations,
    ...consensusRelations,
    ...peopleRelations,
    ...taskRelations,
    ...capabilityRelations,
  ],
  logic: [
    ...researchLogic,
    ...reviewLogic,
    ...materialLogic,
    ...consensusLogic,
    ...peopleLogic,
    ...taskLogic,
    ...capabilityLogic,
  ],
  actions: [
    ...researchActions,
    startScoring as ActionDef<unknown>,
    ...reviewActions,
    ...materialActions,
    ...consensusActions,
    ...peopleActions,
    ...taskActions,
    ...capabilityActions,
  ],
};
