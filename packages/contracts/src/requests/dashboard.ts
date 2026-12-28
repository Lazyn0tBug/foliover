/**
 * 请求体·看板 AI 分析（routes-dashboard.ts，前端 dashboard.ts）。
 */
import { z } from 'zod';
import { nullableText, optionalId, uuidId } from './fields.ts';

export const dashboardRequests = {
  /** 生成一次看板 AI 分析。范围为整体视图（当前筛选）或单个项目。 */
  dashboardAnalysisRun: z.object({
    scope: z.discriminatedUnion(
      'type',
      [
        z.object({
          type: z.literal('OVERVIEW'),
          projectSetId: optionalId('项目集'),
          stageCode: nullableText('研发阶段'),
          reviewId: optionalId('评审'),
        }),
        z.object({ type: z.literal('PROJECT'), projectId: uuidId('项目') }),
      ],
      { error: '分析范围必须为 OVERVIEW（整体）或 PROJECT（单项目）' },
    ),
  }),
} as const;
