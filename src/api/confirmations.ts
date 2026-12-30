// 确认登记：评审确认（每一次出分后确认、一次确认整个评审）与研发中止的登记、撤销与记录。
import type * as reviewConfirmations from '../../packages/application/src/review-confirmations.ts';
import type * as initiation from '../../packages/application/src/initiation.ts';
import type * as termination from '../../packages/application/src/termination.ts';
import { type Body, type CallOptions, type UseCaseResult, getJson, seg, sendJson } from './http.ts';

export type ProjectTerminations = UseCaseResult<typeof termination.listProjectTerminations>;
export type TerminationRecord = ProjectTerminations['records'][number];
export type ProjectInitiation = UseCaseResult<typeof initiation.getProjectInitiation>;
export type InitiationRecord = ProjectInitiation['records'][number];

export const confirmReviewRound = (
  execId: string,
  body: Body<'confirmReviewRound'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof reviewConfirmations.confirmReviewRound>>(
    'POST',
    `/executions/${seg(execId)}/confirmation`,
    body,
    opts,
  );

export const confirmReviewAll = (reviewId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof reviewConfirmations.confirmReviewAll>>(
    'POST',
    `/reviews/${seg(reviewId)}/confirmations`,
    {},
    opts,
  );

export const listProjectTerminations = (projectId: string, opts?: CallOptions) =>
  getJson<ProjectTerminations>(`/projects/${seg(projectId)}/terminations`, opts);

export const registerTermination = (
  projectId: string,
  body: Body<'registerTermination'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof termination.registerTermination>>(
    'POST',
    `/projects/${seg(projectId)}/termination`,
    body,
    opts,
  );

export const revokeTermination = (
  projectId: string,
  body: Body<'revokeTermination'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof termination.revokeTermination>>(
    'POST',
    `/projects/${seg(projectId)}/termination/revoke`,
    body,
    opts,
  );

export const getProjectInitiation = (projectId: string, opts?: CallOptions) =>
  getJson<ProjectInitiation>(`/projects/${seg(projectId)}/initiation`, opts);

export const registerInitiationConfirmation = (
  projectId: string,
  body: Body<'registerInitiationConfirmation'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof initiation.registerInitiationConfirmation>>(
    'POST',
    `/projects/${seg(projectId)}/initiation/confirm`,
    body,
    opts,
  );

export const returnInitiationProject = (
  projectId: string,
  body: Body<'reason'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof initiation.returnInitiationProject>>(
    'POST',
    `/projects/${seg(projectId)}/initiation/return`,
    body,
    opts,
  );

export const withdrawInitiationProject = (
  projectId: string,
  body: Body<'reason'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof initiation.withdrawInitiationProject>>(
    'POST',
    `/projects/${seg(projectId)}/initiation/withdraw`,
    body,
    opts,
  );
