// 评审页面共用的类型：都取自 src/api 里的接口类型，不另外手写。
import type { Batch, ReviewKind } from '../../api/catalog.ts';
import type { ProjectListItem } from '../../api/projects.ts';
import type { ReviewDetail, ReviewList } from '../../api/reviews.ts';

/** 评审种类下拉框用到的字段。 */
export type KindOption = Pick<
  ReviewKind,
  'kindCode' | 'name' | 'stageCode' | 'allowLateJoin' | 'isActive'
>;

/** 批次下拉框用到的字段。 */
export type BatchOption = Pick<Batch, 'id' | 'name'>;

/** 评审列表的一行。 */
export type ReviewRow = ReviewList['reviews'][number];

/** 选择评审项目时列出的项目。 */
export type ProjectOption = ProjectListItem;

export type { ReviewDetail };
