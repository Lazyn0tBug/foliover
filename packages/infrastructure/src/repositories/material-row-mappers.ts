import type { Material } from '../../../domain/src/materials/materials.ts';
import type { RowCodec } from './row-mappers.ts';

type Row = Record<string, any>;

/** 资料的行转换，两种数据库共用一份，差异由 RowCodec 提供。 */
export function createMaterialRowMappers(c: RowCodec) {
  const nullableText = (v: unknown) => (v === null || v === undefined ? null : String(v));
  function mapMaterialRow(r: Row): Material {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      materialKindCode: String(r.material_kind_code),
      seriesId: String(r.series_id),
      versionNo: Number(r.version_no),
      title: String(r.title),
      form: r.form === 'LINK' ? 'LINK' : 'FILE',
      url: nullableText(r.url),
      fileName: nullableText(r.file_name),
      fileSize: r.file_size === null || r.file_size === undefined ? null : Number(r.file_size),
      mimeType: nullableText(r.mime_type),
      checksum: nullableText(r.checksum),
      storagePath: nullableText(r.storage_path),
      note: nullableText(r.note),
      uploadedBy: String(r.uploaded_by),
      uploadedAt: c.timeRequired(r.uploaded_at),
    };
  }
  return { mapMaterialRow };
}
