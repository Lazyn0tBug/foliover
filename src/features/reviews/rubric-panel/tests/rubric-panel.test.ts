import { describe, expect, test } from 'bun:test';
import {
  importedFeedback,
  importedMessage,
  panelAccess,
  REVIEW_RUBRIC_HINT,
} from '../rubric-panel.ts';

describe('panelAccess', () => {
  test('未开评且评审未关闭才可改', () => {
    expect(panelAccess({ locked: false }, false)).toEqual({ editable: true });
    expect(panelAccess({ locked: true }, false)).toEqual({ editable: false });
    expect(panelAccess({ locked: false }, true)).toEqual({ editable: false });
  });
});

describe('提示文字', () => {
  test('导入提示', () => {
    expect(importedMessage({ applied: true, formulaErrors: [] })).toBe(
      '已导入为新的评分模型并复制为本评审的临时基线，请逐项检查后确认。',
    );
    expect(importedMessage({ applied: true, formulaErrors: [{}, {}] })).toBe(
      '已导入为新的评分模型并复制为本评审的临时基线，有 2 个公式有错误，请修改，请逐项检查后确认。',
    );
    expect(importedMessage({ applied: false })).toContain('没有替换');
  });
  test('导入未应用时给提醒级别提示，并注明模型名与开评情况', () => {
    const applied = importedFeedback({ applied: true, formulaErrors: [] });
    expect(applied.type).toBe('ok');

    const unapplied = importedFeedback(
      { applied: false, formulaErrors: [{}] },
      { importedName: '25年终验表', locked: false },
    );
    expect(unapplied.type).toBe('warn');
    expect(unapplied.text).toContain('25年终验表');
    expect(unapplied.text).toContain('1 个公式错误');
    expect(unapplied.text).toContain('可改选');

    const locked = importedFeedback(
      { applied: false, formulaErrors: [] },
      { importedName: '25年终验表', locked: true },
    );
    expect(locked.type).toBe('warn');
    expect(locked.text).toContain('已开评');
    expect(locked.text).toContain('没有替换');
  });
  test('面板说明提到临时基线、多次确认与修订号冲突', () => {
    expect(REVIEW_RUBRIC_HINT).toContain('临时基线');
    expect(REVIEW_RUBRIC_HINT).toContain('可以多次确认');
    expect(REVIEW_RUBRIC_HINT).toContain('后保存的会被拒绝');
  });
});
