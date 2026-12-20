import type { RubricModel } from '../../../api/rubrics.ts';

/**
 * 评分模型页的纯规则（不碰网络与界面，配单测）：目录里每份基线的一行、
 * 一个评分模型能不能改与删、导入后的提示。
 */

/** 目录里的一行：一份基线（初始基线或某次评审的基线）。 */
export type BaselineRow = {
  baselineId: string;
  kind: 'INITIAL' | 'REVIEW';
  temporary: boolean;
  label: string;
  status: { label: string; tone: string };
  review: string;
  time: string | null;
  revision?: number;
  confirmed?: boolean;
};

/** 一个评分模型在目录里的各行：初始基线在前，其后是各次评审的基线 */
export function baselineRows(m: RubricModel): BaselineRow[] {
  const rows: BaselineRow[] = [];
  if (m.initialBaseline) {
    const b = m.initialBaseline;
    rows.push({
      baselineId: b.baselineId,
      kind: 'INITIAL',
      temporary: false,
      label: `初始基线 · 修订 ${b.revision}`,
      status: b.confirmed
        ? { label: '已确认', tone: 'text-emerald-700' }
        : { label: '未确认', tone: 'text-amber-700' },
      review: m.boundReview ? `${m.boundReview.reviewCode} ${m.boundReview.title}` : '',
      time: b.confirmedAt || b.updatedAt,
      revision: b.revision,
      confirmed: b.confirmed,
    });
  }
  for (const b of m.reviewBaselines) {
    rows.push({
      baselineId: b.baselineId,
      kind: 'REVIEW',
      temporary: !b.frozen,
      label: '评审基线',
      status: b.frozen
        ? { label: '已冻结', tone: 'text-emerald-700' }
        : { label: '临时基线', tone: 'text-amber-700' },
      review: `${b.reviewCode} ${b.title}`,
      time: b.frozenAt,
    });
  }
  return rows;
}

/**
 * 能不能改与删：
 * - 修改与确认初始基线：业务管理员，且评分模型没有绑定评审（绑定期间在评审里改，评审确认时同步过来）；
 * - 删除：业务管理员，没有绑定评审，也没有任何评审基线（服务端还会检查旧数据的直接引用）。
 * 不能时给出原因，界面照原因提示。
 */
export function modelAccess(
  m: Pick<RubricModel, 'boundReview' | 'reviewBaselines'>,
  canManage: boolean,
): { editable: boolean; readOnlyReason: string | null; deleteBlockedReason: string | null } {
  if (!canManage) {
    const reason = '只读：只有业务管理员可以修改评分模型。';
    return { editable: false, readOnlyReason: reason, deleteBlockedReason: reason };
  }
  if (m.boundReview) {
    const reason = `正在评审「${m.boundReview.reviewCode} ${m.boundReview.title}」里编辑：评审确认时同步到这里，评审开评后解除绑定，之后可在这里修改。`;
    return {
      editable: false,
      readOnlyReason: reason,
      deleteBlockedReason: '评分模型绑定在评审上，不能删除',
    };
  }
  return {
    editable: true,
    readOnlyReason: null,
    deleteBlockedReason:
      m.reviewBaselines.length > 0
        ? `已有 ${m.reviewBaselines.length} 个评审选用过它的内容，不能删除`
        : null,
  };
}

/** 在评分模型页导入完成后的提示 */
export function importedModelMessage(result: { formulaErrors?: readonly unknown[] }): string {
  const count = result.formulaErrors?.length ?? 0;
  return `已导入为新的评分模型${
    count > 0 ? `，有 ${count} 个公式有错误，请修改` : ''
  }，请逐项检查后确认初始基线。`;
}

/** 本人在评分模型页的导入任务对象（与服务端长任务的对象一致，每人同时只能有一个） */
export function rubricPageImportTarget(userId: string): string {
  return `RUBRIC_NEW:${userId}`;
}

/** 初始基线的 AI 调整任务对象 */
export function initialBaselineCopilotTarget(rubricId: string): string {
  return `RUBRIC:${rubricId}`;
}

/**
 * 刚新建或导入的评分模型在目录里的一项：目录按关键字筛选时可能不在当前列表里，
 * 先用详情拼出一项打开它（新建与在评分模型页导入的都没有绑定评审，也没有评审基线）。
 */
export function newModelEntry(d: {
  rubricId: string;
  baselineId: string;
  code: string;
  name: string;
  revision: number;
  updatedAt: string;
}): RubricModel {
  return {
    id: d.rubricId,
    code: d.code,
    name: d.name,
    updatedAt: d.updatedAt,
    initialBaseline: {
      baselineId: d.baselineId,
      revision: d.revision,
      confirmed: false,
      confirmedAt: null,
      updatedAt: d.updatedAt,
    },
    boundReview: null,
    reviewBaselines: [],
  };
}
