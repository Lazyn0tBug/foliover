/**
 * 本体受控差异清单（DOC-11-ONTOLOGY-AUTOMATION §1.2）：
 *
 * 所有处于 `PARTIAL`（演进中/部分实施）或 `PLANNED`（规划中）的本体条目必须在此显式登记，
 * 由 `scripts/consistency/ontology.ts`（pre-commit 与 CI）做双向强校验：
 * - 本体中任何未收口条目遗漏登记 → 阻断；
 * - 清单中条目已完成收口（翻为 `IMPLEMENTED`）但未移出清单 → 阻断；
 * - 状态不一致或重复登记 → 阻断。
 */
import type { ImplStatus, Ontology } from './kernel.ts';

export type DriftItemKind = 'OBJECT' | 'LOGIC' | 'ACTION';

export interface OntologyDriftEntry {
  kind: DriftItemKind;
  name: string;
  expectedStatus: Exclude<ImplStatus, 'IMPLEMENTED'>;
  reason: string;
}

export const ONTOLOGY_DRIFT_LEDGER: readonly OntologyDriftEntry[] = [
  // ---- 对象（OBJECT） ----
  {
    kind: 'OBJECT',
    name: 'ProjectSet',
    expectedStatus: 'PARTIAL',
    reason: '批复日期与状态（研发管理中、已结束）待实施',
  },
  {
    kind: 'OBJECT',
    name: 'Project',
    expectedStatus: 'PARTIAL',
    reason: '当前环节与结局暂由评审项推出，确认登记全量接入后统一收敛',
  },
  {
    kind: 'OBJECT',
    name: 'ProjectTermination',
    expectedStatus: 'PARTIAL',
    reason: '项目终止登记与后续任务范围联动待收口',
  },
  {
    kind: 'OBJECT',
    name: 'Task',
    expectedStatus: 'PARTIAL',
    reason: '任务状态统一由元任务与任务项推出仍待全量收口',
  },
  {
    kind: 'OBJECT',
    name: 'TaskItem',
    expectedStatus: 'PARTIAL',
    reason: '评审项/检查项等细化对象与通用任务项统一视图待收口',
  },
  {
    kind: 'OBJECT',
    name: 'AffairTask',
    expectedStatus: 'PARTIAL',
    reason: '线下事务任务专属登记项与通用确认机制待收口',
  },
  {
    kind: 'OBJECT',
    name: 'MetaTaskTemplate',
    expectedStatus: 'PARTIAL',
    reason: '部分适用条件与自动通知触发规则待完全收口',
  },
  {
    kind: 'OBJECT',
    name: 'MetaTask',
    expectedStatus: 'PARTIAL',
    reason: '专家/系统类元任务派生与资料联动待全量收口',
  },
  {
    kind: 'OBJECT',
    name: 'Arrangement',
    expectedStatus: 'PLANNED',
    reason: '通用组织安排抽象（当前仅细化落地 ReviewSession）',
  },
  {
    kind: 'OBJECT',
    name: 'TaskItemConclusion',
    expectedStatus: 'PARTIAL',
    reason: '任务项统一结论记录与多类任务收敛待完成',
  },
  {
    kind: 'OBJECT',
    name: 'ReviewItem',
    expectedStatus: 'PARTIAL',
    reason: '项目结局确定后自动关闭评审项待补齐',
  },
  {
    kind: 'OBJECT',
    name: 'ReviewRound',
    expectedStatus: 'PARTIAL',
    reason: '轮次序号与分数上限按轮次显式持久化待补齐',
  },
  {
    kind: 'OBJECT',
    name: 'Notification',
    expectedStatus: 'PARTIAL',
    reason: '站内通知种类覆盖待补齐',
  },

  // ---- 逻辑与不变量（LOGIC） ----
  {
    kind: 'LOGIC',
    name: 'projectCurrentStage',
    expectedStatus: 'PARTIAL',
    reason: '待确认登记全量落地后统一由任务项结论推出',
  },
  {
    kind: 'LOGIC',
    name: 'projectOutcome',
    expectedStatus: 'PARTIAL',
    reason: '已交付与终止结局的统一推导待完全收口',
  },
  {
    kind: 'LOGIC',
    name: 'projectSetEnded',
    expectedStatus: 'PLANNED',
    reason: '项目集结束状态推出逻辑尚未启用',
  },
  {
    kind: 'LOGIC',
    name: 'stageCompleted',
    expectedStatus: 'PARTIAL',
    reason: '环节完成判定与所有结束任务结论待完全对齐',
  },
  {
    kind: 'LOGIC',
    name: 'taskStatus',
    expectedStatus: 'PLANNED',
    reason: '任务状态统一推出函数待抽象落地',
  },
  {
    kind: 'LOGIC',
    name: 'projectInOneSet',
    expectedStatus: 'PARTIAL',
    reason: '业务层与数据库层禁止跨项目集迁移约束待最终收口',
  },
  {
    kind: 'LOGIC',
    name: 'taskItemUnique',
    expectedStatus: 'PARTIAL',
    reason: '通用任务项与细化评审项唯一性统一收口中',
  },
  {
    kind: 'LOGIC',
    name: 'endedProjectNotScoped',
    expectedStatus: 'PARTIAL',
    reason: '结局项目自动排除后续任务范围待全场景覆盖',
  },
  {
    kind: 'LOGIC',
    name: 'conventionCopied',
    expectedStatus: 'PARTIAL',
    reason: '模板复制不引用约束的自动化核验待补齐',
  },
  {
    kind: 'LOGIC',
    name: 'oneValidConfirmation',
    expectedStatus: 'PARTIAL',
    reason: '单任务项仅一条有效结论的跨任务类型收口中',
  },
  {
    kind: 'LOGIC',
    name: 'reviewItemStatus',
    expectedStatus: 'PARTIAL',
    reason: '项目结局联动关闭态待补齐',
  },
  {
    kind: 'LOGIC',
    name: 'nextRoundCap',
    expectedStatus: 'PARTIAL',
    reason: '轮次上限写入评审轮次记录待补齐',
  },
  {
    kind: 'LOGIC',
    name: 'roundsExhausted',
    expectedStatus: 'PARTIAL',
    reason: '与评审规则冻结及关闭态联动待收口',
  },
  {
    kind: 'LOGIC',
    name: 'roundsWithinRule',
    expectedStatus: 'PARTIAL',
    reason: '轮次上限不变量在全路径强制校验待收口',
  },
  {
    kind: 'LOGIC',
    name: 'taskLocked',
    expectedStatus: 'PARTIAL',
    reason: '已发生完成记录的元任务锁定规则待与模型完全对齐',
  },
  {
    kind: 'LOGIC',
    name: 'versionsAppendOnly',
    expectedStatus: 'PARTIAL',
    reason: '结论记录只增不改约束待全路径收口',
  },
  {
    kind: 'LOGIC',
    name: 'personHasOneAccount',
    expectedStatus: 'PARTIAL',
    reason: '人员与账号一对一约束待完全收口',
  },
  {
    kind: 'LOGIC',
    name: 'schedule',
    expectedStatus: 'PLANNED',
    reason: '个人聚合日程视图推出逻辑待实施',
  },

  // ---- 动作（ACTION） ----
  {
    kind: 'ACTION',
    name: 'editEvaluationItems',
    expectedStatus: 'PLANNED',
    reason: '评价项独立维护动作待纳入本体实现收口',
  },
  {
    kind: 'ACTION',
    name: 'editTask',
    expectedStatus: 'PARTIAL',
    reason: '任务修改与评审/检查同步边界待最终收口',
  },
  {
    kind: 'ACTION',
    name: 'setScope',
    expectedStatus: 'PARTIAL',
    reason: '范围变更与全类子任务联动待最终收口',
  },
  {
    kind: 'ACTION',
    name: 'arrange',
    expectedStatus: 'PARTIAL',
    reason: '通用组织安排动作目前仅覆盖评审会',
  },
  {
    kind: 'ACTION',
    name: 'sendNotice',
    expectedStatus: 'PARTIAL',
    reason: '通知重发标记与全场景通知动作待补齐',
  },
  {
    kind: 'ACTION',
    name: 'registerConfirmation',
    expectedStatus: 'PARTIAL',
    reason: '统一登记任务项结论动作待收敛各子域入口',
  },
  {
    kind: 'ACTION',
    name: 'startScoring',
    expectedStatus: 'PARTIAL',
    reason: '开评与日程/轮次分数上限写入待完全收口',
  },
  {
    kind: 'ACTION',
    name: 'startNextRound',
    expectedStatus: 'PARTIAL',
    reason: '再评轮次上限持久化与规则联动待完全收口',
  },
];

