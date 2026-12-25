/**
 * 评分模型基线迁移（SQLite 0005 / PostgreSQL 0017）之前的旧数据：一行一个版本，评审上记版本与确认。
 * 同一份 SQL 在两种数据库上执行，覆盖 DOC-06 §3.9 迁移规则的几种情况：
 * - 编码 A：版本 1 已完成，被三个评审共用（R1 产生它、已开评；R2 筹备中且已确认；R3 已关闭），
 *   全部版本都被使用 → 复制最新版本作初始基线；
 * - 编码 B：版本 2 被已开评的 R4 使用，版本 1（已完成）与版本 3（编辑中）未被使用 →
 *   版本 3 作初始基线（未确认），版本 1 另成评分模型 B-v1，名称加「（原 v1）」（已确认）；
 * - 编码 C：版本 1 由筹备中的 R5 导入建立（编辑中）→ 评分模型绑定 R5；
 * - R6 没有评分模型。
 */
export const L = {
  user: '00000000-0000-4000-8000-000000000001',
  project: '00000000-0000-4000-8000-000000000002',
  a1: '00000000-0000-4000-8000-0000000000a1',
  b1: '00000000-0000-4000-8000-0000000000b1',
  b2: '00000000-0000-4000-8000-0000000000b2',
  b3: '00000000-0000-4000-8000-0000000000b3',
  c1: '00000000-0000-4000-8000-0000000000c1',
  r1: '00000000-0000-4000-8000-000000000101',
  r2: '00000000-0000-4000-8000-000000000102',
  r3: '00000000-0000-4000-8000-000000000103',
  r4: '00000000-0000-4000-8000-000000000104',
  r5: '00000000-0000-4000-8000-000000000105',
  r6: '00000000-0000-4000-8000-000000000106',
  act1: '00000000-0000-4000-8000-000000000201',
  act2: '00000000-0000-4000-8000-000000000202',
  exec1: '00000000-0000-4000-8000-000000000301',
  exec2: '00000000-0000-4000-8000-000000000302',
} as const;

const schema = (label: string) => `'{"label":"${label}"}'`;

export function legacyRubricFixtureSql(): string[] {
  const rubric = (
    id: string,
    code: string,
    version: number,
    completedAt: string | null,
    created: string,
  ) =>
    `INSERT INTO rubric (id, code, name, version, completed_at, source_type, source_meta_json, schema_json, sop_markdown, created_by, created_at, updated_at)
     VALUES ('${id}', '${code}', '${code}模型', ${version}, ${completedAt ? `'${completedAt}'` : 'NULL'}, 'MANUAL', '{}', ${schema(`${code}${version}`)}, '', '${L.user}', '${created}', '${created}')`;
  const review = (
    id: string,
    code: string,
    status: string,
    rubricId: string | null,
    owned: boolean,
    confirmedAt: string | null,
    created: string,
  ) =>
    `INSERT INTO review (id, review_code, title, kind_code, stage_code, rubric_id, rubric_owned, rubric_confirmed_by, rubric_confirmed_at, status, created_by, created_at, updated_at)
     VALUES ('${id}', '${code}', '${code}', 'K1', 'S1', ${rubricId ? `'${rubricId}'` : 'NULL'}, ${owned ? 'TRUE' : 'FALSE'},
             ${confirmedAt ? `'${L.user}'` : 'NULL'}, ${confirmedAt ? `'${confirmedAt}'` : 'NULL'}, '${status}', '${L.user}', '${created}', '${created}')`;
  const item = (activityId: string, reviewId: string, execId: string) => [
    `INSERT INTO activity (id, project_id, stage_code, stage_name, stage_order, title, created_by, review_id)
     VALUES ('${activityId}', '${L.project}', 'S1', '阶段一', 1, '评审项', '${L.user}', '${reviewId}')`,
    `INSERT INTO review_activity_spec (activity_id, rubric_id, allow_retry, retry_score_caps_json)
     VALUES ('${activityId}', '${L.a1}', TRUE, '[]')`,
    `INSERT INTO review_execution (id, activity_id, depth, sequence_no, rubric_id, rubric_snapshot_json, sop_snapshot, created_by)
     VALUES ('${execId}', '${activityId}', 1, 1, '${L.a1}', ${schema('A1')}, '', '${L.user}')`,
  ];
  return [
    `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code, platform_role)
     VALUES ('${L.user}', 'mig-admin', 'x', '迁移管理员', 'D1', 'I1', 'BIZ_ADMIN')`,
    `INSERT INTO stage_definition (stage_code, name, sort_order) VALUES ('S1', '阶段一', 1)`,
    `INSERT INTO review_kind (kind_code, name, stage_code) VALUES ('K1', '种类一', 'S1')`,
    `INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id)
     VALUES ('${L.project}', 'P-MIG', '迁移项目', 'D1', 'I1', '${L.user}')`,
    rubric(L.a1, 'A', 1, '2026-01-02 00:00:00', '2026-01-01 00:00:00'),
    rubric(L.b1, 'B', 1, '2026-01-02 00:00:00', '2026-01-01 00:00:00'),
    rubric(L.b2, 'B', 2, '2026-01-03 00:00:00', '2026-01-02 00:00:00'),
    rubric(L.b3, 'B', 3, null, '2026-01-04 00:00:00'),
    rubric(L.c1, 'C', 1, null, '2026-01-05 00:00:00'),
    review(
      L.r1,
      'RV-2026-0001',
      'IN_PROGRESS',
      L.a1,
      true,
      '2026-01-02 00:00:00',
      '2026-01-01 00:00:00',
    ),
    review(
      L.r2,
      'RV-2026-0002',
      'PLANNING',
      L.a1,
      false,
      '2026-01-05 00:00:00',
      '2026-01-03 00:00:00',
    ),
    review(L.r3, 'RV-2026-0003', 'CLOSED', L.a1, false, null, '2026-01-04 00:00:00'),
    review(
      L.r4,
      'RV-2026-0004',
      'IN_PROGRESS',
      L.b2,
      false,
      '2026-01-03 00:00:00',
      '2026-01-02 00:00:00',
    ),
    review(L.r5, 'RV-2026-0005', 'PLANNING', L.c1, true, null, '2026-01-05 00:00:00'),
    review(L.r6, 'RV-2026-0006', 'PLANNING', null, false, null, '2026-01-06 00:00:00'),
    ...item(L.act1, L.r1, L.exec1),
    ...item(L.act2, L.r2, L.exec2),
  ];
}

