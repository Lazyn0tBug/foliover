import crypto from 'node:crypto';
import { hashPassword } from '../../infrastructure/src/security.ts';
import { evaluateExecutionVerdict } from '../../rubric-core/src/hybrid-verdict.ts';
import { createSqliteRepositoryContext } from '../../infrastructure/src/repositories/sqlite/sqlite-repositories.ts';
import { seedTaskTrees } from './seed-task-trees.ts';
import { type DbClient, withTransaction } from './sqlite/connection.ts';
import {
  SEED_ACT1_INIT_ID,
  SEED_ACT2_DESIGN_ID,
  SEED_ACT3_PRE_ACCEPT_ID,
  SEED_ACT4_PROJ2_INIT_ID,
  SEED_PROJECT_SET1_ID,
  SEED_PROJECT_SETS,
  SEED_CONFIGS,
  SEED_DESIGN_MATERIALS,
  SEED_DICTS,
  SEED_EXEC1_INIT_ID,
  SEED_EXEC2_DESIGN_ID,
  SEED_EXPERT_GROUP_ID,
  SEED_INIT_EXPERT_SCORES,
  SEED_MOCK_MODEL_ID,
  SEED_PROJ1_ID,
  SEED_PROJ2_ID,
  SEED_REVIEWS,
  SEED_SESSIONS,
  SEED_TASKS,
  SEED_DESIGN_DISPATCH_PARAMS,
  SEED_REVIEW_DESIGN_ID,
  SEED_RUBRICS,
  SEED_SUB_ZHANG_ID,
  SEED_USERS,
  SEED_ZHANG_DESIGN_SCORE,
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
  const chenId = SEED_USERS[6].id;

  const initRubric = SEED_RUBRICS[0];
  const designRubric = SEED_RUBRICS[1];
  const initVerdict = evaluateExecutionVerdict({
    schema: initRubric.schemaJson,
    scoreCap: null,
    expertScores: SEED_INIT_EXPERT_SCORES.map((s) => s.score),
  });
  const initOverall = {
    ...initVerdict,
    outcome: initVerdict.passed ? 'PASSED' : 'FAILED',
  };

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
      `INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, job_grade, account_kind, is_leader, is_biz_admin, is_expert, status, must_change_pwd)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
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
        u.accountKind,
        u.isLeader ? 1 : 0,
        u.isBizAdmin ? 1 : 0,
        u.isExpert ? 1 : 0,
        credentialPolicy.mustChangePwd ? 1 : 0,
      );
    }

    db.prepare(
      `INSERT INTO expert_group (id, name, description, is_active, created_by)
       VALUES (?, '默认评审专家组', '系统预置的默认专家组，包含全部预置专家。', 1, ?)`,
    ).run(SEED_EXPERT_GROUP_ID, pmoId);
    const insGroupMember = db.prepare(
      `INSERT INTO expert_group_member (group_id, user_id, sort_order) VALUES (?, ?, ?)`,
    );
    SEED_USERS.filter((u) => u.isExpert).forEach((u, idx) =>
      insGroupMember.run(SEED_EXPERT_GROUP_ID, u.id, idx + 1),
    );

    db.prepare(
      `INSERT INTO ai_model_config
        (id, display_name, provider_type, capability_type, priority, base_url, api_key_encrypted, api_key_mask, model_name, is_active, last_tested_at, last_test_status, last_test_latency_ms, created_by)
       VALUES (?, ?, 'OPENAI_COMPATIBLE', 'CHAT', 1, 'mock://local-rubric-copilot', 'mock', 'mock-****local', 'foliover-copilot-local', 1, datetime('now'), 'OK', 4, ?)`,
    ).run(SEED_MOCK_MODEL_ID, '内网离线 Mock 模型（内置编译助手）', adminId);

    // 评分模型与初始基线（已确认）；评审基线在评审之后写入
    const insRubric = db.prepare(
      `INSERT INTO rubric (id, code, name, created_by) VALUES (?, ?, ?, ?)`,
    );
    const insBaseline = db.prepare(
      `INSERT INTO rubric_baseline
        (id, rubric_id, kind, review_id, frozen_at, revision, confirmed_by, confirmed_at, confirmed_revision,
         copied_from_baseline_id, source_type, source_meta_json, schema_json, sop_markdown, created_by)
       VALUES (?, ?, ?, ?, ?, 1, ?, datetime('now'), 1, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of SEED_RUBRICS) {
      insRubric.run(r.rubricId, r.code, r.name, pmoId);
      insBaseline.run(
        r.initialBaselineId,
        r.rubricId,
        'INITIAL',
        null,
        null,
        pmoId,
        null,
        r.sourceType,
        JSON.stringify(r.sourceMetaJson),
        JSON.stringify(r.schemaJson),
        r.sopMarkdown,
        pmoId,
      );
    }

    // 评审种类即评审类的任务模板，随迁移写入
    const insReview = db.prepare(
      `INSERT INTO review (id, review_code, title, kind_code, stage_code, materials_json, status, created_by)
       VALUES (?, ?, ?, ?, ?, '[]', ?, ?)`,
    );
    for (const r of SEED_REVIEWS) {
      insReview.run(r.id, r.reviewCode, r.title, r.kindCode, r.stageCode, r.status, pmoId);
      // 评审基线复制自初始基线；已开评的评审基线已冻结且已确认，筹备中的为临时基线、未确认
      const rubric = SEED_RUBRICS.find((x) => x.reviewBaselineId === r.baselineId)!;
      const started = r.status !== 'PLANNING';
      db.prepare(
        `INSERT INTO rubric_baseline
          (id, rubric_id, kind, review_id, frozen_at, revision, confirmed_by, confirmed_at, confirmed_revision,
           copied_from_baseline_id, source_type, source_meta_json, schema_json, sop_markdown, created_by)
         VALUES (?, ?, 'REVIEW', ?, ${started ? "datetime('now')" : 'NULL'}, 1, ?, ${started ? "datetime('now')" : 'NULL'}, ?, ?, 'CLONE', ?, ?, ?, ?)`,
      ).run(
        rubric.reviewBaselineId,
        rubric.rubricId,
        r.id,
        started ? pmoId : null,
        started ? 1 : null,
        rubric.initialBaselineId,
        JSON.stringify({
          ...rubric.sourceMetaJson,
          copiedFromBaselineId: rubric.initialBaselineId,
          copiedFromKind: 'INITIAL',
        }),
        JSON.stringify(rubric.schemaJson),
        rubric.sopMarkdown,
        pmoId,
      );
    }

    const insProjectSet = db.prepare(
      `INSERT INTO project_set (id, code, name, description, sort_order) VALUES (?, ?, ?, ?, ?)`,
    );
    for (const b of SEED_PROJECT_SETS) {
      insProjectSet.run(b.id, b.code, b.name, b.description, b.sortOrder);
    }

    // Project 1: PRJ-2026-001 (in DAILY stage, 1 PASSED + 1 IN_PROGRESS + 1 PENDING soft-dependent)
    db.prepare(
      `INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, visibility_scope, project_set_id)
       VALUES (?, 'PRJ-2026-001', '智能制造数字孪生工厂底座平台', '覆盖产线设备实时建模、异常预警与工艺仿真，当前处于日常管理环节的系统设计混合评审。', 'DEPT_RD', 'IND_MFG', ?, 'PUBLIC_INTERNAL', ?)`,
    ).run(SEED_PROJ1_ID, chenId, SEED_PROJECT_SET1_ID);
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
      `INSERT INTO review_activity_spec (activity_id, rubric_baseline_id) VALUES (?, ?)`,
    ).run(SEED_ACT1_INIT_ID, initRubric.reviewBaselineId);
    db.prepare(
      `INSERT INTO review_execution
        (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_baseline_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, submitted_expert_count, total_score, final_score, is_capped, overall_score_json, summary_comment, completed_by, completed_at, created_by)
       VALUES (?, ?, NULL, 1, 1, 'COMPLETED', 'PASSED', 0, ?, ?, ?, ?, NULL, 2, ?, ?, 0, ?, '立项目标明确，通过立项评审。', ?, datetime('now', '-2 days'), ?)`,
    ).run(
      SEED_EXEC1_INIT_ID,
      SEED_ACT1_INIT_ID,
      initRubric.reviewBaselineId,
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
      initOverall.totalScore,
      initOverall.finalScore,
      JSON.stringify(initOverall),
      pmoId,
      pmoId,
    );
    // 立项评审的两位专家与他们的评分（打分记录表据此展示）
    for (const s of SEED_INIT_EXPERT_SCORES) {
      const expertId = SEED_USERS[s.expertIndex].id;
      db.prepare(
        `INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by, assigned_at)
         VALUES (?, ?, ?, 'MANUAL', 'ASSIGNED', ?, datetime('now', '-4 days'))`,
      ).run(crypto.randomUUID(), SEED_EXEC1_INIT_ID, expertId, pmoId);
      db.prepare(
        `INSERT INTO review_submission (id, execution_id, expert_id, score_json, overall_comment, submitted_at)
         VALUES (?, ?, ?, ?, ?, datetime('now', '-3 days'))`,
      ).run(
        s.submissionId,
        SEED_EXEC1_INIT_ID,
        expertId,
        JSON.stringify(s.score),
        s.score.overallComment,
      );
    }

    // 立项评审这一次已按评分结果确认，并登记立项确认（已立项，进入日常管理）
    db.prepare(
      `INSERT INTO confirmation (id, kind, target_type, target_id, project_id, result, basis, note, registered_by, registered_at)
       VALUES (?, 'REVIEW_RESULT', 'REVIEW_ROUND', ?, ?, 'PASSED', 'SCORE_RESULT', NULL, ?, datetime('now', '-2 days'))`,
    ).run(crypto.randomUUID(), SEED_EXEC1_INIT_ID, SEED_PROJ1_ID, pmoId);
    db.prepare(
      `INSERT INTO confirmation (id, kind, target_type, target_id, project_id, result, basis, note, registered_by, registered_at)
       VALUES (?, 'INITIATION_CONFIRMATION', 'PROJECT', ?, ?, 'INITIATED', 'MIGRATED', '种子数据：已完成立项确认', ?, datetime('now', '-2 days'))`,
    ).run(crypto.randomUUID(), SEED_PROJ1_ID, SEED_PROJ1_ID, pmoId);

    // Activity 2: 设计评审 IN_PROGRESS（混合评分模型；张已提交，李未提交）
    db.prepare(
      `INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, current_execution_id, created_by)
       VALUES (?, ?, 'REVIEW', 'DAILY', '日常管理', 2, '总体架构与安全门禁混合评审', '同时检验架构设计分值与安全通过项（全票）。', 1, NULL, ?, 'IN_PROGRESS', ?, ?)`,
    ).run(
      SEED_ACT2_DESIGN_ID,
      SEED_PROJ1_ID,
      JSON.stringify(SEED_DESIGN_MATERIALS),
      SEED_EXEC2_DESIGN_ID,
      pmoId,
    );
    db.prepare(
      `INSERT INTO review_activity_spec (activity_id, rubric_baseline_id) VALUES (?, ?)`,
    ).run(SEED_ACT2_DESIGN_ID, designRubric.reviewBaselineId);
    db.prepare(
      `INSERT INTO review_execution
        (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_baseline_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, created_by)
       VALUES (?, ?, NULL, 1, 1, 'SCORING', NULL, 0, ?, ?, ?, ?, NULL, ?)`,
    ).run(
      SEED_EXEC2_DESIGN_ID,
      SEED_ACT2_DESIGN_ID,
      designRubric.reviewBaselineId,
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

    // 张专家已提交设计评审评分，李专家尚未提交（不设草稿）
    db.prepare(
      `INSERT INTO review_submission (id, execution_id, expert_id, score_json, overall_comment, submitted_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`,
    ).run(
      SEED_SUB_ZHANG_ID,
      SEED_EXEC2_DESIGN_ID,
      zhangId,
      JSON.stringify(SEED_ZHANG_DESIGN_SCORE),
      SEED_ZHANG_DESIGN_SCORE.overallComment,
    );

    // Activity 3: 初验准出（依赖设计评审通过，demonstrates soft explicit dependency）
    db.prepare(
      `INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, created_by)
       VALUES (?, ?, 'REVIEW', 'INITIAL_ACCEPTANCE', '初验', 3, '上线初验红线门禁评审', '依赖系统设计评审通过后发起上线准入核查。', 1, ?, '[]', 'PENDING', ?)`,
    ).run(SEED_ACT3_PRE_ACCEPT_ID, SEED_PROJ1_ID, SEED_ACT2_DESIGN_ID, pmoId);
    db.prepare(
      `INSERT INTO review_activity_spec (activity_id, rubric_baseline_id) VALUES (?, ?)`,
    ).run(SEED_ACT3_PRE_ACCEPT_ID, SEED_RUBRICS[2].reviewBaselineId);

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
      `INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, visibility_scope, project_set_id)
       VALUES (?, 'PRJ-2026-002', '新一代核心账务分布式改造项目', '面向金融核心业务的高可靠账务改造，待发起立项评审。', 'DEPT_RD', 'IND_FIN', ?, 'PUBLIC_INTERNAL', ?)`,
    ).run(SEED_PROJ2_ID, chenId, SEED_PROJECT_SET1_ID);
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
      `INSERT INTO review_activity_spec (activity_id, rubric_baseline_id) VALUES (?, ?)`,
    ).run(SEED_ACT4_PROJ2_INIT_ID, initRubric.reviewBaselineId);

    const linkItem = db.prepare(`UPDATE activity SET review_id = ? WHERE id = ?`);
    for (const r of SEED_REVIEWS) {
      for (const activityId of r.activityIds) linkItem.run(r.id, activityId);
    }

    // 评审会与日程：开评过的日程记上那一次与实际开评时间。
    const insSession = db.prepare(
      `INSERT INTO review_session (id, review_id, seq, title, scheduled_at, mode, location, note, notice_sent_at, notice_stale, created_by, created_at, updated_at)
       VALUES (?, ?, 1, ?, datetime('now', ?), ?, ?, NULL, datetime('now', ?), 0, ?, datetime('now', ?), datetime('now', ?))`,
    );
    const insSessionItem = db.prepare(
      `INSERT INTO review_session_item (id, session_id, activity_id, planned_at, execution_id, started_at, created_by, created_at)
       VALUES (?, ?, ?, datetime('now', ?), ?, CASE WHEN ? IS NULL THEN NULL ELSE datetime('now', ?) END, ?, datetime('now', ?))`,
    );
    const days = (n: number) => `${-n} days`;
    for (const s of SEED_SESSIONS) {
      insSession.run(
        s.id,
        s.reviewId,
        s.title,
        days(s.daysAgo),
        s.mode,
        s.location,
        days(s.daysAgo + 2),
        pmoId,
        days(s.daysAgo + 3),
        days(s.daysAgo + 2),
      );
      for (const i of s.items) {
        insSessionItem.run(
          i.id,
          s.id,
          i.activityId,
          days(i.daysAgo),
          i.executionId,
          i.executionId,
          days(i.daysAgo),
          pmoId,
          days(s.daysAgo + 3),
        );
      }
    }

    // 评审任务（专家的待评项目来自任务）。
    db.prepare(`UPDATE review SET dispatch_params_json = ? WHERE id = ?`).run(
      JSON.stringify(SEED_DESIGN_DISPATCH_PARAMS),
      SEED_REVIEW_DESIGN_ID,
    );
    const insTask = db.prepare(
      `INSERT INTO review_assignment (id, task_type, title, assignee_id, assignee_role, source_type, source_id, status, created_by)
       VALUES (?, 'REVIEW', ?, ?, 'EXPERT', 'REVIEW', ?, 'OPEN', ?)`,
    );
    const insTaskProject = db.prepare(
      `INSERT INTO review_assignment_project (task_id, project_id, sort_order) VALUES (?, ?, ?)`,
    );
    for (const t of SEED_TASKS) {
      insTask.run(t.id, t.title, SEED_USERS[t.assigneeIndex]!.id, t.reviewId, pmoId);
      t.projectIds.forEach((projectId, i) => insTaskProject.run(t.id, projectId, i));
    }
  });

  const repos = createSqliteRepositoryContext(db);
  await repos.runInTx((tx) =>
    seedTaskTrees(
      tx,
      SEED_PROJECT_SETS.map((b) => b.id),
      pmoId,
    ),
  );
}
