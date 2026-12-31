import type {
  Achievement,
  Capability,
  CapabilityList,
  CapabilityListEntry,
  CapabilityRelation,
  EntryResolution,
} from '../capability/types.ts';

/** 能力与成果库仓储端口（与研发评审/检查解耦）。 */
export interface CapabilityRepository {
  findListByTaskAndProject(taskId: string, projectId: string): Promise<CapabilityList | null>;
  findListById(listId: string): Promise<CapabilityList | null>;
  listListsByTask(taskId: string): Promise<CapabilityList[]>;
  upsertList(list: CapabilityList): Promise<void>;

  listEntriesByList(listId: string): Promise<CapabilityListEntry[]>;
  listEntriesByTargetCapability(capabilityId: string): Promise<CapabilityListEntry[]>;
  findEntry(entryId: string): Promise<CapabilityListEntry | null>;
  replacePendingEntries(listId: string, entries: CapabilityListEntry[]): Promise<void>;
  updateEntryResolution(
    entryId: string,
    resolution: EntryResolution,
    targetCapabilityId: string | null,
  ): Promise<void>;
  markEntriesRegistered(entryIds: string[]): Promise<void>;

  listCapabilities(filter?: {
    capabilityType?: string;
    projectSetId?: string;
    sourceProjectId?: string;
    keyword?: string;
  }): Promise<Capability[]>;
  findCapability(id: string): Promise<Capability | null>;
  createCapabilities(items: Capability[]): Promise<void>;
  updateCapability(
    id: string,
    patch: Partial<
      Pick<
        Capability,
        'name' | 'capabilityType' | 'description' | 'version' | 'availabilityOverride'
      >
    >,
  ): Promise<void>;

  listAllRelations(): Promise<CapabilityRelation[]>;
  listRelationsForCapability(capabilityId: string): Promise<CapabilityRelation[]>;
  createRelation(rel: CapabilityRelation): Promise<void>;
  deleteRelation(id: string): Promise<void>;

  listAchievements(filter?: {
    achievementType?: string;
    status?: string;
    projectSetId?: string;
    sourceProjectId?: string;
    keyword?: string;
  }): Promise<Achievement[]>;
  findAchievement(id: string): Promise<Achievement | null>;
  createAchievements(items: Achievement[]): Promise<void>;
  updateAchievement(
    id: string,
    patch: Partial<
      Pick<Achievement, 'title' | 'achievementType' | 'status' | 'registrationNo' | 'registeredAt'>
    >,
  ): Promise<void>;
}
