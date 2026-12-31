/**
 * 检查的对象与关系（DOC-02 §4.4）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, listOf, oneOf, p, ref, shape, str, time } from '../define.ts';

export const Check: ObjectDef = {
  name: 'Check',
  label: '检查',
  description: '细化任务：月报检查、初验测试、成果检查',
  docRef: 'DOC-02 §4.4',
  implStatus: 'IMPLEMENTED',
  specializes: 'Task',
  properties: {
    checkKind: p(
      '检查种类',
      oneOf('MONTHLY', 'ACCEPTANCE_TEST', 'OUTCOME'),
      true,
      'SYSTEM',
      '复制自模板',
    ),
  },
};

export const EvaluationItem: ObjectDef = {
  name: 'EvaluationItem',
  label: '评价项',
  description: '检查逐项给出结果的项目及取值',
  docRef: 'DOC-02 §4.4',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    taskTemplateId: p('任务模板', ref('TaskTemplate'), false, 'BIZ_ADMIN', '与任务二者填一'),
    taskId: p('任务', ref('Task'), false, 'SYSTEM', '复制给项目集时写入'),
    code: p('编码', str, true, 'BIZ_ADMIN'),
    name: p('名称', str, true, 'BIZ_ADMIN', '如文档、代码、工时、工作量指标'),
    options: p('取值', listOf(str), true, 'BIZ_ADMIN', '如合格、存在问题、未提交'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
    isActive: p('启用', bool, true, 'BIZ_ADMIN'),
  },
};

export const CheckRound: ObjectDef = {
  name: 'CheckRound',
  label: '检查轮次',
  description: '检查的一次进行：月报检查的一个月份；初验测试的首测与每一次复测；成果检查的一次核对',
  docRef: 'DOC-02 §4.4',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    checkId: p('检查', ref('Check'), true, 'SYSTEM'),
    seq: p('序号', int, true, 'SYSTEM', '首测为 1，复测依次递增'),
    month: p('月份', str, false, 'BIZ_ADMIN', '月报检查必填，如 2026-12'),
    openedAt: p('开始时间', time, true, 'SYSTEM'),
    bulletinNote: p('通报说明', str, false, 'BIZ_ADMIN', '月报通报说明'),
    bulletinFile: p('通报附件', shape('文件信息'), false, 'BIZ_ADMIN', '月报轮次级通报附件'),
    confirmedBy: p('确认人', ref('Person'), false, 'SYSTEM'),
    confirmedAt: p('确认时间', time, false, 'SYSTEM'),
    status: p('状态', oneOf('OPEN', 'CONFIRMED'), true, 'DERIVED', '有确认时间即为已确认'),
  },
  states: [
    {
      name: 'checkRoundStatus',
      label: '检查轮次状态',
      property: 'status',
      states: [
        { code: 'OPEN', label: '进行中' },
        { code: 'CONFIRMED', label: '已确认' },
      ],
      initial: 'OPEN',
      transitions: [{ from: 'OPEN', to: 'CONFIRMED', by: '确认检查' }],
    },
  ],
};

export const CheckItem: ObjectDef = {
  name: 'CheckItem',
  label: '检查项',
  description: '细化任务项：项目在一个检查中的那一份',
  docRef: 'DOC-02 §4.4',
  implStatus: 'IMPLEMENTED',
  specializes: 'TaskItem',
  properties: {
    result: p('结果', oneOf('FAILED', 'PASSED'), false, 'DERIVED', '初验测试才有'),
  },
  states: [
    {
      name: 'checkItemResult',
      label: '检查项结果',
      property: 'result',
      states: [
        { code: 'FAILED', label: '未通过' },
        { code: 'PASSED', label: '全部通过' },
      ],
      initial: 'FAILED',
      transitions: [{ from: 'FAILED', to: 'PASSED', by: '最近一轮静态、动态测试都通过' }],
    },
  ],
};

export const CheckRecord: ObjectDef = {
  name: 'CheckRecord',
  label: '检查记录',
  description: '检查项在一个检查轮次中的结果：每个评价项一个结果；月报检查中即这个项目当月的月报',
  docRef: 'DOC-02 §4.4',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    checkItemId: p('检查项', ref('CheckItem'), true, 'SYSTEM'),
    roundId: p('检查轮次', ref('CheckRound'), true, 'SYSTEM'),
    results: p('各评价项结果', shape('评价项编码与取值'), false, 'BIZ_ADMIN'),
    outcomeEntries: p(
      '约定成果',
      listOf(shape('成果类别、约定数、完成数')),
      false,
      'BIZ_ADMIN',
      '成果检查才有',
    ),
    note: p('说明', str, false, 'BIZ_ADMIN'),
    status: p('状态', oneOf('PENDING', 'EVALUATED'), true, 'SYSTEM'),
  },
  states: [
    {
      name: 'checkRecordStatus',
      label: '检查记录状态',
      property: 'status',
      states: [
        { code: 'PENDING', label: '未提交' },
        { code: 'EVALUATED', label: '已评价' },
      ],
      initial: 'PENDING',
      transitions: [{ from: 'PENDING', to: 'EVALUATED', by: '记录检查结果' }],
    },
  ],
};

export const checkObjects: ObjectDef[] = [
  Check,
  EvaluationItem,
  CheckRound,
  CheckItem,
  CheckRecord,
];

export const checkRelations: RelationDef[] = [
  {
    name: 'evaluationItemTaskTemplate',
    label: '评价项的任务模板',
    from: 'EvaluationItem',
    to: 'TaskTemplate',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'taskTemplateId',
  },
  {
    name: 'evaluationItemTask',
    label: '评价项的任务',
    from: 'EvaluationItem',
    to: 'Task',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'taskId',
  },
  {
    name: 'checkRoundCheck',
    label: '检查轮次的检查',
    from: 'CheckRound',
    to: 'Check',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'checkId',
  },
  {
    name: 'checkRecordCheckItem',
    label: '检查记录的检查项',
    from: 'CheckRecord',
    to: 'CheckItem',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'checkItemId',
  },
  {
    name: 'checkRecordRound',
    label: '检查记录的检查轮次',
    from: 'CheckRecord',
    to: 'CheckRound',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'roundId',
  },
];
