/**
 * foliover 本体模型（DOC-00 第 9 节）。目前是切片样例：评审活动、评审会、评审项、执行节点与开评动作；
 * 其余对象只写名称与文档位置，补齐时在这里汇总。
 */
import type { ActionDef, Ontology } from './kernel.ts';
import { sliceLogic } from './review/logic.ts';
import { sliceExternalObjects, sliceObjects, sliceRelations } from './review/objects.ts';
import { startScoring } from './review/start-scoring.ts';

export * from './kernel.ts';
export { checkReviewSliceInvariants, isReviewItemEnded } from './review/logic.ts';
export type { InvariantViolation, ReviewItemResult, ReviewSliceSnapshot } from './review/logic.ts';
export { startScoring } from './review/start-scoring.ts';
export type { StartScoringContext } from './review/start-scoring.ts';

export const ontology: Ontology = {
  objects: [...sliceObjects, ...sliceExternalObjects],
  relations: sliceRelations,
  logic: sliceLogic,
  actions: [startScoring as ActionDef<unknown>],
};
