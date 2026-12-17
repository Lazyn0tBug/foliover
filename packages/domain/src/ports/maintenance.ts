// 数据库运维端口（不属于仓储，不进事务）。

/** 数据库本身的运维：连通延迟、备份与关闭连接。不在事务内使用。 */
export interface DatabaseMaintenancePort {
  readonly driver: 'sqlite' | 'postgres';
  readonly storageEngineLabel: string;
  readonly backupFileExtension: string;
  backupDatabaseSnapshot(backupFilePath: string): Promise<void>;
  isBackupClientAligned(): Promise<boolean>;
  close(): Promise<void>;
  pingDbLatency(): Promise<number>;
}