/** 双向校验本体模型与受控差异清单是否一致，返回所有违规说明 */
export function validateDriftLedger(
  model: Ontology,
  ledger: readonly OntologyDriftEntry[],
): string[] {
  const errors: string[] = [];
  const actual = new Map<string, { kind: DriftItemKind; name: string; status: ImplStatus }>();
  const keyOf = (kind: DriftItemKind, name: string) => `${kind}:${name}`;

  for (const o of model.objects) {
    actual.set(keyOf('OBJECT', o.name), { kind: 'OBJECT', name: o.name, status: o.implStatus });
  }
  for (const l of model.logic) {
    actual.set(keyOf('LOGIC', l.name), { kind: 'LOGIC', name: l.name, status: l.implStatus });
  }
  for (const a of model.actions) {
    actual.set(keyOf('ACTION', a.name), { kind: 'ACTION', name: a.name, status: a.implStatus });
  }

  const seen = new Set<string>();
  for (const entry of ledger) {
    const key = keyOf(entry.kind, entry.name);
    if (seen.has(key)) {
      errors.push(`Drift ledger has duplicate entry for ${key}`);
      continue;
    }
    seen.add(key);

    if (!entry.reason.trim()) {
      errors.push(`Drift ledger entry ${key} must provide a non-empty reason`);
    }

    const item = actual.get(key);
    if (!item) {
      errors.push(`Drift ledger lists unknown ontology item ${key}`);
      continue;
    }
    if (item.status === 'IMPLEMENTED') {
      errors.push(
        `Drift ledger entry ${key} is already IMPLEMENTED in ontology; remove it from ONTOLOGY_DRIFT_LEDGER`,
      );
    } else if (item.status !== entry.expectedStatus) {
      errors.push(
        `Drift ledger entry ${key} expects ${entry.expectedStatus}, but ontology has ${item.status}`,
      );
    }
  }

  for (const [key, item] of actual) {
    if (item.status !== 'IMPLEMENTED' && !seen.has(key)) {
      errors.push(
        `Ontology item ${key} is ${item.status} but not registered in ONTOLOGY_DRIFT_LEDGER`,
      );
    }
  }

  return errors;
}
