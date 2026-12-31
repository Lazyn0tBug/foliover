/**
 * 能力与成果领域规则与不变量（DOC-02 §7.2 第 15 条、§8.5）。
 */
import { DomainError } from '../common/errors.ts';
import type {
  AchievementType,
  CapabilityAvailability,
  CapabilityAvailabilityBasis,
  CapabilityAvailabilityOverride,
  CapabilityEntryKind,
  CapabilityListEntry,
  CapabilityRelationType,
  CapabilityType,
  EntryResolution,
} from './types.ts';

const CAP_TYPES = new Set<CapabilityType>(['MODULE', 'AGENT', 'BUSINESS_MODEL', 'OTHER']);
const ACH_TYPES = new Set<AchievementType>(['PATENT', 'SOFTWARE_COPYRIGHT', 'OTHER']);

/** 校验拟入库条目字段 */
export function normalizeListEntry(input: {
  name: string;
  entryKind: CapabilityEntryKind;
  typeCode: string;
  description?: string | null;
  version?: string | null;
  registrationNo?: string | null;
  registeredAt?: string | null;
}): {
  name: string;
  entryKind: CapabilityEntryKind;
  typeCode: string;
  description: string | null;
  version: string | null;
  registrationNo: string | null;
  registeredAt: string | null;
} {
  const name = input.name.trim();
  if (!name || name.length > 200) {
    throw new DomainError('VALIDATION_ERROR', '条目名称不能为空且不超过 200 字');
  }
  const typeCode = input.typeCode.trim().toUpperCase();
  if (input.entryKind === 'CAPABILITY') {
    if (!CAP_TYPES.has(typeCode as CapabilityType)) {
      throw new DomainError('VALIDATION_ERROR', `不支持的能力类型「${input.typeCode}」`);
    }
  } else if (input.entryKind === 'ACHIEVEMENT') {
    if (!ACH_TYPES.has(typeCode as AchievementType)) {
      throw new DomainError('VALIDATION_ERROR', `不支持的成果类型「${input.typeCode}」`);
    }
  } else {
    throw new DomainError('VALIDATION_ERROR', '条目种类须为能力或成果');
  }
  return {
    name,
    entryKind: input.entryKind,
    typeCode,
    description: input.description?.trim() ? input.description.trim() : null,
    version: input.version?.trim() ? input.version.trim() : null,
    registrationNo: input.registrationNo?.trim() ? input.registrationNo.trim() : null,
    registeredAt: input.registeredAt?.trim() ? input.registeredAt.trim() : null,
  };
}

/** 校验条目处理方式 */
export function assertEntryResolution(
  entry: Pick<CapabilityListEntry, 'entryKind' | 'status'>,
  resolution: EntryResolution,
  targetCapabilityId: string | null | undefined,
): void {
  if (entry.status === 'REGISTERED') {
    throw new DomainError('INVALID_STATE_TRANSITION', '该条目已登记入库，不能修改处理方式');
  }
  if (entry.entryKind === 'ACHIEVEMENT') {
    if (resolution !== 'NEW') {
      throw new DomainError('VALIDATION_ERROR', '成果条目仅支持新增登记');
    }
    return;
  }
  if ((resolution === 'NEW_VERSION' || resolution === 'LINK') && !targetCapabilityId) {
    throw new DomainError('VALIDATION_ERROR', '作为新版本或关联已有能力时，须选择指向的已有能力');
  }
}

/**
 * 派生关系成环检测（不变量 15）：沿 DERIVED_FROM 边走，成环时返回环上节点序列，否则返回空数组。
 */
export function findDerivationCycle(
  relations: readonly { fromCapabilityId: string; toCapabilityId: string; relationType: string }[],
): string[] {
  const next = new Map<string, string[]>();
  for (const r of relations) {
    if (r.relationType !== 'DERIVED_FROM') continue;
    next.set(r.fromCapabilityId, [...(next.get(r.fromCapabilityId) ?? []), r.toCapabilityId]);
  }
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  const visit = (n: string): string[] => {
    if (state.get(n) === 'done') return [];
    if (state.get(n) === 'visiting') return [...stack.slice(stack.indexOf(n)), n];
    state.set(n, 'visiting');
    stack.push(n);
    for (const m of next.get(n) ?? []) {
      const cycle = visit(m);
      if (cycle.length) return cycle;
    }
    stack.pop();
    state.set(n, 'done');
    return [];
  };
  for (const n of next.keys()) {
    const cycle = visit(n);
    if (cycle.length) return cycle;
  }
  return [];
}

/** 校验能力关系合法且派生关系不成环 */
export function assertCapabilityRelationsValid(
  existing: readonly { fromCapabilityId: string; toCapabilityId: string; relationType: string }[],
  added: readonly {
    fromCapabilityId: string;
    toCapabilityId: string;
    relationType: CapabilityRelationType;
  }[],
): void {
  for (const r of added) {
    if (r.fromCapabilityId === r.toCapabilityId) {
      throw new DomainError('VALIDATION_ERROR', '能力不能与自身建立关系');
    }
  }
  const cycle = findDerivationCycle([...existing, ...added]);
  if (cycle.length > 0) {
    throw new DomainError('INVALID_STATE_TRANSITION', '能力的派生关系不能形成循环');
  }
}

/**
 * 能力可用性推出：
 * - 有手工覆盖（如已停用 DEPRECATED）时优先按覆盖；
 * - 否则默认感知来源项目状态，按配置依据（初验通过 INITIAL_ACCEPTANCE 或终验通过 FINAL_ACCEPTANCE）推出：
 *   - 项目未立项或研发中止 -> UNAVAILABLE；
 *   - 依据初验通过：项目处于终验、交付或已交付 -> AVAILABLE，否则 PLANNED；
 *   - 依据终验通过：项目处于交付或已交付 -> AVAILABLE，否则 PLANNED。
 */
export function deriveCapabilityAvailability(
  projectProgress: { outcome: string; stageCode: string | null },
  basis: CapabilityAvailabilityBasis,
  override: CapabilityAvailabilityOverride | null,
): CapabilityAvailability {
  if (override) return override;
  if (projectProgress.outcome === 'NOT_INITIATED' || projectProgress.outcome === 'TERMINATED') {
    return 'UNAVAILABLE';
  }
  if (projectProgress.outcome === 'DELIVERED') return 'AVAILABLE';
  if (basis === 'INITIAL_ACCEPTANCE') {
    return projectProgress.stageCode === 'FINAL_ACCEPTANCE' ||
      projectProgress.stageCode === 'DELIVERY'
      ? 'AVAILABLE'
      : 'PLANNED';
  }
  return projectProgress.stageCode === 'DELIVERY' ? 'AVAILABLE' : 'PLANNED';
}

/** 校验清单是否可以登记入库：须有至少 1 条条目且每条能力条目均已确定处理方式 */
export function assertListReadyForRegistration(entries: readonly CapabilityListEntry[]): void {
  if (entries.length === 0) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '拟入库清单为空；若本项目无可入库能力或成果，请直接标记「无须入库」',
    );
  }
  const unresolved = entries.filter(
    (e) => e.status !== 'REGISTERED' && e.entryKind === 'CAPABILITY' && !e.resolution,
  );
  if (unresolved.length > 0) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      `还有 ${unresolved.length} 条能力条目未确定处理方式（新增 / 新版本 / 关联）`,
    );
  }
}
