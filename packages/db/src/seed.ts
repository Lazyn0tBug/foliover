import crypto from 'node:crypto';
import { hashPassword } from '../../infrastructure/src/security.ts';
import { evaluateExecutionVerdict } from '../../rubric-core/src/hybrid-verdict.ts';
import { type DbClient, withTransaction } from './schema.ts';
import {
  SEED_ACT1_INIT_ID,
  SEED_ACT2_DESIGN_ID,
  SEED_ACT3_PRE_ACCEPT_ID,
  SEED_ACT4_PROJ2_INIT_ID,
  SEED_BATCH1_ID,
  SEED_BATCHES,
  SEED_CONFIGS,
  SEED_DESIGN_MATERIALS,
  SEED_DICTS,
  SEED_EXEC1_INIT_ID,
  SEED_EXEC2_DESIGN_ID,
  SEED_MOCK_MODEL_ID,
  SEED_PROJ1_ID,
  SEED_PROJ2_ID,
  SEED_REVIEW_KINDS,
  SEED_REVIEWS,
  SEED_TASKS,
  SEED_DESIGN_DISPATCH_PARAMS,
  SEED_REVIEW_DESIGN_ID,
  SEED_RUBRICS,
  SEED_STAGES,
  SEED_SUB_ZHANG_ID,
  SEED_USERS,
  SEED_ZHANG_DESIGN_RESPONSES,
  resolveSeedCredentialPolicy,
} from './seed-data.ts';

