import type { ExpertGroup } from '../review/assignments/expert-groups.ts';

/** 专家组仓储接口（DOC-02 §4.3）。 */
export interface ExpertGroupRepository {
  listExpertGroups(opts?: { includeInactive?: boolean }): Promise<ExpertGroup[]>;
  findExpertGroupById(id: string): Promise<ExpertGroup | undefined>;
  findExpertGroupByName(name: string): Promise<ExpertGroup | undefined>;
  createExpertGroup(input: {
    id: string;
    name: string;
    description: string | null;
    memberIds: string[];
    createdBy: string;
  }): Promise<void>;
  updateExpertGroup(
    id: string,
    patch: { name?: string; description?: string | null; isActive?: boolean },
  ): Promise<void>;
  setExpertGroupMembers(id: string, memberIds: string[]): Promise<void>;
}
