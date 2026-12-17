import { ApiError } from '../../../lib/api.ts';
import type { ReviewRubricView } from '../../../api/reviews.ts';

/**
 * 评审里评分模型面板的纯规则（不碰网络与界面，配单测）：
 * 修改锁失效怎么认、什么时候能接着保存、谁能改、状态与提示文字。
 */

export type RubricContent = NonNullable<ReviewRubricView['rubric']>;
type EditLock = ReviewRubricView['editLock'];

/** 服务端拒绝操作是因为修改锁已失效（过期或被他人取得） */
export const isLockLost = (err: unknown) =>
  err instanceof ApiError && err.code === 'RUBRIC_EDIT_LOCK_REQUIRED';

/** 只比较内容：第一次修改会换成新版本（id 不同），内容相同即没有别人改过。 */
export const sameContent = (
  a: Pick<RubricContent, 'name' | 'sopMarkdown' | 'schemaJson'> | null,
  b: Pick<RubricContent, 'name' | 'sopMarkdown' | 'schemaJson'> | null,
) =>
  !!a &&
  !!b &&
  a.name === b.name &&
  (a.sopMarkdown ?? '') === (b.sopMarkdown ?? '') &&
  JSON.stringify(a.schemaJson) === JSON.stringify(b.schemaJson);

/**
 * 能不能改：未开评、评审未关闭、且本人持锁。
 * heldByOther：同样条件下锁在别人手里（显示谁在改）。
 */
export function panelAccess(view: Pick<ReviewRubricView, 'locked' | 'editLock'>, closed: boolean) {
  const open = !view.locked && !closed;
  return {
    editable: open && view.editLock.heldByMe,
    heldByOther: open && !view.editLock.heldByMe && !!view.editLock.holder,
  };
}

/** 选用与确认状态 */
export function rubricStatus(
  rubric: RubricContent | null,
  confirmation: Pick<ReviewRubricView['confirmation'], 'current'>,
) {
  if (!rubric) return { label: '未选用', tone: 'text-slate-500' };
  return confirmation.current
    ? { label: '已确认', tone: 'text-emerald-700' }
    : { label: '未确认', tone: 'text-amber-700' };
}

/** 版本本身的状态：完成、本评审修改中、编辑中 */
export function versionStateLabel(
  rubric: Pick<RubricContent, 'completedAt'>,
  owned: boolean,
): string {
  if (rubric.completedAt) return '完成';
  return owned ? '本评审修改中' : '编辑中';
}

/** 锁失效后重新载入时的提示；重新取到锁时提醒先看最新内容 */
export function lockLostMessage(reason: string, heldByMeNow: boolean | undefined): string {
  return `${reason}。已重新载入${heldByMeNow ? '，请检查最新内容后再操作' : ''}。`;
}

/**
 * 编辑台保存时锁已失效：重新取锁后若本人持锁且内容与编辑台打开时相同，可接着保存
 * （不让长时间编辑的内容白费）；否则不覆盖，返回要提示的原因。
 */
export function resumeSaveDecision(
  next: Pick<ReviewRubricView, 'rubric' | 'editLock'> | null,
  base: RubricContent | null,
): { resume: true } | { resume: false; message: string } {
  if (next?.editLock.heldByMe && sameContent(next.rubric, base)) return { resume: true };
  return {
    resume: false,
    message:
      next?.editLock.holder && !next.editLock.heldByMe
        ? `${next.editLock.holder.name} 正在修改这个评审的评分模型，本次修改没有保存`
        : '评分模型在此期间已被修改，本次修改没有保存；请返回评审页查看最新内容',
  };
}

/** 他人持锁时的说明 */
export function heldByOtherText(editLock: Pick<EditLock, 'holder'>, expiresAtText: string | null) {
  return `${editLock.holder?.name} 正在修改，你只能查看${
    expiresAtText ? `（无修改时 ${expiresAtText} 后释放）` : ''
  }。`;
}

/** 从 Excel 导入成功后的提示 */
export function importedMessage(name: string | undefined, formulaErrorCount: number): string {
  return `已导入为新的评分模型「${name ?? ''}」v1${
    formulaErrorCount > 0 ? `，有 ${formulaErrorCount} 个公式有错误，请修改` : ''
  }，请逐项检查后确认。`;
}

/** 逐项检查的条目（带维度名） */
export function confirmItems(rubric: Pick<RubricContent, 'schemaJson'>) {
  return rubric.schemaJson.dimensions.flatMap((d) =>
    d.items.map((it) => ({ dimension: d.title, item: it })),
  );
}

/** 勾选切换：返回新集合，不改原集合 */
export function toggleTick(prev: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(prev);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}