/** 迁移后读出的基线（两种数据库统一成同样的形状再比对）。 */
export interface MigratedBaseline {
  id: string;
  code: string;
  kind: string;
  reviewId: string | null;
  frozen: boolean;
  confirmedRevision: number | null;
  copiedFrom: string | null;
  label: string;
}

/** 两种数据库共用的读取语句：基线连同所属评分模型的编码，按编码、种类、评审排序。 */
export const MIGRATED_BASELINES_SQL = `
  SELECT b.id, r.code, b.kind, b.review_id, b.frozen_at, b.confirmed_revision,
         b.copied_from_baseline_id, b.schema_json
    FROM rubric_baseline b JOIN rubric r ON r.id = b.rubric_id
   ORDER BY r.code, b.kind, b.review_id`;

export function toMigratedBaseline(row: Record<string, unknown>): MigratedBaseline {
  const schemaJson =
    typeof row.schema_json === 'string' ? JSON.parse(row.schema_json) : row.schema_json;
  return {
    id: String(row.id),
    code: String(row.code),
    kind: String(row.kind),
    reviewId: row.review_id == null ? null : String(row.review_id),
    frozen: row.frozen_at != null,
    confirmedRevision: row.confirmed_revision == null ? null : Number(row.confirmed_revision),
    copiedFrom: row.copied_from_baseline_id == null ? null : String(row.copied_from_baseline_id),
    label: String((schemaJson as { label: string }).label),
  };
}

/** 迁移规则得出的结果；新 ID 由迁移生成，比对时以 '*' 代替。 */
export const EXPECTED_BASELINES: Array<Omit<MigratedBaseline, 'id'> & { id: string }> = [
  {
    id: '*',
    code: 'A',
    kind: 'INITIAL',
    reviewId: null,
    frozen: false,
    confirmedRevision: 1,
    copiedFrom: L.a1,
    label: 'A1',
  },
  {
    id: L.a1,
    code: 'A',
    kind: 'REVIEW',
    reviewId: L.r1,
    frozen: true,
    confirmedRevision: 1,
    copiedFrom: null,
    label: 'A1',
  },
  {
    id: '*',
    code: 'A',
    kind: 'REVIEW',
    reviewId: L.r2,
    frozen: false,
    confirmedRevision: 1,
    copiedFrom: L.a1,
    label: 'A1',
  },
  {
    id: '*',
    code: 'A',
    kind: 'REVIEW',
    reviewId: L.r3,
    frozen: true,
    confirmedRevision: null,
    copiedFrom: L.a1,
    label: 'A1',
  },
  {
    id: L.b3,
    code: 'B',
    kind: 'INITIAL',
    reviewId: null,
    frozen: false,
    confirmedRevision: null,
    copiedFrom: null,
    label: 'B3',
  },
  {
    id: L.b2,
    code: 'B',
    kind: 'REVIEW',
    reviewId: L.r4,
    frozen: true,
    confirmedRevision: 1,
    copiedFrom: null,
    label: 'B2',
  },
  {
    id: L.b1,
    code: 'B-v1',
    kind: 'INITIAL',
    reviewId: null,
    frozen: false,
    confirmedRevision: 1,
    copiedFrom: null,
    label: 'B1',
  },
  {
    id: '*',
    code: 'C',
    kind: 'INITIAL',
    reviewId: null,
    frozen: false,
    confirmedRevision: null,
    copiedFrom: L.c1,
    label: 'C1',
  },
  {
    id: L.c1,
    code: 'C',
    kind: 'REVIEW',
    reviewId: L.r5,
    frozen: false,
    confirmedRevision: null,
    copiedFrom: null,
    label: 'C1',
  },
];

/** 把迁移生成的新 ID 换成 '*'，便于与 EXPECTED_BASELINES 比对。 */
export function maskGeneratedIds(rows: MigratedBaseline[]): MigratedBaseline[] {
  const known = new Set<string>(Object.values(L));
  return rows.map((r) => ({ ...r, id: known.has(r.id) ? r.id : '*' }));
}
