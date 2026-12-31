import type { BulletinFileRef, CheckRecord, CheckRound, EvaluationItem } from '../check/types.ts';

/** 检查类任务的仓储端口：评价项、检查轮次、检查记录。 */
export interface CheckRepository {
  listEvaluationItemsByTemplate(templateCode: string): Promise<EvaluationItem[]>;
  listEvaluationItemsByTemplates(templateCodes: string[]): Promise<EvaluationItem[]>;
  listEvaluationItemsByTask(taskId: string): Promise<EvaluationItem[]>;
  findEvaluationItem(id: string): Promise<EvaluationItem | null>;
  createEvaluationItem(item: EvaluationItem): Promise<void>;
  createEvaluationItems(items: EvaluationItem[]): Promise<void>;
  updateEvaluationItem(
    id: string,
    patch: Partial<Pick<EvaluationItem, 'name' | 'options' | 'sortOrder' | 'isActive'>>,
  ): Promise<void>;
  deleteEvaluationItem(id: string): Promise<void>;

  listRoundsByTask(taskId: string): Promise<CheckRound[]>;
  findRound(roundId: string): Promise<CheckRound | null>;
  createRound(round: CheckRound): Promise<void>;
  updateRoundBulletin(
    roundId: string,
    patch: { bulletinNote?: string | null; bulletinFile?: BulletinFileRef | null },
  ): Promise<void>;
  confirmRound(roundId: string, confirmedBy: string, confirmedAt: string): Promise<void>;

  listRecordsByRound(roundId: string): Promise<CheckRecord[]>;
  listRecordsByTask(taskId: string): Promise<CheckRecord[]>;
  listRecordsByProject(projectId: string): Promise<CheckRecord[]>;
  findRecord(recordId: string): Promise<CheckRecord | null>;
  createRecords(records: CheckRecord[]): Promise<void>;
  updateRecord(
    recordId: string,
    patch: Pick<
      CheckRecord,
      'results' | 'outcomeEntries' | 'note' | 'status' | 'evaluatedBy' | 'evaluatedAt'
    >,
  ): Promise<void>;
}
