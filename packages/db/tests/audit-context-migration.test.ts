import { describe, expect, test } from 'bun:test';
import { DatabaseSync } from 'node:sqlite';
import { seedDatabase } from '../src/seed.ts';
import { loadSqliteMigrations, runMigrations } from '../src/sqlite/migrate.ts';
import { createAuditTraceRepositories } from '../../infrastructure/src/repositories/sqlite/audit-traces.ts';

describe('0032 审计归属上下文迁移与自动补全', () => {
  test('从 0031 升级至 0032 时按实体回填历史审计归属并重建防篡改触发器', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    runMigrations(
      db,
      loadSqliteMigrations().filter((m) => m.version <= 31),
    );

    // 准备最小业务实体（项目集、项目、任务、评审、评审项、执行轮次）
    db.exec(`
      INSERT INTO sys_user (id, username, display_name, password_hash, dept_code, industry_code, status, account_kind, is_biz_admin, is_leader, is_expert)
      VALUES ('u1', 'pmo', 'PMO', 'hash', 'D1', 'I1', 'ACTIVE', 'PERSON', 1, 0, 0);
      INSERT INTO project_set (id, code, name, sort_order) VALUES ('ps1', 'PS-2026', '2026 项目集', 1);
      INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id, project_set_id)
      VALUES ('p1', 'P-001', '项目甲', 'D1', 'I1', 'u1', 'ps1');
      INSERT INTO task (id, project_set_id, template_code, name, task_kind, sort_order, is_required)
      VALUES ('t1', 'ps1', 'INIT_REVIEW', '立项评审', 'REVIEW', 1, 1);
      INSERT INTO review (id, review_code, title, kind_code, stage_code, task_id, status, created_by)
      VALUES ('r1', 'RV-2026-001', '立项评审', 'INIT_REVIEW', 'INITIATION', 't1', 'IN_PROGRESS', 'u1');
      INSERT INTO review_item (id, project_id, task_id, review_id, status, created_by)
      VALUES ('ri1', 'p1', 't1', 'r1', 'IN_PROGRESS', 'u1');
      INSERT INTO review_execution (id, review_item_id, sequence_no, depth, lifecycle_status, rubric_snapshot_json, sop_snapshot, created_by)
      VALUES ('ex1', 'ri1', 1, 1, 'SCORING', '{}', '', 'u1');
    `);

    // 写入 0031 结构的历史审计日志
    const ins = db.prepare(
      `INSERT INTO business_audit_log (trace_id, actor_id, actor_role, action, target_type, target_id, diff_snapshot)
       VALUES (?, 'u1', 'BIZ_ADMIN', ?, ?, ?, ?)`,
    );
    ins.run('tr-1', 'PROJECT_SET_CREATED', 'PROJECT_SET', 'ps1', '{}');
    ins.run('tr-2', 'PROJECT_CREATED', 'PROJECT', 'p1', '{}');
    ins.run('tr-3', 'PROJECT_SET_TASK_ADDED', 'PROJECT_SET_TASK', 't1', '{}');
    ins.run('tr-4', 'REVIEW_STARTED', 'REVIEW', 'r1', '{}');
    ins.run('tr-5', 'EXECUTION_STARTED', 'REVIEW_EXECUTION', 'ex1', '{}');
    ins.run('tr-6', 'TASK_ITEM_COMPLETED', 'TASK_ITEM', 't1:p1', '{}');
    ins.run('tr-7', 'SYS_CONFIG_UPDATED', 'SYS_CONFIG', 'k1', '{}');

    runMigrations(db);

    const rows = db
      .prepare(
        `SELECT trace_id, project_set_id, project_id FROM business_audit_log ORDER BY id ASC`,
      )
      .all() as Array<{
      trace_id: string;
      project_set_id: string | null;
      project_id: string | null;
    }>;

    expect(rows).toEqual([
      { trace_id: 'tr-1', project_set_id: 'ps1', project_id: null },
      { trace_id: 'tr-2', project_set_id: 'ps1', project_id: 'p1' },
      { trace_id: 'tr-3', project_set_id: 'ps1', project_id: null },
      { trace_id: 'tr-4', project_set_id: 'ps1', project_id: null },
      { trace_id: 'tr-5', project_set_id: 'ps1', project_id: 'p1' },
      { trace_id: 'tr-6', project_set_id: 'ps1', project_id: 'p1' },
      { trace_id: 'tr-7', project_set_id: null, project_id: null },
    ]);

    // 不可篡改触发器已重建
    expect(() =>
      db.exec(`UPDATE business_audit_log SET reason = 'tamper' WHERE trace_id = 'tr-1'`),
    ).toThrow(/append-only/);
  });

  test('recordAuditLog 零 SQL 提取坐标，listAuditLogs 支持多粒度与游标过滤', async () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    runMigrations(db);
    await seedDatabase(db);

    const { audit } = createAuditTraceRepositories(db);
    const project = db.prepare(`SELECT id, project_set_id FROM project LIMIT 1`).get() as {
      id: string;
      project_set_id: string;
    };
    const review = db.prepare(`SELECT id FROM review LIMIT 1`).get() as { id: string };

    await audit.recordAuditLog({
      traceId: 'auto-1',
      actorRole: 'BIZ_ADMIN',
      action: 'PROJECT_UPDATED',
      targetType: 'PROJECT',
      targetId: project.id,
      projectSetId: project.project_set_id,
      diffSnapshot: {},
    });
    await audit.recordAuditLog({
      traceId: 'auto-2',
      actorRole: 'BIZ_ADMIN',
      action: 'REVIEW_UPDATED',
      targetType: 'REVIEW',
      targetId: review.id,
      projectSetId: project.project_set_id,
      diffSnapshot: {},
    });
    await audit.recordAuditLog({
      traceId: 'auto-3',
      actorRole: 'BIZ_ADMIN',
      action: 'TASK_ITEM_COMPLETED',
      targetType: 'TASK_ITEM',
      targetId: `task-coord-1:${project.id}`,
      fact: { public: { projectSetId: project.project_set_id } },
      diffSnapshot: {},
    });

    const byProject = await audit.listAuditLogs({
      projectId: project.id,
      page: 1,
      pageSize: 20,
    });
    expect(byProject.items.some((r) => r.traceId === 'auto-1')).toBe(true);
    expect(byProject.items.some((r) => r.traceId === 'auto-3' && r.taskId === 'task-coord-1')).toBe(
      true,
    );
    expect(byProject.items.every((r) => r.projectId === project.id)).toBe(true);

    const byProjectSet = await audit.listAuditLogs({
      projectSetId: project.project_set_id,
      page: 1,
      pageSize: 50,
    });
    expect(byProjectSet.items.some((r) => r.traceId === 'auto-2')).toBe(true);
    expect(byProjectSet.items.every((r) => r.projectSetId === project.project_set_id)).toBe(true);

    const emptyScope = await audit.listAuditLogs({
      projectIds: [],
      page: 1,
      pageSize: 20,
    });
    expect(emptyScope).toEqual({ items: [], total: 0 });

    // 验证 E1：recordAuditLog 返回自增事件 ID、保存本体坐标与 { public, sensitive } 结构，种子含同源通知
    const evtId = await audit.recordAuditLog({
      traceId: 'e1-fact-1',
      actorRole: 'BIZ_ADMIN',
      action: 'REVIEW_CONFIRMED',
      targetType: 'REVIEW',
      targetId: review.id,
      ontologyAction: 'confirmReview',
      objectType: 'ReviewRound',
      projectSetId: project.project_set_id,
      projectId: project.id,
      fact: {
        public: { stageCode: 'INITIATION' },
        sensitive: { result: 'PASSED', finalScore: 91 },
      },
    });
    expect(evtId).toBeGreaterThan(0);
    const loaded = (await audit.listAuditLogs({ projectId: project.id, page: 1, pageSize: 5 }))
      .items;
    const found = loaded.find((x) => x.id === evtId);
    expect(found?.ontologyAction).toBe('confirmReview');
    expect(found?.objectType).toBe('ReviewRound');
    expect(found?.fact).toEqual({
      public: { stageCode: 'INITIATION' },
      sensitive: { result: 'PASSED', finalScore: 91 },
    });

    const linkedNotif = db
      .prepare(`SELECT event_id FROM sys_notification WHERE event_id IS NOT NULL LIMIT 1`)
      .get() as { event_id: number } | undefined;
    expect(linkedNotif?.event_id).toBeGreaterThan(0);
  });
});
