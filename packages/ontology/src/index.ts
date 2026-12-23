/**
 * foliover 本体模型（DOC-00 第 9 节）：按领域汇总对象、关系、逻辑与动作。
 * 尚未补齐的对象只写名称与文档位置，列在 pendingObjects。
 */
import { outside } from './define.ts';
import type { ActionDef, ObjectDef, Ontology } from './kernel.ts';
import { researchActions } from './research/actions.ts';
import { researchLogic } from './research/logic.ts';
import { researchObjects, researchRelations } from './research/objects.ts';
import { reviewActions } from './review/actions.ts';
import { reviewLogic } from './review/logic.ts';
import { reviewObjects, reviewRelations } from './review/objects.ts';
import { startScoring } from './review/start-scoring.ts';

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

/** 尚未补齐、但已被引用的对象 */
export const pendingObjects: ObjectDef[] = [
  outside('Person', '人员', 'DOC-00 §3.12', 'PARTIAL'),
  outside('Task', '任务', 'DOC-00 §3.13', 'IMPLEMENTED'),
  outside('ManagementMaterial', '研发管理材料', 'DOC-00 §3.9', 'PLANNED'),
  outside('RubricBaseline', '评分模型基线', 'DOC-00 §6.2', 'IMPLEMENTED'),
];

export const ontology: Ontology = {
  objects: [...researchObjects, ...reviewObjects, ...pendingObjects],
  relations: [...researchRelations, ...reviewRelations],
  logic: [...researchLogic, ...reviewLogic],
  actions: [...researchActions, startScoring as ActionDef<unknown>, ...reviewActions],
};
