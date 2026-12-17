import type { MaterialRef } from '../../../packages/domain/src/skeleton/types.ts';

export interface KindOption {
  kindCode: string;
  name: string;
  stageCode: string;
  allowLateJoin: boolean;
  isActive: boolean;
}

export interface BatchOption {
  id: string;
  name: string;
}

export interface ReviewRow {
  id: string;
  reviewCode: string;
  title: string;
  kindCode: string;
  kindName: string;
  stageName: string;
  status: string;
  itemCount: number;
  passedCount: number;
  failedCount: number;
  inProgressCount: number;
  createdAt: string;
}

export interface ReviewDetail {
  review: ReviewRow & {
    rubricId: string | null;
    derivedFromReviewId: string | null;
    materials: MaterialRef[];
  };
  derivedFrom: { id: string; reviewCode: string; title: string } | null;
  kind: { kindCode: string; name: string; allowLateJoin: boolean };
  stageName: string | null;
  rubricMeta: {
    id: string;
    name: string;
    version: number;
    completed: boolean;
    owned: boolean;
    confirmed: boolean;
  } | null;
  items: Array<{
    activity: { id: string; title: string; status: string; materials?: MaterialRef[] };
    project: { id: string; projectCode: string; name: string; batchName: string | null };
    executionCount: number;
    started: boolean;
    assignees: Array<{ userId: string; displayName: string }>;
    needsDispatch: boolean;
    currentExecution: {
      id: string;
      depth: number;
      lifecycleStatus: string;
      outcome: string | null;
      finalScore: number | null;
    } | null;
  }>;
  dispatch: {
    params: { expertsPerProject: number; maxProjectsPerExpert: number | null } | null;
    taskCount: number;
    needsDispatchCount: number;
  };
}
