/**
 * 评分模型的动作（DOC-02 §8.1、§9）：解析评分表、保存与确认基线、把评审基线存为评分模型。
 */
import type { ActionDef } from '../kernel.ts';
import { at, block, int, p, ref, shape, str, type Facts } from '../define.ts';

const APP = 'packages/application/src';

export const rubricActions: ActionDef<Facts>[] = [
  {
    name: 'parseRubricExcel',
    label: '解析评分表',
    on: 'RubricBaseline',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.1',
    implStatus: 'IMPLEMENTED',
    params: {
      file: p('Excel 文件', str, true, 'BIZ_ADMIN'),
      rubricId: p('评分模型', ref('RubricModel'), false, 'BIZ_ADMIN'),
    },
    preconditions: [block('isRubricExcel', '文件是 Excel 评分表', 'IMPLEMENTED')],
    effects: [
      'AI 解析出基线草稿，待业务管理员检查与确认',
      '在评审里导入时同时成为该评审的临时基线',
    ],
    audit: '记录发起人、时间、文件与模型调用',
    implementedBy: [at(`${APP}/review-rubric-import.ts`, 'importRubricFromExcel')],
  },
  {
    name: 'saveBaseline',
    label: '保存基线',
    on: 'RubricBaseline',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.1',
    implStatus: 'IMPLEMENTED',
    params: {
      baselineId: p('基线', ref('RubricBaseline'), true, 'BIZ_ADMIN'),
      content: p('内容', shape('评分模型'), true, 'BIZ_ADMIN'),
      revision: p('打开时的修订号', int, true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('notFrozen', '基线未冻结', 'IMPLEMENTED'),
      block('revisionMatches', '修订号一致', 'IMPLEMENTED'),
    ],
    effects: ['基线新的修订', '原确认失效', '尚未开评的轮次按新内容更新，客观数据重算'],
    audit: '记录保存人、时间与修订号',
    implementedBy: [at(`${APP}/rubrics.ts`, 'updateInitialBaseline')],
  },
  {
    name: 'confirmBaseline',
    label: '确认基线',
    on: 'RubricBaseline',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.1',
    implStatus: 'IMPLEMENTED',
    params: {
      baselineId: p('基线', ref('RubricBaseline'), true, 'BIZ_ADMIN'),
      revision: p('修订号', int, true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('formulasValid', '公式没有错误', 'IMPLEMENTED'),
      block('samplesEvaluate', '自动样例求值没有出错', 'IMPLEMENTED'),
    ],
    effects: ['基线已确认，记下确认人、时间与修订号', '绑定时同步到评分模型的初始基线'],
    audit: '记录确认人、时间与修订号',
    implementedBy: [
      at('packages/domain/src/review/rubric-model.ts', 'assertRubricConfirmable'),
      at(`${APP}/rubrics.ts`, 'confirmInitialBaseline'),
    ],
  },
  {
    name: 'saveBaselineAsRubric',
    label: '存为评分模型',
    on: 'RubricBaseline',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.1',
    implStatus: 'IMPLEMENTED',
    params: {
      baselineId: p('评审基线', ref('RubricBaseline'), true, 'BIZ_ADMIN'),
      name: p('名称', str, false, 'BIZ_ADMIN', '默认取评审标题'),
    },
    preconditions: [block('frozenReviewBaseline', '是已开评评审的基线（已冻结）', 'IMPLEMENTED')],
    effects: ['新的评分模型，内容复制为它的初始基线，记为由操作人确认', '之后任何评审都能选用'],
    audit: '记录操作人、时间与来源评审',
    implementedBy: [at(`${APP}/rubrics.ts`, 'saveBaselineAsRubric')],
  },
];
