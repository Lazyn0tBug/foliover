// 评分模型与基线：评分模型列表与详情、基线、可选用的基线、新建、评审基线存为评分模型、初始基线的修改与确认、导入、AI 调整、试算与删除。
import type * as uc from '../../packages/application/src/rubrics.ts';
import {
  type Body,
  type CallOptions,
  type QueryParams,
  type UseCaseResult,
  getJson,
  seg,
  sendForm,
  sendJson,
  withQuery,
} from './http.ts';
import type { StartedJob } from './jobs.ts';

export type RubricPage = UseCaseResult<typeof uc.listRubrics>;
export type RubricModel = RubricPage['items'][number];
export type RubricDetail = UseCaseResult<typeof uc.getRubric>;
export type RubricBaselineDetail = UseCaseResult<typeof uc.getRubricBaseline>;
export type SelectableBaselines = UseCaseResult<typeof uc.listSelectableBaselines>;
export type SelectableBaseline = SelectableBaselines['items'][number];
export type RubricSimulation = UseCaseResult<typeof uc.simulateRubric>;

export const listRubrics = (query: QueryParams<'listRubrics'> = {}, opts?: CallOptions) =>
  getJson<RubricPage>(withQuery('/rubrics', query), opts);

export const getRubric = (rubricId: string, opts?: CallOptions) =>
  getJson<RubricDetail>(`/rubrics/${seg(rubricId)}`, opts);

export const getRubricBaseline = (baselineId: string, opts?: CallOptions) =>
  getJson<RubricBaselineDetail>(`/rubric-baselines/${seg(baselineId)}`, opts);

export const listSelectableBaselines = (
  query: QueryParams<'listSelectableBaselines'> = {},
  opts?: CallOptions,
) => getJson<SelectableBaselines>(withQuery('/rubric-baselines/selectable', query), opts);

export const createRubric = (body: Body<'createRubric'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.createRubric>>('POST', '/rubrics', body, opts);

/** 把已开评评审的基线存为新的评分模型（记为已确认）。 */
export const saveBaselineAsRubric = (
  baselineId: string,
  body: Body<'saveBaselineAsRubric'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof uc.saveBaselineAsRubric>>(
    'POST',
    `/rubric-baselines/${seg(baselineId)}/save-as-rubric`,
    body,
    opts,
  );

export const updateInitialBaseline = (
  rubricId: string,
  body: Body<'updateInitialBaseline'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof uc.updateInitialBaseline>>(
    'PUT',
    `/rubrics/${seg(rubricId)}/initial-baseline`,
    body,
    opts,
  );

export const confirmInitialBaseline = (
  rubricId: string,
  body: Body<'confirmRubricBaseline'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof uc.confirmInitialBaseline>>(
    'POST',
    `/rubrics/${seg(rubricId)}/initial-baseline/confirm`,
    body,
    opts,
  );

/** 在评分模型页发起 Excel 导入（长任务）；结果同评审里的导入（RubricImportResult），applied 恒为 false。 */
export const startRubricExcelImport = (form: FormData) =>
  sendForm<StartedJob>('/rubrics/import-excel', form);

/** 对话调整初始基线（长任务）；结果同评审里的 AI 调整（RubricCopilotResult），只是建议。 */
export const startInitialBaselineCopilot = (rubricId: string, body: Body<'rubricCopilotChat'>) =>
  sendJson<StartedJob>('POST', `/rubrics/${seg(rubricId)}/copilot/chat`, body);

export const simulateRubric = (
  baselineId: string,
  body: Body<'simulateRubric'>,
  opts?: CallOptions,
) =>
  sendJson<RubricSimulation>('POST', `/rubric-baselines/${seg(baselineId)}/simulate`, body, opts);

export const deleteRubric = (rubricId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof uc.deleteRubric>>(
    'DELETE',
    `/rubrics/${seg(rubricId)}`,
    undefined,
    opts,
  );
