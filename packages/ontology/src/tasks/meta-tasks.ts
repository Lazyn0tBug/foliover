/**
 * 元任务模板、通用流程与任务里的元任务（DOC-02 §4.2），由 objects.ts 汇总导出。
 */
import type { ObjectDef } from '../kernel.ts';
import { bool, int, listOf, oneOf, p, ref, shape, str, time } from '../define.ts';

const ACTORS = ['BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT', 'SYSTEM'] as const;
const PHASES = ['PREPARE', 'EXECUTE', 'CONFIRM'] as const;

export const MetaTaskTemplate: ObjectDef = {
  name: 'MetaTaskTemplate',
  label: '元任务模板',
  description: '定义好的一项工作，例如立项通知、会议室准备、选择专家、评审签字',
  docRef: 'DOC-02 §4.2',
  implStatus: 'PARTIAL',
  implNote:
    '维护与预设（业务模型附录 B）已实现，以编码为标识；适用条件、完成方式与通知先作记录，按此判断与发通知随任务实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    code: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    actor: p('执行人员', oneOf(...ACTORS), true, 'BIZ_ADMIN'),
    provides: p('提供的资料', listOf(str), false, 'BIZ_ADMIN', '业务管理员可以代为提供'),
    cites: p('引用的资料', listOf(str), false, 'BIZ_ADMIN', '前面已经提供的资料'),
    condition: p(
      '适用条件',
      oneOf('FORMAL_MEETING', 'SIGNED_MATERIAL', 'RUBRIC_HAS_OBJECTIVE'),
      false,
      'BIZ_ADMIN',
      '评审时按所选的评审模型与评分模型判断；为空即总是适用',
    ),
    completionMode: p('完成方式', oneOf('PROVIDED', 'CONFIRMED', 'SYSTEM'), true, 'BIZ_ADMIN'),
    notifyRoles: p(
      '通知对象',
      listOf(oneOf('BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT')),
      false,
      'BIZ_ADMIN',
      '执行人员自己总能看到待办',
    ),
    notifyAt: p('通知时机', oneOf('START', 'DONE'), false, 'BIZ_ADMIN', '有通知对象时必填'),
    note: p('说明', str, false, 'BIZ_ADMIN', '完成条件与通知的补充'),
    materialRole: p(
      '材料清单',
      oneOf('PUBLISH_LIST', 'SUBMIT_BY_LIST'),
      false,
      'BIZ_ADMIN',
      '发布清单只给业务管理员的元任务，按清单提交只给项目人员的；为空即无关',
    ),
    isActive: p('启用', bool, true, 'BIZ_ADMIN', '修改与停用只影响之后新建的任务'),
  },
};

export const CommonFlow: ObjectDef = {
  name: 'CommonFlow',
  label: '通用流程',
  description: '一类任务共用的预设元任务；目前为评审通用流程，评审模板默认沿用',
  docRef: 'DOC-02 §4.2',
  implStatus: 'IMPLEMENTED',
  implNote: '以任务种类为标识，随迁移写入，只能修改。',
  properties: {
    taskKind: p('任务种类', oneOf('REVIEW'), true, 'SYSTEM'),
    presetMetaTasks: p(
      '预设元任务',
      shape('元任务模板、所在段与次序的列表'),
      true,
      'BIZ_ADMIN',
      '分准备、实施、确认三段',
    ),
  },
};

export const MetaTask: ObjectDef = {
  name: 'MetaTask',
  label: '元任务',
  description:
    '任务中的一项工作，复制自元任务模板或临时新增；只是属性，彼此不设前置，还没有完成记录的随时可以调整',
  docRef: 'DOC-02 §4.2',
  implStatus: 'PARTIAL',
  implNote:
    '调整、业务管理员与项目人员的完成与撤回、通知与待办已实现；专家与系统的元任务随评审接入完成，提供资料随材料实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    taskId: p('任务', ref('Task'), true, 'SYSTEM'),
    metaTaskTemplateId: p(
      '元任务模板',
      ref('MetaTaskTemplate'),
      false,
      'SYSTEM',
      '复制来源；临时新增的为空',
    ),
    phase: p('段', oneOf(...PHASES), false, 'BIZ_ADMIN', '评审与检查必填'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
    name: p('名称', str, true, 'BIZ_ADMIN', '复制自模板，可改'),
    actor: p('执行人员', oneOf(...ACTORS), true, 'BIZ_ADMIN', '复制自模板，可改'),
    provides: p('提供的资料', listOf(str), false, 'BIZ_ADMIN', '复制自模板，可改'),
    cites: p('引用的资料', listOf(str), false, 'BIZ_ADMIN', '复制自模板，可改'),
    condition: p(
      '适用条件',
      oneOf('FORMAL_MEETING', 'SIGNED_MATERIAL', 'RUBRIC_HAS_OBJECTIVE'),
      false,
      'BIZ_ADMIN',
      '复制自模板；只作提示，由业务管理员判断',
    ),
    completionMode: p(
      '完成方式',
      oneOf('PROVIDED', 'CONFIRMED', 'SYSTEM'),
      true,
      'BIZ_ADMIN',
      '复制自模板，可改',
    ),
    notifyRoles: p(
      '通知对象',
      listOf(oneOf('BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT')),
      false,
      'BIZ_ADMIN',
      '复制自模板，可改',
    ),
    notifyAt: p(
      '通知时机',
      oneOf('START', 'DONE'),
      false,
      'BIZ_ADMIN',
      '复制自模板，可改；开始时指元任务可以办理的时候',
    ),
    notifyMemberScope: p(
      '项目人员的通知范围',
      oneOf('OWNER', 'ALL'),
      true,
      'BIZ_ADMIN',
      '负责人或全部成员；实际范围在任务里设定',
    ),
    notifyAdminIds: p(
      '通知的业务管理员',
      listOf(ref('Person')),
      false,
      'BIZ_ADMIN',
      '为空即全部业务管理员',
    ),
    note: p('说明', str, false, 'BIZ_ADMIN', '复制自模板，可改'),
    isRequired: p(
      '必要',
      bool,
      true,
      'BIZ_ADMIN',
      '默认不必要；只防误删，必要的要先改为不必要才能删除',
    ),
    materialRole: p(
      '材料清单',
      oneOf('PUBLISH_LIST', 'SUBMIT_BY_LIST'),
      false,
      'BIZ_ADMIN',
      '复制自模板，可改；办理发布清单即发布任务的清单，按清单提交的完成前检查本项目的材料',
    ),
    status: p(
      '状态',
      oneOf('TODO', 'DONE'),
      true,
      'DERIVED',
      '项目人员与专家的按项目各算；业务管理员与系统的在任务上算一次',
    ),
    completedBy: p(
      '完成人',
      ref('Person'),
      false,
      'SYSTEM',
      '完成记录：按项目办的每个项目各记一次',
    ),
    completedAt: p('完成时间', time, false, 'SYSTEM'),
    completionNote: p(
      '提供资料的说明',
      str,
      false,
      ['BIZ_ADMIN', 'PROJECT_MEMBER'],
      '提供资料后完成时必填',
    ),
  },
  states: [
    {
      name: 'metaTaskStatus',
      label: '元任务状态',
      property: 'status',
      states: [
        { code: 'TODO', label: '待办' },
        { code: 'DONE', label: '已完成' },
      ],
      initial: 'TODO',
      transitions: [
        { from: 'TODO', to: 'DONE', by: '满足完成条件' },
        { from: 'DONE', to: 'TODO', by: '业务管理员撤回' },
      ],
    },
  ],
};
