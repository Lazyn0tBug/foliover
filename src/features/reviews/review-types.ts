// 评审页面共用的类型：都取自 src/api 里的接口类型，不另外手写。
import type { ProjectSet, ReviewKind } from '../../api/catalog.ts';
import type { ReviewDetail, ReviewList } from '../../api/reviews.ts';

/** 评审种类下拉框用到的字段。 */
export type KindOption = Pick<ReviewKind, 'kindCode' | 'name' | 'stageCode' | 'isActive'>;

/** 项目集下拉框用到的字段。 */
export type ProjectSetOption = Pick<ProjectSet, 'id' | 'name'>;

/** 评审列表的一行。 */
export type ReviewRow = ReviewList['reviews'][number];

export type { ReviewDetail };
