import type { UseCaseContext, QueryInput } from './context.ts';

/**
 * 评审种类：评审类的任务模板，供新建评审选用（默认只含启用的）。
 * 种类的维护在任务模板（task-templates.ts）。
 */
export async function listReviewKinds(
  ctx: UseCaseContext,
  input: { query: QueryInput<'includeInactive'> },
) {
  const kinds = await ctx.repos.reviewKinds.listReviewKinds(input.query.includeInactive === true);
  return { kinds };
}
