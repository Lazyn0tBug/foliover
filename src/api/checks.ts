import { apiUpload } from '../lib/api.ts';
import { getJson, seg, sendJson, withQuery, type CallOptions } from './http.ts';
import type { Confirmation } from '../../packages/domain/src/tasks/confirmations.ts';
import type {
  CheckRecord,
  CheckRound,
  EvaluationItem,
  OutcomeEntry,
} from '../../packages/domain/src/check/types.ts';
import type { ProjectProgress } from '../../packages/domain/src/research/stages.ts';

export type EffectiveCheckKind = 'MONTHLY' | 'ACCEPTANCE_TEST' | 'OUTCOME' | 'INCOME_AUDIT';

export interface CheckListItem {
  id: string;
  projectSetId: string;
  projectSetName: string;
  name: string;
  templateCode: string;
  taskKind: string;
  checkKind: EffectiveCheckKind;
  startedAt: string | null;
  roundCount: number;
  latestMonth: string | null;
  totalProjects: number;
  completedProjects: number;
}

export interface CheckDetailRound extends CheckRound {
  status: 'OPEN' | 'CONFIRMED';
  confirmation: Confirmation | null;
  confirmationHistory: Confirmation[];
  records: CheckRecord[];
}

export interface CheckDetailProject {
  id: string;
  projectCode: string;
  name: string;
  progress: ProjectProgress;
  inMonthlyScope: boolean;
  inTask: boolean;
  completedAt: string | null;
  acceptanceTestResult: 'PASSED' | 'FAILED' | null;
  confirmation: Confirmation | null;
  confirmationHistory: Confirmation[];
}

export interface CheckDetailResponse {
  task: {
    id: string;
    projectSetId: string;
    templateCode: string;
    name: string;
    taskKind: string;
    checkKind: string | null;
    effectiveKind: EffectiveCheckKind;
    startedAt: string | null;
  };
  projectSet: { id: string; name: string };
  canManage: boolean;
  evaluationItems: EvaluationItem[];
  rounds: CheckDetailRound[];
  projects: CheckDetailProject[];
}

export interface ProjectCheckSummaryResponse {
  projectId: string;
  initialTest: {
    taskId: string;
    taskName: string;
    evaluationItems: EvaluationItem[];
    rounds: Array<{
      roundId: string;
      seq: number;
      status: string;
      results: Record<string, string>;
      note: string | null;
      evaluatedAt: string | null;
    }>;
    currentResult: 'PASSED' | 'FAILED';
    confirmation: Confirmation | null;
  } | null;
  outcomeCheck: {
    taskId: string;
    taskName: string;
    entries: OutcomeEntry[];
    note: string | null;
    evaluatedAt: string | null;
    confirmation: Confirmation | null;
  } | null;
  incomeAudit: {
    confirmation: Confirmation | null;
  };
  monthlyChecks: Array<{
    roundId: string;
    month: string | null;
    status: string;
    results: Record<string, string>;
    note: string | null;
  }>;
}

export const listChecks = (
  params?: { projectSetId?: string; checkKind?: string },
  opts?: CallOptions,
) => getJson<{ checks: CheckListItem[] }>(withQuery('/checks', params ?? {}), opts);

export const getCheckDetail = (taskId: string, opts?: CallOptions) =>
  getJson<CheckDetailResponse>(`/checks/${seg(taskId)}`, opts);

export const openCheckRound = (
  taskId: string,
  body: { month?: string | null; bulletinNote?: string | null },
) =>
  sendJson<{ roundId: string; seq: number; month: string | null; projectCount: number }>(
    'POST',
    `/checks/${seg(taskId)}/rounds`,
    body,
  );

export const recordCheckResult = (
  recordId: string,
  body: {
    results?: Record<string, string>;
    outcomeEntries?: OutcomeEntry[];
    note?: string | null;
    markUnsubmitted?: boolean;
  },
) => sendJson<{ record: CheckRecord }>('PUT', `/check-records/${seg(recordId)}`, body);

export const uploadRoundBulletin = (roundId: string, form: FormData) =>
  apiUpload<{ round: CheckRound }>(`/check-rounds/${seg(roundId)}/bulletin`, form);

export const confirmMonthlyRound = (
  roundId: string,
  body: { note?: string | null; supersedesId?: string | null },
) =>
  sendJson<{ confirmation: Confirmation }>('POST', `/check-rounds/${seg(roundId)}/confirm`, body);

export const confirmProjectCheck = (
  taskId: string,
  projectId: string,
  body: {
    result?: string | null;
    materialIds?: string[];
    note?: string | null;
    supersedesId?: string | null;
  },
) =>
  sendJson<{ confirmation: Confirmation }>(
    'POST',
    `/checks/${seg(taskId)}/projects/${seg(projectId)}/confirm`,
    body,
  );

export const createTaskEvaluationItem = (
  taskId: string,
  body: { code: string; name: string; options: string[]; sortOrder?: number; isActive?: boolean },
) => sendJson<{ item: EvaluationItem }>('POST', `/checks/${seg(taskId)}/evaluation-items`, body);

export const updateEvaluationItem = (
  itemId: string,
  body: { name?: string; options?: string[]; sortOrder?: number; isActive?: boolean },
) => sendJson<{ item: EvaluationItem }>('PATCH', `/evaluation-items/${seg(itemId)}`, body);

export const deleteEvaluationItem = (itemId: string) =>
  sendJson<{ deleted: boolean }>('DELETE', `/evaluation-items/${seg(itemId)}`, {});

export const getProjectCheckSummary = (projectId: string, opts?: CallOptions) =>
  getJson<ProjectCheckSummaryResponse>(`/projects/${seg(projectId)}/checks/summary`, opts);
