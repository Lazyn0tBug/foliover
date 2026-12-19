import {
  groupSelectableBaselines,
  rubricBaselineLabel,
  type RubricBaselineOption,
} from '../../../lib/rubric-options.ts';

/**
 * 评审新建与改选时基线下拉框的分组选项：
 * 同种类已开评评审的基线在前，其余已开评评审的基线次之，评分模型初始基线（标是否已确认）在后；不列临时基线。
 */
export function BaselineOptionGroups({
  options,
  kindCode,
}: {
  options: readonly RubricBaselineOption[];
  kindCode?: string;
}) {
  return (
    <>
      {groupSelectableBaselines(options, kindCode).map((group) => (
        <optgroup key={group.label} label={group.label}>
          {group.items.map((o) => (
            <option key={o.baselineId} value={o.baselineId}>
              {rubricBaselineLabel(o)}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
