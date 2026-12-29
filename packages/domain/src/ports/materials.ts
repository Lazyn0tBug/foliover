import type { Material } from '../materials/materials.ts';

/** 资料（归属项目，按材料归类）。只增不改：再提供即新增版本；清理即删除。 */
export interface MaterialRepository {
  /** 项目的全部资料，按材料、系列、版本排好 */
  listProjectMaterials(projectId: string): Promise<Material[]>;
  findMaterial(id: string): Promise<Material | undefined>;
  /** 同一份资料的全部版本 */
  listSeries(seriesId: string): Promise<Material[]>;
  createMaterial(material: Material): Promise<void>;
  deleteMaterials(ids: readonly string[]): Promise<void>;
  /** 仍引用这个存储位置的资料数（同一文件可能被几份资料共用） */
  countByStoragePath(storagePath: string): Promise<number>;
  /** 这些项目各有哪些材料的资料（每个项目、每种材料一行），推出齐缺用 */
  listKindCodesByProjects(
    projectIds: readonly string[],
  ): Promise<Array<{ projectId: string; materialKindCode: string }>>;
}
