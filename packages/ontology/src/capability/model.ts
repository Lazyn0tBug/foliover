/**
 * 能力与成果（DOC-00 §3.16、§2.6）：独立于项目管理，只通过「来源项目」、交付登记与立项能力查重相连。
 */
import type { ActionDef, LogicDef, ObjectDef, RelationDef } from '../kernel.ts';
import { oneOf, p, ref, str, time } from '../define.ts';

export const Achievement: ObjectDef = {
  name: 'Achievement',
  label: '成果',
  description: '可登记的成果，如专利、软著。',
  docRef: 'DOC-00 §3.16',
  implStatus: 'PLANNED',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    achievementType: p(
      '类型',
      oneOf('PATENT', 'SOFTWARE_COPYRIGHT', 'OTHER'),
      true,
      'BIZ_ADMIN',
      '专利、软著等',
    ),
    title: p('名称', str, true, 'BIZ_ADMIN'),
    registrationNo: p('登记号', str, false, 'BIZ_ADMIN'),
    registeredOn: p('登记日期', time, false, 'BIZ_ADMIN'),
    sourceProjectId: p('来源项目', ref('Project'), false, 'BIZ_ADMIN'),
  },
};

export const Capability: ObjectDef = {
  name: 'Capability',
  label: '能力',
  description: '可复用的东西：模块、agent，以及业务模型。',
  docRef: 'DOC-00 §3.16',
  implStatus: 'PLANNED',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    capabilityType: p(
      '类型',
      oneOf('MODULE', 'AGENT', 'BUSINESS_MODEL', 'OTHER'),
      true,
      'BIZ_ADMIN',
    ),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    description: p('说明', str, true, 'BIZ_ADMIN'),
    version: p('版本', str, false, 'BIZ_ADMIN'),
    sourceProjectId: p('来源项目', ref('Project'), false, 'BIZ_ADMIN'),
    origin: p(
      '来源方式',
      oneOf('IMPORTED', 'BACKFILLED', 'MANUAL', 'DELIVERY'),
      true,
      'SYSTEM',
      '批量导入、从已交付项目回填、手工补录、交付登记',
    ),
  },
};

export const CapabilityRelation: ObjectDef = {
  name: 'CapabilityRelation',
  label: '能力关系',
  description: '能力 × 能力，类型为依赖、派生或复用，构成能力的血缘。',
  docRef: 'DOC-00 §3.16',
  implStatus: 'PLANNED',
  properties: {
    fromCapabilityId: p('能力', ref('Capability'), true, 'BIZ_ADMIN'),
    toCapabilityId: p('关联能力', ref('Capability'), true, 'BIZ_ADMIN'),
    relationType: p('关系类型', oneOf('DEPENDS_ON', 'DERIVED_FROM', 'REUSES'), true, 'BIZ_ADMIN'),
  },
};

export const capabilityObjects: ObjectDef[] = [Achievement, Capability, CapabilityRelation];

export const capabilityRelations: RelationDef[] = [
  {
    name: 'achievementSource',
    label: '成果的来源项目',
    from: 'Achievement',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'sourceProjectId',
  },
  {
    name: 'capabilitySource',
    label: '能力的来源项目',
    from: 'Capability',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'sourceProjectId',
  },
  {
    name: 'capabilityRelationFrom',
    label: '能力关系的起点',
    from: 'CapabilityRelation',
    to: 'Capability',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'fromCapabilityId',
  },
  {
    name: 'capabilityRelationTo',
    label: '能力关系的终点',
    from: 'CapabilityRelation',
    to: 'Capability',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'toCapabilityId',
  },
];

/** 能力的派生关系不成环：沿「派生自」走不回自己 */
export function findDerivationCycle(
  relations: readonly { fromCapabilityId: string; toCapabilityId: string; relationType: string }[],
): string[] | null {
  const next = new Map<string, string[]>();
  for (const r of relations) {
    if (r.relationType !== 'DERIVED_FROM') continue;
    next.set(r.fromCapabilityId, [...(next.get(r.fromCapabilityId) ?? []), r.toCapabilityId]);
  }
  const state = new Map<string, 'visiting' | 'done'>();
  const path: string[] = [];
  const visit = (id: string): string[] | null => {
    if (state.get(id) === 'done') return null;
    if (state.get(id) === 'visiting') return [...path.slice(path.indexOf(id)), id];
    state.set(id, 'visiting');
    path.push(id);
    for (const n of next.get(id) ?? []) {
      const cycle = visit(n);
      if (cycle) return cycle;
    }
    path.pop();
    state.set(id, 'done');
    return null;
  };
  for (const id of next.keys()) {
    const cycle = visit(id);
    if (cycle) return cycle;
  }
  return null;
}

export const capabilityLogic: LogicDef[] = [
  {
    name: 'derivationAcyclic',
    label: '能力的派生关系不成环',
    kind: 'INVARIANT',
    on: ['CapabilityRelation'],
    docRef: 'DOC-00 §3.16',
    implStatus: 'PLANNED',
    rule: '血缘沿「派生自」只能往前追，不能绕回自己。',
    implementedBy: {
      file: 'packages/ontology/src/capability/model.ts',
      exportName: 'findDerivationCycle',
    },
  },
];

export interface RegisterDeliveryContext {
  projectInDelivery: boolean;
}

export const registerDelivery: ActionDef<RegisterDeliveryContext> = {
  name: 'registerDelivery',
  label: '交付登记（能力与成果）',
  on: 'Capability',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §2.6',
  implStatus: 'PLANNED',
  params: { projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN') },
  preconditions: [
    {
      id: 'inDelivery',
      level: 'WARN',
      label: '项目处在交付环节',
      implStatus: 'PLANNED',
      holds: (c) => c.projectInDelivery,
    },
  ],
  effects: ['登记项目交付的能力与成果，记下来源项目', '确认后进入能力与成果目录（确认方式待定）'],
  audit: '记录登记人、时间、项目与登记的条目',
};

export interface CheckDuplicatesContext {
  initiationDocumentsPresent: boolean;
}

export const checkCapabilityDuplicates: ActionDef<CheckDuplicatesContext> = {
  name: 'checkCapabilityDuplicates',
  label: '立项能力查重',
  on: 'Capability',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §2.6',
  implStatus: 'PLANNED',
  params: { projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN') },
  preconditions: [
    {
      id: 'docsPresent',
      level: 'WARN',
      label: '立项文档已在系统中',
      implStatus: 'PLANNED',
      holds: (c) => c.initiationDocumentsPresent,
    },
  ],
  effects: [
    '把项目拟建的能力与能力目录对照，列出可能可复用的能力',
    '查重结果作为立项评审的参考，不拦截',
  ],
  audit: '记录查重人、时间与对照结果',
};

export const capabilityActions = [
  registerDelivery,
  checkCapabilityDuplicates,
] as ActionDef<unknown>[];
