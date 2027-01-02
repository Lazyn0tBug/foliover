import { describe, expect, test } from 'bun:test';
import {
  isIncomeAuditTask,
  isOutcomeCollectionTask,
  requiresStageParent,
  TASK_KIND_SPEC,
  taskKindSpec,
} from '../src/tasks/task-kind-spec.ts';
import { TASK_KINDS } from '../src/tasks/task-templates.ts';

describe('TASK_KIND_SPEC 任务种类能力规格', () => {
  test('覆盖全部任务种类，且容器与执行器能力互斥', () => {
    for (const kind of TASK_KINDS) {
      const spec = taskKindSpec(kind);
      expect(spec).toBe(TASK_KIND_SPEC[kind]);
      if (spec.isContainer) {
        expect(spec.phasedMetaTasks).toBe(false);
        expect(spec.supportsRubric).toBe(false);
        expect(spec.supportsCheckKind).toBe(false);
        expect(spec.supportsConfirmOptions).toBe(false);
      }
    }
    expect(taskKindSpec('MANAGEMENT').isContainer).toBe(true);
    expect(taskKindSpec('STAGE').isContainer).toBe(true);
    expect(taskKindSpec('STAGE').supportsExitTasks).toBe(true);
    expect(taskKindSpec('REVIEW').supportsRubric).toBe(true);
    expect(taskKindSpec('REVIEW').phasedMetaTasks).toBe(true);
    expect(taskKindSpec('CHECK').supportsCheckKind).toBe(true);
    expect(taskKindSpec('CHECK').phasedMetaTasks).toBe(true);
    expect(taskKindSpec('AFFAIR').supportsConfirmOptions).toBe(true);
  });

  test('requiresStageParent：评审与非月报检查必须挂在环节下', () => {
    expect(requiresStageParent('REVIEW', null)).toBe(true);
    expect(requiresStageParent('CHECK', 'ACCEPTANCE_TEST')).toBe(true);
    expect(requiresStageParent('CHECK', 'OUTCOME')).toBe(true);
    expect(requiresStageParent('CHECK', 'MONTHLY')).toBe(false);
    expect(requiresStageParent('AFFAIR', null)).toBe(false);
    expect(requiresStageParent('STAGE', null)).toBe(false);
  });

  test('具名特殊线下事务判定', () => {
    expect(isIncomeAuditTask({ taskKind: 'AFFAIR', templateCode: 'INCOME_AUDIT' })).toBe(true);
    expect(isIncomeAuditTask({ taskKind: 'CHECK', templateCode: 'INCOME_AUDIT' })).toBe(false);
    expect(
      isOutcomeCollectionTask({ taskKind: 'AFFAIR', templateCode: 'OUTCOME_COLLECTION' }),
    ).toBe(true);
    expect(isOutcomeCollectionTask({ taskKind: 'AFFAIR', templateCode: 'OTHER' })).toBe(false);
  });
});
