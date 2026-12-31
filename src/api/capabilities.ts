import { getJson, seg, sendJson, withQuery, type CallOptions } from './http.ts';
import type * as catalog from '../../packages/application/src/capabilities/catalog.ts';
import type { Body, UseCaseResult } from './http.ts';

export type CapabilitiesListResult = UseCaseResult<typeof catalog.listCapabilities>;
export type CapabilityListItem = CapabilitiesListResult['capabilities'][number];
export type CapabilityDetailResult = UseCaseResult<typeof catalog.getCapabilityDetail>;
export type AchievementsListResult = UseCaseResult<typeof catalog.listAchievements>;
export type AchievementListItem = AchievementsListResult['achievements'][number];

export const updateCapabilitySettings = (body: Body<'updateCapabilitySettings'>) =>
  sendJson<UseCaseResult<typeof catalog.updateCapabilitySettings>>(
    'PUT',
    '/capabilities/settings',
    body,
  );

export const listCapabilities = (
  params?: {
    capabilityType?: string;
    projectSetId?: string;
    sourceProjectId?: string;
    availability?: string;
    keyword?: string;
  },
  opts?: CallOptions,
) => getJson<CapabilitiesListResult>(withQuery('/capabilities', params ?? {}), opts);

export const getCapabilityDetail = (capabilityId: string, opts?: CallOptions) =>
  getJson<CapabilityDetailResult>(`/capabilities/${seg(capabilityId)}`, opts);

export const createCapability = (body: Body<'createCapability'>) =>
  sendJson<UseCaseResult<typeof catalog.createCapabilityDirect>>('POST', '/capabilities', body);

export const updateCapability = (capabilityId: string, body: Body<'updateCapability'>) =>
  sendJson<UseCaseResult<typeof catalog.updateCapability>>(
    'PATCH',
    `/capabilities/${seg(capabilityId)}`,
    body,
  );

export const addCapabilityRelation = (body: Body<'addCapabilityRelation'>) =>
  sendJson<UseCaseResult<typeof catalog.addCapabilityRelation>>(
    'POST',
    '/capability-relations',
    body,
  );

export const deleteCapabilityRelation = (relationId: string) =>
  sendJson<{ deleted: boolean }>('DELETE', `/capability-relations/${seg(relationId)}`, {});

export const listAchievements = (
  params?: {
    achievementType?: string;
    status?: string;
    projectSetId?: string;
    sourceProjectId?: string;
    keyword?: string;
  },
  opts?: CallOptions,
) => getJson<AchievementsListResult>(withQuery('/achievements', params ?? {}), opts);

export const createAchievement = (body: Body<'createAchievement'>) =>
  sendJson<UseCaseResult<typeof catalog.createAchievementDirect>>('POST', '/achievements', body);

export const updateAchievement = (achievementId: string, body: Body<'updateAchievement'>) =>
  sendJson<UseCaseResult<typeof catalog.updateAchievement>>(
    'PATCH',
    `/achievements/${seg(achievementId)}`,
    body,
  );