export async function seedDatabase(db: DbClient): Promise<void> {
  const existingUsers = db.prepare('SELECT COUNT(*) AS cnt FROM sys_user').get() as { cnt: number };
  if (existingUsers.cnt > 0) {
    return;
  }

  const credentialPolicy = resolveSeedCredentialPolicy();
  const defaultPwdHash = await hashPassword(credentialPolicy.password);
  const pmoId = SEED_USERS[1].id;
  const adminId = SEED_USERS[0].id;
  const zhangId = SEED_USERS[2].id;
  const liId = SEED_USERS[3].id;
  const wangId = SEED_USERS[4].id;
  const chenId = SEED_USERS[6].id;

  const initRubric = SEED_RUBRICS[0];
  const designRubric = SEED_RUBRICS[1];
  const initVerdict = evaluateExecutionVerdict({
    schema: initRubric.schemaJson,
    retryPolicy: initRubric.schemaJson.defaultRetryPolicy,
    depth: 1,
    activeAttemptCap: 100,
    submissions: [
      {
        expertId: zhangId,
        responses: {
          items: [
            { itemId: 'init_val_01', scoreValue: 23, comment: '' },
            { itemId: 'init_val_02', scoreValue: 13.5, comment: '' },
            { itemId: 'init_tech_01', scoreValue: 32, comment: '' },
            { itemId: 'init_del_01', scoreValue: 22.5, comment: '' },
          ],
        },
        overallComment: '立项目标明确，投入产出合理。',
      },
      {
        expertId: wangId,
        responses: {
          items: [
            { itemId: 'init_val_01', scoreValue: 22, comment: '' },
            { itemId: 'init_val_02', scoreValue: 14, comment: '' },
            { itemId: 'init_tech_01', scoreValue: 31, comment: '' },
            { itemId: 'init_del_01', scoreValue: 22, comment: '' },
          ],
        },
        overallComment: '同意立项。',
      },
    ],
  });

  withTransaction(db, () => {
    const insDict = db.prepare(
      `INSERT OR IGNORE INTO sys_dict (id, dict_type, dict_code, dict_label, sort_order) VALUES (?, ?, ?, ?, ?)`,
    );
    for (const [type, code, label, order] of SEED_DICTS) {
      insDict.run(crypto.randomUUID(), type, code, label, order);
    }

    const insCfg = db.prepare(
      `INSERT OR IGNORE INTO sys_config (config_key, config_value, description) VALUES (?, ?, ?)`,
    );
    for (const [k, v, d] of SEED_CONFIGS) {
      insCfg.run(k, JSON.stringify(v), d);
    }

    const insUser = db.prepare(
      `INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, job_grade, is_expert, platform_role, status, must_change_pwd)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
    );
    for (const u of SEED_USERS) {
      insUser.run(
        u.id,
        u.username,
        defaultPwdHash,
        u.displayName,
        u.empNo,
        u.deptCode,
        u.industryCode,
        u.jobGrade,
        u.isExpert ? 1 : 0,
        u.role,
        credentialPolicy.mustChangePwd ? 1 : 0,
      );
    }

    db.prepare(
      `INSERT INTO ai_model_config
        (id, display_name, provider_type, capability_type, priority, base_url, api_key_encrypted, api_key_mask, model_name, is_active, last_tested_at, last_test_status, last_test_latency_ms, created_by)
       VALUES (?, ?, 'OPENAI_COMPATIBLE', 'CHAT', 1, 'mock://local-rubric-copilot', 'mock', 'mock-****local', 'foliover-copilot-local', 1, datetime('now'), 'OK', 4, ?)`,
    ).run(SEED_MOCK_MODEL_ID, '内网离线 Mock 模型（内置编译助手）', adminId);

    const insStage = db.prepare(
      `INSERT INTO stage_definition (stage_code, name, sort_order, is_active, revision, project_status_label, updated_by) VALUES (?, ?, ?, 1, 1, ?, ?)`,
    );
    for (const st of SEED_STAGES) {
      insStage.run(st.stageCode, st.name, st.sortOrder, st.projectStatusLabel, pmoId);
    }

    const insRubric = db.prepare(
      `INSERT INTO rubric
        (id, code, name, version, status, source_type, source_meta_json, revision, schema_json, sop_markdown, created_by, published_by, published_at)
       VALUES (?, ?, ?, ?, 'PUBLISHED', ?, ?, 1, ?, ?, ?, ?, datetime('now'))`,
    );
    for (const r of SEED_RUBRICS) {
      insRubric.run(
        r.id,
        r.code,
        r.name,
        r.version,
        r.sourceType,
        JSON.stringify(r.sourceMetaJson),
        JSON.stringify(r.schemaJson),
        r.sopMarkdown,
        pmoId,
        pmoId,
      );
    }

    const insKind = db.prepare(
      `INSERT INTO review_kind (kind_code, name, stage_code, default_rubric_id, default_retry_policy_json, allow_late_join, sort_order, is_active, revision, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?)`,
    );
    for (const k of SEED_REVIEW_KINDS) {
      insKind.run(
        k.kindCode,
        k.name,
        k.stageCode,
        k.defaultRubricId,
        JSON.stringify(k.defaultRetryPolicy),
        k.allowLateJoin ? 1 : 0,
        k.sortOrder,
        pmoId,
      );
    }

    const insReview = db.prepare(
      `INSERT INTO review (id, review_code, title, kind_code, stage_code, rubric_id, retry_policy_json, materials_json, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
    );
    for (const r of SEED_REVIEWS) {
      insReview.run(
        r.id,
        r.reviewCode,
        r.title,
        r.kindCode,
        r.stageCode,
        r.rubricId,
        JSON.stringify(r.retryPolicy),
        r.status,
        pmoId,
      );
    }

    const insBatch = db.prepare(
      `INSERT INTO project_batch (id, batch_code, name, description, sort_order) VALUES (?, ?, ?, ?, ?)`,
    );
    for (const b of SEED_BATCHES) {
      insBatch.run(b.id, b.batchCode, b.name, b.description, b.sortOrder);
    }

    // Project 1: PRJ-2026-001 (in DESIGN stage, 1 PASSED + 1 IN_PROGRESS + 1 PENDING soft-dependent)
    db.prepare(
      `INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, current_stage_code, visibility_scope, batch_id)
       VALUES (?, 'PRJ-2026-001', '智能制造数字孪生工厂底座平台', '覆盖产线设备实时建模、异常预警与工艺仿真，当前处于系统设计混合评审阶段。', 'DEPT_RD', 'IND_MFG', ?, 'DESIGN', 'PUBLIC_INTERNAL', ?)`,
    ).run(SEED_PROJ1_ID, chenId, SEED_BATCH1_ID);
    db.prepare(
      `INSERT INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, 'OWNER')`,
    ).run(crypto.randomUUID(), SEED_PROJ1_ID, chenId);

    // Activity 1: 立项评审 PASSED
    db.prepare(
      `INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, current_execution_id, created_by)
       VALUES (?, ?, 'REVIEW', 'INITIATION', '立项', 1, '立项可行性评审', '评估业务痛点、技术路线与预算投入合理性。', 1, NULL, ?, 'PASSED', ?, ?)`,
    ).run(
      SEED_ACT1_INIT_ID,
      SEED_PROJ1_ID,
      JSON.stringify([
        {
          id: 'mat_init_01',
          title: '立项商业计划书（线下审阅版）',
          isOnline: false,
          versionTag: 'v1.0',
        },
      ]),
      SEED_EXEC1_INIT_ID,
      pmoId,
    );
    db.prepare(
      `INSERT INTO review_activity_spec (activity_id, rubric_id, allow_retry, max_attempts, retry_score_caps_json)
       VALUES (?, ?, 1, 2, '[100, 90]')`,
    ).run(SEED_ACT1_INIT_ID, initRubric.id);
    db.prepare(
      `INSERT INTO review_execution
        (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, submitted_expert_count, avg_score, final_score, is_capped, result_summary_json, summary_comment, completed_by, completed_at, created_by)
       VALUES (?, ?, NULL, 1, 1, 'COMPLETED', 'PASSED', 0, ?, ?, ?, ?, 100, 2, ?, ?, 0, ?, '立项目标明确，通过立项评审。', ?, datetime('now', '-2 days'), ?)`,
    ).run(
      SEED_EXEC1_INIT_ID,
      SEED_ACT1_INIT_ID,
      initRubric.id,
      JSON.stringify(initRubric.schemaJson),
      initRubric.sopMarkdown,
      JSON.stringify([
        {
          id: 'mat_init_01',
          title: '立项商业计划书（线下审阅版）',
          isOnline: false,
          versionTag: 'v1.0',
        },
      ]),
      initVerdict.normalizedScore,
      initVerdict.finalScore,
      JSON.stringify(initVerdict),
      pmoId,
      pmoId,
    );

    // Activity 2: 设计评审 IN_PROGRESS (hybrid rubric; zhang_arch SUBMITTED, li_sec DRAFT)
    db.prepare(
      `INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, current_execution_id, created_by)
       VALUES (?, ?, 'REVIEW', 'DESIGN', '设计', 2, '总体架构与安全门禁混合评审', '同时检验架构设计分值、安全一票否决及 P99 性能阈值。', 1, NULL, ?, 'IN_PROGRESS', ?, ?)`,
    ).run(
      SEED_ACT2_DESIGN_ID,
      SEED_PROJ1_ID,
      JSON.stringify(SEED_DESIGN_MATERIALS),
      SEED_EXEC2_DESIGN_ID,
      pmoId,
    );
    db.prepare(
      `INSERT INTO review_activity_spec (activity_id, rubric_id, allow_retry, max_attempts, retry_score_caps_json)
       VALUES (?, ?, 1, 3, '[100, 90, 85]')`,
    ).run(SEED_ACT2_DESIGN_ID, designRubric.id);
    db.prepare(
      `INSERT INTO review_execution
        (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, created_by)
       VALUES (?, ?, NULL, 1, 1, 'SCORING', NULL, 0, ?, ?, ?, ?, 100, ?)`,
    ).run(
      SEED_EXEC2_DESIGN_ID,
      SEED_ACT2_DESIGN_ID,
      designRubric.id,
      JSON.stringify(designRubric.schemaJson),
      designRubric.sopMarkdown,
      JSON.stringify(SEED_DESIGN_MATERIALS),
      pmoId,
    );

    db.prepare(
      `INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
       VALUES (?, ?, ?, 'TASK', 'ASSIGNED', ?)`,
    ).run(crypto.randomUUID(), SEED_EXEC2_DESIGN_ID, zhangId, pmoId);
    db.prepare(
      `INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
       VALUES (?, ?, ?, 'TASK', 'ASSIGNED', ?)`,
    ).run(crypto.randomUUID(), SEED_EXEC2_DESIGN_ID, liId, pmoId);

    db.prepare(
      `INSERT INTO review_submission (id, execution_id, expert_id, status, responses_json, computed_total_score, overall_comment, submitted_at)
       VALUES (?, ?, ?, 'SUBMITTED', ?, 88.5, '总体架构清晰、安全红线合规，建议补充设备接入限流预案。', datetime('now'))`,
    ).run(
      SEED_SUB_ZHANG_ID,
      SEED_EXEC2_DESIGN_ID,
      zhangId,
      JSON.stringify(SEED_ZHANG_DESIGN_RESPONSES),
    );

    const insSubItem = db.prepare(
      `INSERT INTO review_submission_item (id, submission_id, execution_id, item_id, item_type, category_tag, score_value, bool_value, metric_value, comment)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const metaMap = new Map(
      designRubric.schemaJson.dimensions.flatMap((d) =>
        d.items.map((it) => [it.itemId, it] as const),
      ),
    );
    for (const r of SEED_ZHANG_DESIGN_RESPONSES.items) {
      const meta = metaMap.get(r.itemId)!;
      insSubItem.run(
        crypto.randomUUID(),
        SEED_SUB_ZHANG_ID,
        SEED_EXEC2_DESIGN_ID,
        r.itemId,
        meta.itemType,
        meta.categoryTag ?? null,
        r.scoreValue ?? null,
        typeof r.passedValue === 'boolean' ? (r.passedValue ? 1 : 0) : null,
        r.metricValue ?? null,
        r.comment,
      );
    }

    // Activity 3: 初验准出（依赖设计评审通过，demonstrates soft explicit dependency）
    db.prepare(
      `INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, created_by)
       VALUES (?, ?, 'REVIEW', 'PRE_ACCEPTANCE', '初验', 4, '上线初验红线门禁评审', '依赖系统设计评审通过后发起上线准入核查。', 1, ?, '[]', 'PENDING', ?)`,
    ).run(SEED_ACT3_PRE_ACCEPT_ID, SEED_PROJ1_ID, SEED_ACT2_DESIGN_ID, pmoId);
    db.prepare(
      `INSERT INTO review_activity_spec (activity_id, rubric_id, allow_retry, max_attempts, retry_score_caps_json)
       VALUES (?, ?, 1, NULL, '[]')`,
    ).run(SEED_ACT3_PRE_ACCEPT_ID, SEED_RUBRICS[2].id);

    // Notification for li_sec
    db.prepare(
      `INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id)
       VALUES (?, ?, 'TODO_SCORE', '待打分：智能制造数字孪生工厂底座平台 · 总体架构与安全门禁混合评审', '您已被分配为第 1 次执行的评审专家，请查收线下/线上材料并完成打分。', ?, ?)`,
    ).run(
      crypto.randomUUID(),
      liId,
      `/executions/${SEED_EXEC2_DESIGN_ID}/score`,
      SEED_EXEC2_DESIGN_ID,
    );

    // Project 2: PRJ-2026-002
    db.prepare(
      `INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, current_stage_code, visibility_scope, batch_id)
       VALUES (?, 'PRJ-2026-002', '新一代核心账务分布式改造项目', '面向金融核心业务的高可靠账务改造，待发起立项评审。', 'DEPT_RD', 'IND_FIN', ?, 'INITIATION', 'PUBLIC_INTERNAL', ?)`,
    ).run(SEED_PROJ2_ID, chenId, SEED_BATCH1_ID);
    db.prepare(
      `INSERT INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, 'OWNER')`,
    ).run(crypto.randomUUID(), SEED_PROJ2_ID, chenId);
    db.prepare(
      `INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, created_by)
       VALUES (?, ?, 'REVIEW', 'INITIATION', '立项', 1, '金融核心改造立项评审', '评估账务一致性与灾备方案立项可行性。', 1, NULL, ?, 'PENDING', ?)`,
    ).run(
      SEED_ACT4_PROJ2_INIT_ID,
      SEED_PROJ2_ID,
      JSON.stringify([
        { id: 'mat_p2_1', title: '分布式改造立项汇报材料', isOnline: false, versionTag: 'v0.9' },
      ]),
      pmoId,
    );
    db.prepare(
      `INSERT INTO review_activity_spec (activity_id, rubric_id, allow_retry, max_attempts, retry_score_caps_json)
       VALUES (?, ?, 1, 2, '[100, 90]')`,
    ).run(SEED_ACT4_PROJ2_INIT_ID, initRubric.id);

    const linkItem = db.prepare(`UPDATE activity SET review_id = ? WHERE id = ?`);
    for (const r of SEED_REVIEWS) {
      for (const activityId of r.activityIds) linkItem.run(r.id, activityId);
    }

    // v6：评审任务（专家的待评项目来自任务）。
    db.prepare(`UPDATE review SET dispatch_params_json = ? WHERE id = ?`).run(
      JSON.stringify(SEED_DESIGN_DISPATCH_PARAMS),
      SEED_REVIEW_DESIGN_ID,
    );
    const insTask = db.prepare(
      `INSERT INTO task (id, task_type, title, assignee_id, assignee_role, source_type, source_id, status, created_by)
       VALUES (?, 'REVIEW', ?, ?, 'EXPERT', 'REVIEW', ?, 'OPEN', ?)`,
    );
    const insTaskProject = db.prepare(
      `INSERT INTO task_project (task_id, project_id, sort_order) VALUES (?, ?, ?)`,
    );
    for (const t of SEED_TASKS) {
      insTask.run(t.id, t.title, SEED_USERS[t.assigneeIndex]!.id, t.reviewId, pmoId);
      t.projectIds.forEach((projectId, i) => insTaskProject.run(t.id, projectId, i));
    }
  });
}
