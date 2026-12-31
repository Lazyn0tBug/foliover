import { getJson, seg, sendJson, withQuery, type CallOptions } from './http.ts';
import type * as delivery from '../../packages/application/src/delivery/delivery.ts';
import type { Body, UseCaseResult } from './http.ts';

export type DeliveryProjectsResult = UseCaseResult<typeof delivery.listDeliveryProjects>;
export type DeliveryProjectRow = DeliveryProjectsResult['projects'][number];
export type ProjectCapabilityListResult = UseCaseResult<typeof delivery.getProjectCapabilityList>;

export const listDeliveryProjects = (params?: { projectSetId?: string }, opts?: CallOptions) =>
  getJson<DeliveryProjectsResult>(withQuery('/delivery/projects', params ?? {}), opts);

export const confirmOutcomeCollection = (
  projectId: string,
  body: Body<'confirmOutcomeCollection'>,
) =>
  sendJson<UseCaseResult<typeof delivery.confirmOutcomeCollection>>(
    'POST',
    `/projects/${seg(projectId)}/delivery/outcome-collection/confirm`,
    body,
  );

export const getProjectCapabilityList = (projectId: string, opts?: CallOptions) =>
  getJson<ProjectCapabilityListResult>(`/projects/${seg(projectId)}/capability-list`, opts);

export const uploadCapabilityList = (projectId: string, body: Body<'uploadCapabilityList'>) =>
  sendJson<UseCaseResult<typeof delivery.uploadCapabilityList>>(
    'PUT',
    `/projects/${seg(projectId)}/capability-list`,
    body,
  );

export const resolveCapabilityEntry = (entryId: string, body: Body<'resolveCapabilityEntry'>) =>
  sendJson<UseCaseResult<typeof delivery.resolveEntry>>(
    'PATCH',
    `/capability-list-entries/${seg(entryId)}/resolution`,
    body,
  );

export const registerCapabilityList = (listId: string, body: Body<'registerCapabilityList'>) =>
  sendJson<UseCaseResult<typeof delivery.registerCapabilities>>(
    'POST',
    `/capability-lists/${seg(listId)}/register`,
    body,
  );
