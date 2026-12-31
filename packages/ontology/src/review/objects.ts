/**
 * 评审、评审模型与评分模型的对象与关系（DOC-02 §4.3）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, listOf, num, oneOf, p, ref, shape, str, time } from '../define.ts';
import { ReviewScheduleItem, ReviewSession, sessionRelations } from './session-objects.ts';

export const Review: ObjectDef = {
  name: 'Review',
  label: '评审',
  description: '细化任务：一次评审，例如「25 年第一批 · 初验评审」',
  docRef: 'DOC-02 §4.3',
  implStatus: 'IMPLEMENTED',
  implNote:
    '一个评审任务对应一个评审：评审任务建立时评审同时建立，评审记下所属的评审任务，范围随任务项；评审选用评审模型，第一次开评时记下评审规则；专家组评审可选用专家组。',
  specializes: 'Task',
  properties: {
    reviewModelId: p(
      '评审模型',
      ref('ReviewModel'),
      true,
      'BIZ_ADMIN',
      '默认取任务模板的，与评审任务同步；开评后不能改选',
    ),
    reviewRules: p(
      '评审规则',
      shape('评审模型'),
      false,
      'SYSTEM',
      '第一次开评时记下所选评审模型的内容，之后不再改变；开评前按评审模型的当前内容',
    ),
    rubricBaselineId: p(
      '评分模型基线',
      ref('RubricBaseline'),
      false,
      'BIZ_ADMIN',
      '开评前须确认，开评时冻结',
    ),
    expertGroupId: p('专家组', ref('ExpertGroup'), false, 'BIZ_ADMIN', '专家组评审必填'),
    maxProjectsPerExpert: p('每位专家的项目上限', int, false, 'BIZ_ADMIN', '专家组评审用'),
  },
};

export const ReviewItem: ObjectDef = {
  name: 'ReviewItem',
  label: '评审项',
  description: '细化任务项：项目在一个评审中的那一份',
  docRef: 'DOC-02 §4.3',
  implStatus: 'PARTIAL',
  implNote:
    '状态按评审规则推出已实施，存储沿用 PENDING、IN_PROGRESS、FAILED_RETRYABLE、PASSED、FAILED_FINAL、CLOSED，依次对应；项目结局确定后关闭评审项待实施。',
  specializes: 'TaskItem',
  properties: {
    status: p(
      '状态',
      oneOf('PENDING', 'IN_REVIEW', 'FAILED_ROUND', 'PASSED', 'ROUNDS_EXHAUSTED', 'CLOSED'),
      true,
      'DERIVED',
      '决定性评审次数用尽仍未通过即次数用尽，各环节相同；终止立项与研发中止另行登记，不由评审结果推出；建议性评审不限次数',
    ),
    roundCount: p('评审次数', int, true, 'DERIVED', '未作废的已出分轮次数'),
  },
  states: [
    {
      name: 'reviewItemStatus',
      label: '评审项状态',
      property: 'status',
      states: [
        { code: 'PENDING', label: '待评' },
        { code: 'IN_REVIEW', label: '评审中' },
        { code: 'FAILED_ROUND', label: '本轮未通过' },
        { code: 'PASSED', label: '通过' },
        { code: 'ROUNDS_EXHAUSTED', label: '次数用尽' },
        { code: 'CLOSED', label: '已关闭' },
      ],
      initial: 'PENDING',
      transitions: [
        { from: 'PENDING', to: 'IN_REVIEW', by: '发起评审：筹备中或开评' },
        { from: 'IN_REVIEW', to: 'PENDING', by: '作废还没有开评的筹备，且之前没有出分' },
        { from: 'IN_REVIEW', to: 'PASSED', by: '出分通过' },
        {
          from: 'IN_REVIEW',
          to: 'FAILED_ROUND',
          by: '出分未通过，次数未用尽（建议性评审不限次数）',
        },
        { from: 'FAILED_ROUND', to: 'IN_REVIEW', by: '再评' },
        { from: 'IN_REVIEW', to: 'ROUNDS_EXHAUSTED', by: '决定性评审次数用尽仍未通过' },
        { from: 'PENDING', to: 'CLOSED', by: '项目的结局确定为未立项或研发中止' },
        { from: 'FAILED_ROUND', to: 'CLOSED', by: '项目的结局确定为未立项或研发中止' },
      ],
    },
  ],
};

export const ReviewRound: ObjectDef = {
  name: 'ReviewRound',
  label: '评审轮次',
  description: '评审项的一次评审：第一次、第二次……；每次在某一场评审会进行',
  docRef: 'DOC-02 §4.3',
  implStatus: 'PARTIAL',
  implNote:
    '现行为执行节点（完成态、结果、作废标记与分支链表已实施）；序号与分数上限按轮次写入待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    reviewItemId: p('评审项', ref('ReviewItem'), true, 'SYSTEM'),
    sessionId: p(
      '评审会',
      ref('ReviewSession'),
      true,
      'SYSTEM',
      '开评时取这个评审项等待开评的日程所在的一场',
    ),
    parentRoundId: p('上一轮', ref('ReviewRound'), false, 'SYSTEM', '最后一个未作废的轮次'),
    seq: p('序号', int, true, 'DERIVED', '未作废轮次中的次序'),
    scoreCap: p('分数上限', num, false, 'SYSTEM', '开评时按评审规则写入；为空即满分'),
    lifecycle: p('状态', oneOf('PREPARING', 'SCORING', 'COMPLETED'), true, 'SYSTEM'),
    totalScore: p('总分', num, false, 'SYSTEM', '出分后；已应用分数上限'),
    outcome: p('结果', oneOf('PASSED', 'FAILED'), false, 'SYSTEM', '出分后'),
    isRevoked: p(
      '已作废',
      bool,
      true,
      'BIZ_ADMIN',
      '只能作废最后一次已出分的，或还没有开评的准备轮次；打分中的不能作废；作废不占次数',
    ),
    revokeReason: p('作废的原因', str, false, 'BIZ_ADMIN'),
    startedAt: p('开评时间', time, false, 'SYSTEM', '项目材料基线由它推出'),
    completedAt: p('出分时间', time, false, 'SYSTEM'),
    confirmBasis: p(
      '确认依据',
      oneOf('SIGNED_MATERIAL', 'SCORE_RESULT', 'MIGRATED'),
      false,
      'SYSTEM',
      '按评审规则的确认依据记下',
    ),
    confirmMaterialIds: p('确认依据资料', listOf(ref('Material')), false, 'BIZ_ADMIN'),
    confirmNote: p('确认说明', str, false, 'BIZ_ADMIN'),
    confirmedBy: p('确认人', ref('Person'), false, 'SYSTEM'),
    confirmedAt: p(
      '确认时间',
      time,
      false,
      'SYSTEM',
      '提交签字材料或确认后写入；此时对项目人员可见且推动环节',
    ),
  },
  states: [
    {
      name: 'reviewRoundLifecycle',
      label: '评审轮次状态',
      property: 'lifecycle',
      states: [
        { code: 'PREPARING', label: '准备中' },
        { code: 'SCORING', label: '打分中' },
        { code: 'COMPLETED', label: '已出分' },
      ],
      initial: 'PREPARING',
      transitions: [
        { from: 'PREPARING', to: 'SCORING', by: '开评' },
        { from: 'PREPARING', to: 'COMPLETED', by: '作废还没有开评的准备轮次，同时作废' },
        { from: 'SCORING', to: 'COMPLETED', by: '全部有效专家提交后出分；打分不会中止' },
      ],
    },
  ],
};

export const ExpertGroup: ObjectDef = {
  name: 'ExpertGroup',
  label: '专家组',
  description: '从人员库中组成的一组专家，用于专家组评审',
  docRef: 'DOC-02 §4.3',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    memberIds: p('成员', listOf(ref('Person')), true, 'BIZ_ADMIN', '须有专家角色'),
    isActive: p('启用', bool, true, 'BIZ_ADMIN'),
  },
};

export const Score: ObjectDef = {
  name: 'Score',
  label: '打分',
  description: '一位专家在一个评审轮次中的打分与意见；在线打分，或线下打分后上传打分表',
  docRef: 'DOC-02 §4.3',
  implStatus: 'IMPLEMENTED',
  implNote: '在线打分与线下统一打分表上传读回均已实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    roundId: p('评审轮次', ref('ReviewRound'), true, 'SYSTEM'),
    expertId: p('专家', ref('Person'), true, 'SYSTEM'),
    itemScores: p('各评估项得分', shape('评估项编码与得分'), false, 'EXPERT'),
    opinion: p('意见', str, false, 'EXPERT'),
    mode: p(
      '方式',
      oneOf('ONLINE', 'UPLOAD'),
      true,
      ['EXPERT', 'BIZ_ADMIN'],
      '线下打分表可由业务管理员上传',
    ),
    sheetFile: p('打分表', shape('文件信息'), false, ['EXPERT', 'BIZ_ADMIN'], '上传打分表时必填'),
    status: p('状态', oneOf('DRAFT', 'SUBMITTED'), true, 'SYSTEM'),
    submittedAt: p('提交时间', time, false, 'SYSTEM'),
  },
  states: [
    {
      name: 'scoreStatus',
      label: '打分状态',
      property: 'status',
      states: [
        { code: 'DRAFT', label: '未提交' },
        { code: 'SUBMITTED', label: '已提交' },
      ],
      initial: 'DRAFT',
      transitions: [{ from: 'DRAFT', to: 'SUBMITTED', by: '专家提交，或业务管理员代传打分表' }],
    },
  ],
};

export const ObjectiveData: ObjectDef = {
  name: 'ObjectiveData',
  label: '客观数据',
  description: '评分模型客观项的数据，例如成果检查得出的应完成与已完成个数',
  docRef: 'DOC-02 §4.3',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    roundId: p('评审轮次', ref('ReviewRound'), true, 'SYSTEM'),
    itemCode: p('客观项', str, true, 'BIZ_ADMIN', '评分模型中的客观项编码'),
    expected: p('应完成数', int, true, 'BIZ_ADMIN'),
    actual: p('已完成数', int, true, 'BIZ_ADMIN'),
    basis: p('依据', str, false, 'BIZ_ADMIN', '如成果检查结果'),
  },
};

export const ReviewModel: ObjectDef = {
  name: 'ReviewModel',
  label: '评审模型',
  description: '评审怎样进行：性质、组织方式、次数与分数上限、确认依据',
  docRef: 'DOC-02 §4.3',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    code: p('编码', str, true, 'SYSTEM'),
    name: p('名称', str, true, 'BIZ_ADMIN', '如验收评审模型、文档评审模型、建议性评审模型'),
    nature: p(
      '性质',
      oneOf('DECISIVE', 'ADVISORY'),
      true,
      'BIZ_ADMIN',
      '建议性评审不决定环节与结局',
    ),
    reviewMode: p('组织方式', oneOf('EXPERT_GROUP', 'FORMAL_MEETING'), true, 'BIZ_ADMIN'),
    maxRounds: p(
      '最多次数',
      int,
      false,
      'BIZ_ADMIN',
      '决定性评审必填，上限是系统参数（缺省 10）；建议性评审不限',
    ),
    scoreCaps: p(
      '各次分数上限',
      listOf(num),
      false,
      'BIZ_ADMIN',
      '按次序给出，为空即满分；建议性评审不设',
    ),
    confirmBasis: p('确认依据', oneOf('SIGNED_MATERIAL', 'SCORE_RESULT'), true, 'BIZ_ADMIN'),
    description: p('说明', str, false, 'BIZ_ADMIN'),
    isActive: p('启用', bool, true, 'BIZ_ADMIN'),
  },
};

export const RubricModel: ObjectDef = {
  name: 'RubricModel',
  label: '评分模型',
  description: '评审的评分标准：评估项、来源与结论的算法',
  docRef: 'DOC-02 §4.3',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    code: p('编码', str, true, 'SYSTEM'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    description: p('说明', str, false, 'BIZ_ADMIN'),
  },
};

export const RubricBaseline: ObjectDef = {
  name: 'RubricBaseline',
  label: '评分模型基线',
  description: '评分模型的一份具体内容；评审用自己的一份，开评后冻结',
  docRef: 'DOC-02 §4.3',
  implStatus: 'IMPLEMENTED',
  implNote: '现行基线归评审会一级；上移到评审待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    rubricId: p('评分模型', ref('RubricModel'), true, 'SYSTEM'),
    kind: p('种类', oneOf('INITIAL', 'REVIEW'), true, 'SYSTEM'),
    reviewId: p('所属评审', ref('Review'), false, 'SYSTEM', '评审基线才有'),
    content: p(
      '内容',
      shape('评分模型'),
      true,
      'BIZ_ADMIN',
      '维度、评估项、计分方式、公式、及格线、评分细则',
    ),
    revision: p('修订号', int, true, 'SYSTEM', '保存时须带打开时的修订号'),
    confirmedBy: p('确认人', ref('Person'), false, 'BIZ_ADMIN'),
    confirmedAt: p('确认时间', time, false, 'SYSTEM'),
    confirmedRevision: p('所确认的修订号', int, false, 'SYSTEM', '等于修订号即确认有效'),
    frozenAt: p('冻结时间', time, false, 'SYSTEM', '开评时冻结'),
    status: p('状态', oneOf('DRAFT', 'CONFIRMED', 'FROZEN'), true, 'DERIVED'),
  },
  states: [
    {
      name: 'rubricBaselineStatus',
      label: '评分模型基线状态',
      property: 'status',
      states: [
        { code: 'DRAFT', label: '编制中' },
        { code: 'CONFIRMED', label: '已确认' },
        { code: 'FROZEN', label: '已冻结' },
      ],
      initial: 'DRAFT',
      transitions: [
        { from: 'DRAFT', to: 'CONFIRMED', by: '确认基线' },
        { from: 'CONFIRMED', to: 'DRAFT', by: '确认后又保存' },
        { from: 'CONFIRMED', to: 'FROZEN', by: '评审内第一次开评' },
      ],
    },
  ],
};

export const reviewObjects: ObjectDef[] = [
  Review,
  ReviewSession,
  ReviewScheduleItem,
  ReviewItem,
  ReviewRound,
  ExpertGroup,
  Score,
  ObjectiveData,
  ReviewModel,
  RubricModel,
  RubricBaseline,
];

export const reviewRelations: RelationDef[] = [
  ...sessionRelations,
  {
    name: 'reviewReviewModel',
    label: '评审的评审模型',
    from: 'Review',
    to: 'ReviewModel',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'reviewModelId',
  },
  {
    name: 'reviewRubricBaseline',
    label: '评审的评分模型基线',
    from: 'Review',
    to: 'RubricBaseline',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'rubricBaselineId',
  },
  {
    name: 'reviewExpertGroup',
    label: '评审的专家组',
    from: 'Review',
    to: 'ExpertGroup',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'expertGroupId',
  },
  {
    name: 'reviewRoundReviewItem',
    label: '评审轮次的评审项',
    from: 'ReviewRound',
    to: 'ReviewItem',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'reviewItemId',
  },
  {
    name: 'reviewRoundSession',
    label: '评审轮次的评审会',
    from: 'ReviewRound',
    to: 'ReviewSession',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'sessionId',
  },
  {
    name: 'reviewRoundParentRound',
    label: '评审轮次的上一轮',
    from: 'ReviewRound',
    to: 'ReviewRound',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'parentRoundId',
  },
  {
    name: 'expertGroupMember',
    label: '专家组的成员',
    from: 'ExpertGroup',
    to: 'Person',
    cardinality: 'MANY_TO_MANY',
    required: true,
    viaProperty: 'memberIds',
  },
  {
    name: 'scoreRound',
    label: '打分的评审轮次',
    from: 'Score',
    to: 'ReviewRound',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'roundId',
  },
  {
    name: 'scoreExpert',
    label: '打分的专家',
    from: 'Score',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'expertId',
  },
  {
    name: 'objectiveDataRound',
    label: '客观数据的评审轮次',
    from: 'ObjectiveData',
    to: 'ReviewRound',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'roundId',
  },
  {
    name: 'rubricBaselineRubric',
    label: '评分模型基线的评分模型',
    from: 'RubricBaseline',
    to: 'RubricModel',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'rubricId',
  },
  {
    name: 'rubricBaselineReview',
    label: '评分模型基线的所属评审',
    from: 'RubricBaseline',
    to: 'Review',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'reviewId',
  },
  {
    name: 'rubricBaselineConfirmedBy',
    label: '评分模型基线的确认人',
    from: 'RubricBaseline',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'confirmedBy',
  },
];
