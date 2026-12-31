/**
 * 确认登记（DOC-02 §4.2）：确认的结果，只增不改。登记错了新增一条更正，指向上一条，
 * 上一条即为已更正；一个登记对象同一时刻只有一条有效的登记（不变量 16）。
 * 现在登记两类：评审确认（登记对象是评审的一次）与研发中止（登记对象是项目）。
 */
import { DomainError } from '../common/errors.ts';
import type { ConclusionDetail } from '../common/extensions.ts';
import type { Material } from '../materials/materials.ts';

export type ConfirmationKind =
  | 'REVIEW_RESULT'
  | 'RESEARCH_TERMINATION'
  | 'INITIATION_CONFIRMATION'
  | 'INITIATION_TERMINATION'
  | 'MONTHLY_CHECK_CONFIRMATION'
  | 'INITIAL_TEST_CONFIRMATION'
  | 'OUTCOME_CHECK_CONFIRMATION'
  | 'INCOME_AUDIT_CONFIRMATION'
  | 'OUTCOME_COLLECTION_CONFIRMATION'
  | 'CAPABILITY_INTAKE_CONFIRMATION';
export type ConfirmationTargetType = 'REVIEW_ROUND' | 'PROJECT' | 'CHECK_ROUND' | 'TASK_ITEM';
/** 确认依据：签字材料、评分结果，或确认登记上线前已出分的迁移补登 */
export type ConfirmationBasis = 'SIGNED_MATERIAL' | 'SCORE_RESULT' | 'MIGRATED';

/** 登记时依据的资料，记下当时的标题与版本，资料清理后仍可查看 */
export interface ConfirmationMaterialRef {
  id: string;
  title: string;
  materialKindCode: string;
  versionNo: number;
}

export function materialRefsOf(materials: readonly Material[]): ConfirmationMaterialRef[] {
  return materials.map((m) => ({
    id: m.id,
    title: m.title,
    materialKindCode: m.materialKindCode,
    versionNo: m.versionNo,
  }));
}

/** 依据资料须属于本项目；选了不存在的资料（已清理）也拒绝 */
export function assertProjectMaterials(
  projectId: string,
  requestedIds: readonly string[],
  found: readonly Material[],
): void {
  const byId = new Map(found.map((m) => [m.id, m]));
  for (const id of requestedIds) {
    const m = byId.get(id);
    if (!m || m.projectId !== projectId) {
      throw new DomainError('VALIDATION_ERROR', '依据资料须是本项目的资料');
    }
  }
}

export interface Confirmation {
  id: string;
  kind: ConfirmationKind;
  targetType: ConfirmationTargetType;
  targetId: string;
  projectId: string | null;
  /** 任务项结论对应的任务编号（可空） */
  taskId?: string | null;
  /** 评审确认：PASSED / FAILED；研发中止：TERMINATED */
  result: string;
  basis: ConfirmationBasis | null;
  materials: ConfirmationMaterialRef[];
  note: string | null;
  detail?: ConclusionDetail;
  supersedesId: string | null;
  registeredBy: string;
  registeredAt: string;
}

export const CONFIRMATION_BASIS_LABELS: Record<ConfirmationBasis, string> = {
  SIGNED_MATERIAL: '签字材料',
  SCORE_RESULT: '评分结果',
  MIGRATED: '迁移补登',
};

const NOTE_MAX = 500;

/** 说明：去掉首尾空白，空的为 null，不超过 500 字 */
export function normalizeConfirmationNote(value: unknown, label = '说明'): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > NOTE_MAX) {
    throw new DomainError('VALIDATION_ERROR', `${label}不能超过 ${NOTE_MAX} 字`);
  }
  return text || null;
}

/** 一个登记对象的有效登记：没有被后一条更正的那一条；没有登记为 undefined */
export function validConfirmation(rows: readonly Confirmation[]): Confirmation | undefined {
  const superseded = new Set(rows.map((r) => r.supersedesId).filter(Boolean));
  const valid = rows.filter((r) => !superseded.has(r.id));
  if (valid.length > 1) {
    // 登记都在锁内进行，不应出现；按登记时间取最后一条，免得读取时出错
    return [...valid].sort((a, b) => a.registeredAt.localeCompare(b.registeredAt)).at(-1);
  }
  return valid[0];
}

/**
 * 新登记与对象上已有登记的关系：已有有效登记时必须指明更正的是它；没有时不能指明更正。
 * 返回新登记要写的 supersedesId。
 */
export function supersedesFor(
  rows: readonly Confirmation[],
  supersedesId: string | null | undefined,
  what: string,
): string | null {
  const current = validConfirmation(rows);
  if (!current) {
    if (supersedesId) {
      throw new DomainError('INVALID_STATE_TRANSITION', `${what}还没有登记，没有可以更正的登记`);
    }
    return null;
  }
  if (!supersedesId) {
    throw new DomainError('INVALID_STATE_TRANSITION', `${what}已经登记，要改请更正原来的登记`);
  }
  if (supersedesId !== current.id) {
    throw new DomainError('VERSION_CONFLICT', `${what}的登记已被更正，请刷新后再改`);
  }
  return current.id;
}
