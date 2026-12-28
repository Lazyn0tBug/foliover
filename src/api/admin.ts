// 系统管理：角色、人员与账号、管理账号、系统参数、字典维护、审计日志、健康与备份、AI 模型。
import type * as models from '../../packages/application/src/models.ts';
import type * as system from '../../packages/application/src/system.ts';
import type * as users from '../../packages/application/src/users.ts';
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

export type RoleSummary = UseCaseResult<typeof users.listRoles>[number];
export type UserPage = UseCaseResult<typeof users.listUsers>;
export type AdminUser = UserPage['items'][number];
export type UserImportResult = UseCaseResult<typeof users.importUsersFromExcel>;
export type ConfigItem = UseCaseResult<typeof system.listConfigs>[number];
export type AuditLogPage = UseCaseResult<typeof system.listAuditLogs>;
export type AuditLogEntry = AuditLogPage['items'][number];
export type SystemHealth = UseCaseResult<typeof system.getSystemHealth>;
/** 手动备份任务成功时的结果（备份文件名与时间）。 */
export type BackupResult = UseCaseResult<typeof system.triggerBackup>;
export type ModelConfig = UseCaseResult<typeof models.listModels>[number];
export type ModelProbe = UseCaseResult<typeof models.testModel>;

// ---- 角色与人员 ----
export const listRoles = (opts?: CallOptions) => getJson<RoleSummary[]>('/admin/roles', opts);

export const listUsers = (query: QueryParams<'listUsers'> = {}, opts?: CallOptions) =>
  getJson<UserPage>(withQuery('/admin/users', query), opts);

export const createUser = (body: Body<'createUser'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof users.createUser>>('POST', '/admin/users', body, opts);

export const updateUser = (userId: string, body: Body<'updateUser'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof users.updateUser>>(
    'PATCH',
    `/admin/users/${seg(userId)}`,
    body,
    opts,
  );

export const resetUserPassword = (
  userId: string,
  body: Body<'resetPassword'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof users.resetUserPassword>>(
    'POST',
    `/admin/users/${seg(userId)}/reset-password`,
    body,
    opts,
  );

/** 启用或停用账号（系统管理员）。 */
export const setUserStatus = (userId: string, body: Body<'setUserStatus'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof users.setUserStatus>>(
    'PUT',
    `/admin/users/${seg(userId)}/status`,
    body,
    opts,
  );

/** 授权或取消业务管理员（系统管理员）。 */
export const setBizAdmin = (userId: string, body: Body<'setBizAdmin'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof users.setBizAdmin>>(
    'PUT',
    `/admin/users/${seg(userId)}/biz-admin`,
    body,
    opts,
  );

// ---- 管理账号 ----
export const listAdminAccounts = (query: QueryParams<'listUsers'> = {}, opts?: CallOptions) =>
  getJson<UserPage>(withQuery('/admin/admin-accounts', query), opts);

export const createAdminAccount = (body: Body<'createAdminAccount'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof users.createAdminAccount>>(
    'POST',
    '/admin/admin-accounts',
    body,
    opts,
  );

export const updateAdminAccount = (
  userId: string,
  body: Body<'updateAdminAccount'>,
  opts?: CallOptions,
) =>
  sendJson<UseCaseResult<typeof users.updateAdminAccount>>(
    'PATCH',
    `/admin/admin-accounts/${seg(userId)}`,
    body,
    opts,
  );

/** 批量导入人员（表单里带 file）。 */
export const importUsers = (form: FormData) =>
  sendForm<UserImportResult>('/admin/users/import', form);

// ---- 系统参数与字典 ----
export const listConfigs = (opts?: CallOptions) => getJson<ConfigItem[]>('/admin/configs', opts);

export const setConfig = (configKey: string, body: Body<'setConfig'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof system.setConfig>>(
    'PUT',
    `/admin/configs/${seg(configKey)}`,
    body,
    opts,
  );

export const upsertDictItem = (body: Body<'upsertDict'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof system.upsertDictItem>>('POST', '/admin/dicts', body, opts);

// ---- 审计、健康与备份 ----
export const listAuditLogs = (query: QueryParams<'auditLogs'> = {}, opts?: CallOptions) =>
  getJson<AuditLogPage>(withQuery('/admin/audit-logs', query), opts);

export const getSystemHealth = (opts?: CallOptions) => getJson<SystemHealth>('/admin/health', opts);

/** 发起手动备份：立即返回任务，用 waitForJob 轮询，成功时结果是 BackupResult。 */
export const startBackup = (opts?: CallOptions) =>
  sendJson<StartedJob>('POST', '/admin/backups/trigger', {}, opts);

// ---- AI 模型 ----
export const listModels = (opts?: CallOptions) => getJson<ModelConfig[]>('/admin/models', opts);

export const createModel = (body: Body<'createModel'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof models.createModel>>('POST', '/admin/models', body, opts);

export const updateModel = (modelId: string, body: Body<'updateModel'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof models.updateModel>>(
    'PATCH',
    `/admin/models/${seg(modelId)}`,
    body,
    opts,
  );

export const testModel = (modelId: string, body: Body<'testModel'> = {}, opts?: CallOptions) =>
  sendJson<ModelProbe>('POST', `/admin/models/${seg(modelId)}/test`, body, opts);

export const deleteModel = (modelId: string, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof models.deleteModel>>(
    'DELETE',
    `/admin/models/${seg(modelId)}`,
    undefined,
    opts,
  );

export const reorderModels = (body: Body<'reorderModels'>, opts?: CallOptions) =>
  sendJson<UseCaseResult<typeof models.reorderModels>>('PUT', '/admin/models/order', body, opts);
