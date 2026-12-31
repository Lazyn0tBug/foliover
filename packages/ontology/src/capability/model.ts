/**
 * 能力与成果的不变量与动作（DOC-02 §7.2、§8.5）：能力入库的清单、处理与登记。
 */
import type { ActionDef, LogicDef } from '../kernel.ts';
import { at, block, listOf, oneOf, p, ref, shape, type Facts } from '../define.ts';

const DOMAIN = 'packages/domain/src/capability/rules.ts';
const APP = 'packages/application/src/delivery/delivery.ts';

/** 派生关系成环时，返回环上的能力（首尾相同）；没有环返回空 */
export function findDerivationCycle(
  relations: readonly { from: string; to: string; type: string }[],
): string[] {
  const next = new Map<string, string[]>();
  for (const r of relations) {
    if (r.type !== 'DERIVED_FROM') continue;
    next.set(r.from, [...(next.get(r.from) ?? []), r.to]);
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

export const capabilityLogic: LogicDef[] = [
  {
    name: 'capabilityAvailability',
    label: '能力的可用性',
    kind: 'DERIVED',
    on: ['Capability', 'Project'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'IMPLEMENTED',
    rule: '手工覆盖优先；否则按配置的验收依据（初验通过或终验通过）感知来源项目状态推出规划/研发中、可用或不可用。',
    implementedBy: at(DOMAIN, 'deriveCapabilityAvailability'),
  },
  {
    name: 'derivationAcyclic',
    label: '能力的派生关系与版本链不成环',
    kind: 'INVARIANT',
    on: ['Capability', 'CapabilityRelation'],
    docRef: 'DOC-02 §7.2 第 15 条',
    implStatus: 'IMPLEMENTED',
    rule: '沿派生关系（DERIVED_FROM）或上一版本（previousVersionId）走均不回到出发的能力。',
    implementedBy: at(DOMAIN, 'findDerivationCycle'),
  },
];

export const capabilityActions: ActionDef<Facts>[] = [
  {
    name: 'uploadCapabilityList',
    label: '上传能力清单',
    on: 'CapabilityList',
    actor: ['PROJECT_MEMBER', 'BIZ_ADMIN'],
    docRef: 'DOC-02 §8.5',
    implStatus: 'IMPLEMENTED',
    params: {
      listId: p('能力清单', ref('CapabilityList'), true, ['PROJECT_MEMBER', 'BIZ_ADMIN']),
      file: p('清单文件', shape('文件信息'), false, ['PROJECT_MEMBER', 'BIZ_ADMIN']),
      entries: p('拟入库条目', listOf(ref('CapabilityListEntry')), true, [
        'PROJECT_MEMBER',
        'BIZ_ADMIN',
      ]),
    },
    preconditions: [block('ownProject', '项目人员只能为本项目上传', 'IMPLEMENTED')],
    effects: ['能力清单已上传'],
    audit: '记录上传人、时间与条目',
    implementedBy: [at(APP, 'uploadCapabilityList')],
  },
  {
    name: 'resolveEntry',
    label: '处理拟入库条目',
    on: 'CapabilityListEntry',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.5',
    implStatus: 'IMPLEMENTED',
    params: {
      entryId: p('拟入库条目', ref('CapabilityListEntry'), true, 'BIZ_ADMIN'),
      resolution: p('处理方式', oneOf('NEW', 'NEW_VERSION', 'LINK'), true, 'BIZ_ADMIN'),
      targetCapabilityId: p('处理指向', ref('Capability'), false, 'BIZ_ADMIN'),
    },
    preconditions: [block('targetExists', '新版本与关联时指向已有能力', 'IMPLEMENTED')],
    effects: ['条目有了处理方式'],
    audit: '记录处理人、时间与处理方式',
    implementedBy: [at(APP, 'resolveEntry')],
  },
  {
    name: 'registerCapabilities',
    label: '登记入库',
    on: 'Capability',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.5',
    implStatus: 'IMPLEMENTED',
    params: {
      listId: p('能力清单', ref('CapabilityList'), true, 'BIZ_ADMIN'),
      relations: p('能力关系', listOf(ref('CapabilityRelation')), false, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('allResolved', '每项都有处理方式', 'IMPLEMENTED'),
      block('noCycle', '派生关系不成环', 'IMPLEMENTED'),
    ],
    effects: ['能力、成果与能力关系，记下来源项目与来源条目'],
    audit: '记录登记人、时间与条目',
    implementedBy: [at(APP, 'registerCapabilities')],
  },
];
