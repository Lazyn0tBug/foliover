import type { VisibilityScope } from '../common/types.ts';
import type { ActivityStatus, SkeletonProject } from '../research/types.ts';
import type { StageCode } from '../research/stages.ts';

// 项目与项目成员的仓储接口。

export interface ProjectMemberDetail {
  userId: string;
  role: 'OWNER' | 'MEMBER';
  username: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
}

export interface SkeletonProjectListItem {
  project: SkeletonProject;
  ownerName?: string | null;
  projectSetName?: string | null;
  activityCount: number;
  passedCount: number;
}

export interface SkeletonProjectRepository {
  listProjects(filter?: { projectSetId?: string }): Promise<SkeletonProjectListItem[]>;
  /**
   * 各项目确认通过的评审项（最后一次出分通过且已评审确认）及其环节、是否建议性评审，
   * 用于推出项目的当前环节与结局。不传 projectIds 表示全部项目。
   */
  listReviewItemResults(
    projectIds?: string[],
  ): Promise<
    Array<{ projectId: string; stageCode: StageCode; status: ActivityStatus; advisory: boolean }>
  >;
  listMemberProjectIds(userId: string): Promise<string[]>;
  listExpertAssignedProjectIds(userId: string): Promise<string[]>;
  findProjectById(projectId: string): Promise<SkeletonProject | undefined>;
  /** 锁住项目行再读（登记研发中止等项目级写操作，事务内使用） */
  findProjectByIdForUpdate(projectId: string): Promise<SkeletonProject | undefined>;
  /** 批量按 id 取项目（列表视图用，避免逐个查询）；不存在的 id 直接略过，顺序不保证。 */
  findProjectsByIds(projectIds: readonly string[]): Promise<SkeletonProject[]>;
  findProjectByCode(projectCode: string): Promise<SkeletonProject | undefined>;
  listProjectMembersWithUsers(projectId: string): Promise<ProjectMemberDetail[]>;
  getProjectMemberRole(projectId: string, userId: string): Promise<string | undefined>;
  getProjectMemberIds(projectId: string): Promise<string[]>;
  /** 批量取多个项目的成员用户编号（分派组装用，避免逐项目查询）。 */
  listProjectMemberIdsByProjectIds(
    projectIds: readonly string[],
  ): Promise<Array<{ projectId: string; userId: string }>>;
  isExpertAssignedOnProject(projectId: string, userId: string): Promise<boolean>;
  listActiveBizAdminIds(): Promise<string[]>;
  createProject(input: {
    id: string;
    projectCode: string;
    name: string;
    description?: string | null;
    deptCode: string;
    industryCode: string;
    ownerId: string;
    visibilityScope: VisibilityScope;
    memberIds: string[];
    projectSetId: string;
  }): Promise<void>;
  updateProject(
    projectId: string,
    patch: {
      name?: string;
      description?: string | null;
      visibilityScope?: VisibilityScope;
    },
  ): Promise<void>;
  replaceProjectMembers(
    projectId: string,
    members: Array<{ userId: string; role: 'OWNER' | 'MEMBER' }>,
    primaryOwnerId: string,
  ): Promise<void>;
}
