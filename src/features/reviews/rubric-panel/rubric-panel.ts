import type { Feedback } from '../../../components/Notice.tsx';
import type { ReviewRubricView } from '../../../api/reviews.ts';

/**
 * 评审里评分模型面板特有的规则（不碰网络与界面，配单测）：谁能改、导入后的提示。
 * 基线共用的规则（修订号冲突、确认状态、逐项检查）在 features/rubrics/baseline/baseline.ts。
 */

/** 能不能改：未开评（基线未冻结）且评审未关闭。 */
export function panelAccess(view: Pick<ReviewRubricView, 'locked'>, closed: boolean) {
  return { editable: !view.locked && !closed };
}

/** 从 Excel 导入完成后的提示；applied 为 false 时说明没有替换本评审的基线 */
export function importedMessage(
  result: {
    applied: boolean;
    formulaErrors?: readonly unknown[];
  },
  opts?: { importedName?: string; locked?: boolean },
): string {
  const count = result.formulaErrors?.length ?? 0;
  if (!result.applied) {
    const modelRef = opts?.importedName ? `新的评分模型「${opts.importedName}」` : '新的评分模型';
    const errHint = count > 0 ? `（含 ${count} 个公式错误）` : '';
    if (opts?.locked) {
      return `已导入为${modelRef}${errHint}，但导入期间本评审已开评，没有替换当前评分模型；新模型已保存在「评分模型」中可供其他评审选用。`;
    }
    return `已导入为${modelRef}${errHint}，但导入期间本评审的评分模型有人保存过或评审已开评，没有替换；需要时可改选这个新的评分模型。`;
  }
  return `已导入为新的评分模型并复制为本评审的临时基线${
    count > 0 ? `，有 ${count} 个公式有错误，请修改` : ''
  }，请逐项检查后确认。`;
}

/** 导入结果在面板上的提示条：已应用为成功提示，未应用为提醒提示（不误导为已替换） */
export function importedFeedback(
  result: {
    applied: boolean;
    formulaErrors?: readonly unknown[];
  },
  opts?: { importedName?: string; locked?: boolean },
): Feedback {
  return {
    type: result.applied ? 'ok' : 'warn',
    text: importedMessage(result, opts),
  };
}

/** 面板底部的说明 */
export const REVIEW_RUBRIC_HINT =
  '本评审的评分模型是一份临时基线：改选或导入会用所选内容覆盖它，修改都在它上面进行。' +
  '再评规则在编辑台「再评规则与确定性试算」里修改。修改、导入或改选后须重新确认，可以多次确认；' +
  '开评须已确认当前内容，开评后基线冻结，可被其他评审选用。多人同时修改时，后保存的会被拒绝并提示重新载入。';
