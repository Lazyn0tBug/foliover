/**
 * 基础业务共识里的评分模型与基线（DOC-00 §3.11、§6.2）。
 * 环节、评审种类、文档类别与研发管理材料类别分别写在研发管理域与材料域。
 */
import type { ActionDef, LogicDef, ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, oneOf, p, ref, str, time } from '../define.ts';

export const RubricModel: ObjectDef = {
  name: 'RubricModel',
  label: '评分模型',
  description: '长期存在的评分模型（编码、名称）；内容存在它的基线里。绑定期间初始基线只读。',
  docRef: 'DOC-00 §6.2',
  implStatus: 'IMPLEMENTED',
  implNote: '现行绑定在评审（即评审会）上；改为绑定在评审活动上待实施。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    code: p('编码', str, true, 'SYSTEM'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    boundActivityId: p(
      '绑定的评审活动',
      ref('ReviewActivity'),
      false,
      'SYSTEM',
      '在评审活动里导入时绑定，开评时解除',
    ),
  },
};

export const RubricBaseline: ObjectDef = {
  name: 'RubricBaseline',
  label: '评分模型基线',
  description:
    '评分模型的一份内容。初始基线每个评分模型一份；评审基线每个评审活动至多一份，首次开评时冻结。',
  docRef: 'DOC-00 §6.2',
  implStatus: 'IMPLEMENTED',
  implNote: '评审基线现行按评审（即评审会）区分；改按评审活动待实施。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    rubricId: p('评分模型', ref('RubricModel'), true, 'SYSTEM'),
    kind: p('种类', oneOf('INITIAL', 'REVIEW'), true, 'SYSTEM', '初始基线或评审基线'),
    reviewActivityId: p('评审活动', ref('ReviewActivity'), false, 'SYSTEM', '评审基线才有'),
    content: p(
      '内容',
      { kind: 'json', shape: '评分模型 3.0（HybridRubricSchema）' },
      true,
      'BIZ_ADMIN',
      '维度、评估项、计分方式、公式、及格线、再评规则、评分细则',
    ),
    revision: p('修订号', int, true, 'SYSTEM', '保存时须带打开时的修订号'),
    confirmedBy: p('确认人', ref('Person'), false, 'BIZ_ADMIN'),
    confirmedAt: p('确认时间', time, false, 'SYSTEM'),
    confirmedRevision: p('所确认的修订号', int, false, 'SYSTEM', '等于修订号即确认有效'),
    frozenAt: p('冻结时间', time, false, 'SYSTEM', '评审基线在评审活动首次开评时冻结'),
    temporary: p('临时', bool, true, 'DERIVED', '评审基线开评前为临时基线'),
  },
};

export const consensusObjects: ObjectDef[] = [RubricModel, RubricBaseline];

export const consensusRelations: RelationDef[] = [
  {
    name: 'baselineOfRubric',
    label: '基线属于评分模型',
    from: 'RubricBaseline',
    to: 'RubricModel',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'rubricId',
    note: '每个评分模型恰有一个初始基线',
  },
  {
    name: 'rubricBoundActivity',
    label: '评分模型绑定在评审活动上',
    from: 'RubricModel',
    to: 'ReviewActivity',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'boundActivityId',
  },
];

export const consensusLogic: LogicDef[] = [
  {
    name: 'baselineConfirmed',
    label: '基线的确认是否有效',
    kind: 'DERIVED',
    on: ['RubricBaseline'],
    docRef: 'DOC-00 §6.2',
    implStatus: 'IMPLEMENTED',
    rule: '所确认的修订号等于当前修订号即有效；确认后又保存，确认自然失效。',
    implementedBy: {
      file: 'packages/domain/src/activities/review/rubric-model.ts',
      exportName: 'isBaselineConfirmed',
    },
  },
  {
    name: 'baselineFrozenUnchanged',
    label: '冻结的评审基线不再改变',
    kind: 'INVARIANT',
    on: ['RubricBaseline'],
    docRef: 'DOC-00 §5.5 第 16 条',
    implStatus: 'IMPLEMENTED',
    rule: '每个评分模型恰有一个初始基线；每个评审活动至多一个评审基线，冻结后内容不再改变；临时基线只属于它的评审活动，其他评审活动不能选用。',
  },
  {
    name: 'consensusCopiedOnCreate',
    label: '共识复制，不引用',
    kind: 'INVARIANT',
    on: ['ReviewActivity', 'ReviewKind', 'RubricBaseline'],
    docRef: 'DOC-00 §5.5 第 17 条',
    implStatus: 'PLANNED',
    rule: '评审活动建立时复制「是否必需」「是否允许撤回」、所需的研发管理材料类别与评分模型基线；此后共识的修改不影响它。',
  },
];

export interface SaveBaselineContext {
  frozen: boolean;
  revisionMatches: boolean;
  boundToActivityElsewhere: boolean;
}

export const saveBaseline: ActionDef<SaveBaselineContext> = {
  name: 'saveBaseline',
  label: '保存基线（初始基线或临时基线）',
  on: 'RubricBaseline',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §6.2',
  implStatus: 'IMPLEMENTED',
  params: {
    baselineId: p('基线', ref('RubricBaseline'), true, 'BIZ_ADMIN'),
    revision: p('打开时的修订号', int, true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'notFrozen',
      level: 'BLOCK',
      label: '基线未冻结',
      implStatus: 'IMPLEMENTED',
      holds: (c) => !c.frozen,
    },
    {
      id: 'revisionMatches',
      level: 'BLOCK',
      label: '打开后没有别人保存过（修订号一致）',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.revisionMatches,
    },
    {
      id: 'notBound',
      level: 'BLOCK',
      label: '初始基线没有绑定在评审活动上（绑定期间只读）',
      implStatus: 'IMPLEMENTED',
      holds: (c) => !c.boundToActivityElsewhere,
    },
  ],
  effects: [
    '保存内容，修订号加一',
    '已有的确认随之失效',
    '临时基线修改时，尚未开评的执行节点同步快照，客观录入按新公式重算',
  ],
  audit: '记录保存人、时间与新修订号',
  implementedBy: [
    { file: 'packages/application/src/rubrics.ts', exportName: 'updateInitialBaseline' },
  ],
};

export interface ConfirmBaselineContext {
  formulaErrorCount: number;
  sampleEvaluationFailed: boolean;
}

export const confirmBaseline: ActionDef<ConfirmBaselineContext> = {
  name: 'confirmBaseline',
  label: '确认基线',
  on: 'RubricBaseline',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §6.2',
  implStatus: 'IMPLEMENTED',
  params: { baselineId: p('基线', ref('RubricBaseline'), true, 'BIZ_ADMIN') },
  preconditions: [
    {
      id: 'noFormulaErrors',
      level: 'BLOCK',
      label: '公式没有错误',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.formulaErrorCount === 0,
    },
    {
      id: 'samplesPass',
      level: 'BLOCK',
      label: '自动样例逐项求值没有出错',
      implStatus: 'IMPLEMENTED',
      holds: (c) => !c.sampleEvaluationFailed,
    },
  ],
  effects: ['记下确认人、时间与所确认的修订号', '绑定时同步到初始基线'],
  audit: '记录确认人、时间与修订号',
  implementedBy: [
    {
      file: 'packages/domain/src/activities/review/rubric-model.ts',
      exportName: 'assertRubricConfirmable',
    },
    { file: 'packages/application/src/rubrics.ts', exportName: 'confirmInitialBaseline' },
  ],
};

export const consensusActions = [saveBaseline, confirmBaseline] as ActionDef<unknown>[];
