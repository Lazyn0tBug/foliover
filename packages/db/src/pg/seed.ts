import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'pathe';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { createPgRepositoryContext } from '../../../infrastructure/src/repositories/pg/pg-repositories.ts';
import { seedTaskTrees } from '../seed-task-trees.ts';
import { hashPassword } from '../../../infrastructure/src/security.ts';
import { evaluateExecutionVerdict } from '../../../rubric-core/src/hybrid-verdict.ts';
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
} from '../seed-data.ts';
import { readEnv } from '../../../infrastructure/src/env.ts';

export async function seedPgDatabase(sql: Sql): Promise<{ seeded: boolean }> {
  const existing = await sql<{ cnt: number }[]>`SELECT COUNT(*)::int AS cnt FROM sys_user`;
  if ((existing[0]?.cnt ?? 0) > 0) {
    return { seeded: false };
  }

  const credentialPolicy = resolveSeedCredentialPolicy();
  const defaultPwdHash = await hashPassword(credentialPolicy.password);
  const adminId = SEED_USERS[0].id;
  const pmoId = SEED_USERS[1].id;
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

  await sql.begin(async (tx) => {
    for (const [type, code, label, order] of SEED_DICTS) {
      await tx`
        INSERT INTO sys_dict (id, dict_type, dict_code, dict_label, sort_order)
        VALUES (${crypto.randomUUID()}, ${type}, ${code}, ${label}, ${order})
        ON CONFLICT (dict_type, dict_code) DO NOTHING
      `;
    }

    for (const [k, v, d] of SEED_CONFIGS) {
      await tx`
        INSERT INTO sys_config (config_key, config_value, description)
        VALUES (${k}, ${tx.json(v as any)}, ${d})
        ON CONFLICT (config_key) DO NOTHING
      `;
    }

    for (const u of SEED_USERS) {
      await tx`
        INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, job_grade, account_kind, is_leader, is_biz_admin, is_expert, status, must_change_pwd)
        VALUES (${u.id}, ${u.username}, ${defaultPwdHash}, ${u.displayName}, ${u.empNo}, ${u.deptCode}, ${u.industryCode}, ${u.jobGrade}, ${u.accountKind}, ${u.isLeader}, ${u.isBizAdmin}, ${u.isExpert}, 'ACTIVE', ${credentialPolicy.mustChangePwd})
      `;
    }

    await tx`
      INSERT INTO expert_group (id, name, description, is_active, created_by)
      VALUES (${SEED_EXPERT_GROUP_ID}, '默认评审专家组', '系统预置的默认专家组，包含全部预置专家。', TRUE, ${pmoId})
    `;
    for (const [idx, u] of SEED_USERS.filter((u) => u.isExpert).entries()) {
      await tx`
        INSERT INTO expert_group_member (group_id, user_id, sort_order)
        VALUES (${SEED_EXPERT_GROUP_ID}, ${u.id}, ${idx + 1})
      `;
    }

    await tx`
      INSERT INTO ai_model_config
        (id, display_name, provider_type, capability_type, priority, base_url, api_key_encrypted, api_key_mask, model_name, is_active, last_tested_at, last_test_status, last_test_latency_ms, created_by)
      VALUES (${SEED_MOCK_MODEL_ID}, '内网离线 Mock 模型（内置编译助手）', 'OPENAI_COMPATIBLE', 'CHAT', 1, 'mock://local-rubric-copilot', 'mock', 'mock-****local', 'foliover-copilot-local', true, NOW(), 'OK', 4, ${adminId})
    `;

    // 评分模型与初始基线（已确认）；评审基线在评审之后写入
    for (const r of SEED_RUBRICS) {
      await tx`
        INSERT INTO rubric (id, code, name, created_by)
        VALUES (${r.rubricId}, ${r.code}, ${r.name}, ${pmoId})
      `;
      await tx`
        INSERT INTO rubric_baseline
          (id, rubric_id, kind, review_id, frozen_at, revision, confirmed_by, confirmed_at, confirmed_revision,
           copied_from_baseline_id, source_type, source_meta_json, schema_json, sop_markdown, created_by)
        VALUES (${r.initialBaselineId}, ${r.rubricId}, 'INITIAL', NULL, NULL, 1, ${pmoId}, NOW(), 1,
                NULL, ${r.sourceType}, ${tx.json(r.sourceMetaJson as any)}, ${tx.json(r.schemaJson as any)}, ${r.sopMarkdown}, ${pmoId})
      `;
    }

    // 评审种类即评审类的任务模板，随迁移写入
    for (const r of SEED_REVIEWS) {
      await tx`
        INSERT INTO review (id, review_code, title, kind_code, stage_code, materials_json, status, created_by)
        VALUES (${r.id}, ${r.reviewCode}, ${r.title}, ${r.kindCode}, ${r.stageCode}, ${tx.json([] as any)}, ${r.status}, ${pmoId})
      `;
      // 评审基线复制自初始基线；已开评的评审基线已冻结且已确认，筹备中的为临时基线、未确认
      const rubric = SEED_RUBRICS.find((x) => x.reviewBaselineId === r.baselineId)!;
      const started = r.status !== 'PLANNING';
      const sourceMeta = {
        ...rubric.sourceMetaJson,
        copiedFromBaselineId: rubric.initialBaselineId,
        copiedFromKind: 'INITIAL',
      };
      await tx`
        INSERT INTO rubric_baseline
          (id, rubric_id, kind, review_id, frozen_at, revision, confirmed_by, confirmed_at, confirmed_revision,
           copied_from_baseline_id, source_type, source_meta_json, schema_json, sop_markdown, created_by)
        VALUES (${rubric.reviewBaselineId}, ${rubric.rubricId}, 'REVIEW', ${r.id}, ${started ? new Date() : null}, 1,
                ${started ? pmoId : null}, ${started ? new Date() : null}, ${started ? 1 : null},
                ${rubric.initialBaselineId}, 'CLONE', ${tx.json(sourceMeta as any)}, ${tx.json(rubric.schemaJson as any)}, ${rubric.sopMarkdown}, ${pmoId})
      `;
    }

    for (const b of SEED_PROJECT_SETS) {
      await tx`
        INSERT INTO project_set (id, code, name, description, sort_order)
        VALUES (${b.id}, ${b.code}, ${b.name}, ${b.description}, ${b.sortOrder})
      `;
    }

    await tx`
      INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, visibility_scope, project_set_id)
      VALUES (${SEED_PROJ1_ID}, 'PRJ-2026-001', '智能制造数字孪生工厂底座平台', '覆盖产线设备实时建模、异常预警与工艺仿真，当前处于日常管理环节的系统设计混合评审。', 'DEPT_RD', 'IND_MFG', ${chenId}, 'PUBLIC_INTERNAL', ${SEED_PROJECT_SET1_ID})
    `;
    await tx`
      INSERT INTO project_member (id, project_id, user_id, project_role)
      VALUES (${crypto.randomUUID()}, ${SEED_PROJ1_ID}, ${chenId}, 'OWNER')
    `;

    const initMats = [
      {
        id: 'mat_init_01',
        title: '立项商业计划书（线下审阅版）',
        isOnline: false,
        versionTag: 'v1.0',
      },
    ];
    await tx`
      INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, current_execution_id, created_by)
      VALUES (${SEED_ACT1_INIT_ID}, ${SEED_PROJ1_ID}, 'REVIEW', 'INITIATION', '立项', 1, '立项可行性评审', '评估业务痛点、技术路线与预算投入合理性。', 1, NULL, ${tx.json(initMats as any)}, 'PASSED', ${SEED_EXEC1_INIT_ID}, ${pmoId})
    `;
    await tx`
      INSERT INTO review_activity_spec (activity_id, rubric_baseline_id)
      VALUES (${SEED_ACT1_INIT_ID}, ${initRubric.reviewBaselineId})
    `;
    await tx`
      INSERT INTO review_execution
        (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_baseline_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, submitted_expert_count, total_score, final_score, is_capped, overall_score_json, summary_comment, completed_by, completed_at, created_by)
      VALUES (${SEED_EXEC1_INIT_ID}, ${SEED_ACT1_INIT_ID}, NULL, 1, 1, 'COMPLETED', 'PASSED', false, ${initRubric.reviewBaselineId}, ${tx.json(initRubric.schemaJson as any)}, ${initRubric.sopMarkdown}, ${tx.json(initMats as any)}, NULL, 2, ${initOverall.totalScore}, ${initOverall.finalScore}, false, ${tx.json(initOverall as any)}, '立项目标明确，通过立项评审。', ${pmoId}, NOW() - INTERVAL '2 days', ${pmoId})
    `;
    // 立项评审的两位专家与他们的评分（打分记录表据此展示）
    for (const s of SEED_INIT_EXPERT_SCORES) {
      const expertId = SEED_USERS[s.expertIndex]!.id;
      await tx`
        INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by, assigned_at)
        VALUES (${crypto.randomUUID()}, ${SEED_EXEC1_INIT_ID}, ${expertId}, 'MANUAL', 'ASSIGNED', ${pmoId}, NOW() - INTERVAL '4 days')
      `;
      await tx`
        INSERT INTO review_submission (id, execution_id, expert_id, score_json, overall_comment, submitted_at)
        VALUES (${s.submissionId}, ${SEED_EXEC1_INIT_ID}, ${expertId}, ${tx.json(s.score as any)}, ${s.score.overallComment}, NOW() - INTERVAL '3 days')
      `;
    }

    // 立项评审这一次已按评分结果确认，并登记立项确认（已立项，进入日常管理）
    await tx`
      INSERT INTO confirmation (id, kind, target_type, target_id, project_id, result, basis, note, registered_by, registered_at)
      VALUES (${crypto.randomUUID()}, 'REVIEW_RESULT', 'REVIEW_ROUND', ${SEED_EXEC1_INIT_ID}, ${SEED_PROJ1_ID}, 'PASSED', 'SCORE_RESULT', NULL, ${pmoId}, NOW() - INTERVAL '2 days')
    `;
    await tx`
      INSERT INTO confirmation (id, kind, target_type, target_id, project_id, result, basis, note, registered_by, registered_at)
      VALUES (${crypto.randomUUID()}, 'INITIATION_CONFIRMATION', 'PROJECT', ${SEED_PROJ1_ID}, ${SEED_PROJ1_ID}, 'INITIATED', 'MIGRATED', '种子数据：已完成立项确认', ${pmoId}, NOW() - INTERVAL '2 days')
    `;

    await tx`
      INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, current_execution_id, created_by)
      VALUES (${SEED_ACT2_DESIGN_ID}, ${SEED_PROJ1_ID}, 'REVIEW', 'DAILY', '日常管理', 2, '总体架构与安全门禁混合评审', '同时检验架构设计分值与安全通过项（全票）。', 1, NULL, ${tx.json(SEED_DESIGN_MATERIALS as any)}, 'IN_PROGRESS', ${SEED_EXEC2_DESIGN_ID}, ${pmoId})
    `;
    await tx`
      INSERT INTO review_activity_spec (activity_id, rubric_baseline_id)
      VALUES (${SEED_ACT2_DESIGN_ID}, ${designRubric.reviewBaselineId})
    `;
    await tx`
      INSERT INTO review_execution
        (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_baseline_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, created_by)
      VALUES (${SEED_EXEC2_DESIGN_ID}, ${SEED_ACT2_DESIGN_ID}, NULL, 1, 1, 'SCORING', NULL, false, ${designRubric.reviewBaselineId}, ${tx.json(designRubric.schemaJson as any)}, ${designRubric.sopMarkdown}, ${tx.json(SEED_DESIGN_MATERIALS as any)}, NULL, ${pmoId})
    `;
    await tx`
      INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
      VALUES (${crypto.randomUUID()}, ${SEED_EXEC2_DESIGN_ID}, ${zhangId}, 'TASK', 'ASSIGNED', ${pmoId})
    `;
    await tx`
      INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
      VALUES (${crypto.randomUUID()}, ${SEED_EXEC2_DESIGN_ID}, ${liId}, 'TASK', 'ASSIGNED', ${pmoId})
    `;

    // 评审任务（专家的待评项目来自任务）。
    await tx`
      UPDATE review SET dispatch_params_json = ${tx.json(SEED_DESIGN_DISPATCH_PARAMS as any)}
      WHERE id = ${SEED_REVIEW_DESIGN_ID}
    `;
    for (const t of SEED_TASKS) {
      await tx`
        INSERT INTO review_assignment (id, task_type, title, assignee_id, assignee_role, source_type, source_id, status, created_by)
        VALUES (${t.id}, 'REVIEW', ${t.title}, ${SEED_USERS[t.assigneeIndex]!.id}, 'EXPERT', 'REVIEW', ${t.reviewId}, 'OPEN', ${pmoId})
      `;
      for (const [i, projectId] of t.projectIds.entries()) {
        await tx`
          INSERT INTO review_assignment_project (task_id, project_id, sort_order) VALUES (${t.id}, ${projectId}, ${i})
        `;
      }
    }

    // 张专家已提交设计评审评分，李专家尚未提交（不设草稿）
    await tx`
      INSERT INTO review_submission (id, execution_id, expert_id, score_json, overall_comment, submitted_at)
      VALUES (${SEED_SUB_ZHANG_ID}, ${SEED_EXEC2_DESIGN_ID}, ${zhangId}, ${tx.json(SEED_ZHANG_DESIGN_SCORE as any)}, ${SEED_ZHANG_DESIGN_SCORE.overallComment}, NOW())
    `;

    await tx`
      INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, created_by)
      VALUES (${SEED_ACT3_PRE_ACCEPT_ID}, ${SEED_PROJ1_ID}, 'REVIEW', 'INITIAL_ACCEPTANCE', '初验', 3, '上线初验红线门禁评审', '依赖系统设计评审通过后发起上线准入核查。', 1, ${SEED_ACT2_DESIGN_ID}, ${tx.json([] as any)}, 'PENDING', ${pmoId})
    `;
    await tx`
      INSERT INTO review_activity_spec (activity_id, rubric_baseline_id)
      VALUES (${SEED_ACT3_PRE_ACCEPT_ID}, ${SEED_RUBRICS[2].reviewBaselineId})
    `;

    await tx`
      INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id)
      VALUES (${crypto.randomUUID()}, ${liId}, 'TODO_SCORE', '待打分：智能制造数字孪生工厂底座平台 · 总体架构与安全门禁混合评审', '您已被分配为第 1 次执行的评审专家，请查收线下/线上材料并完成打分。', ${`/executions/${SEED_EXEC2_DESIGN_ID}/score`}, ${SEED_EXEC2_DESIGN_ID})
    `;

    await tx`
      INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, visibility_scope, project_set_id)
      VALUES (${SEED_PROJ2_ID}, 'PRJ-2026-002', '新一代核心账务分布式改造项目', '面向金融核心业务的高可靠账务改造，待发起立项评审。', 'DEPT_RD', 'IND_FIN', ${chenId}, 'PUBLIC_INTERNAL', ${SEED_PROJECT_SET1_ID})
    `;
    await tx`
      INSERT INTO project_member (id, project_id, user_id, project_role)
      VALUES (${crypto.randomUUID()}, ${SEED_PROJ2_ID}, ${chenId}, 'OWNER')
    `;

    const p2Mats = [
      { id: 'mat_p2_1', title: '分布式改造立项汇报材料', isOnline: false, versionTag: 'v0.9' },
    ];
    await tx`
      INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, created_by)
      VALUES (${SEED_ACT4_PROJ2_INIT_ID}, ${SEED_PROJ2_ID}, 'REVIEW', 'INITIATION', '立项', 1, '金融核心改造立项评审', '评估账务一致性与灾备方案立项可行性。', 1, NULL, ${tx.json(p2Mats as any)}, 'PENDING', ${pmoId})
    `;
    await tx`
      INSERT INTO review_activity_spec (activity_id, rubric_baseline_id)
      VALUES (${SEED_ACT4_PROJ2_INIT_ID}, ${initRubric.reviewBaselineId})
    `;

    for (const r of SEED_REVIEWS) {
      for (const activityId of r.activityIds) {
        await tx`UPDATE activity SET review_id = ${r.id} WHERE id = ${activityId}`;
      }
    }

    // 评审会与日程：开评过的日程记上那一次与实际开评时间。
    const ago = (n: number) => `${n} days`;
    for (const s of SEED_SESSIONS) {
      await tx`
        INSERT INTO review_session (id, review_id, seq, title, scheduled_at, mode, location, note, notice_sent_at, notice_stale, created_by, created_at, updated_at)
        VALUES (${s.id}, ${s.reviewId}, 1, ${s.title}, NOW() - ${ago(s.daysAgo)}::interval, ${s.mode}, ${s.location}, NULL,
          NOW() - ${ago(s.daysAgo + 2)}::interval, false, ${pmoId}, NOW() - ${ago(s.daysAgo + 3)}::interval, NOW() - ${ago(s.daysAgo + 2)}::interval)
      `;
      for (const i of s.items) {
        await tx`
          INSERT INTO review_session_item (id, session_id, activity_id, planned_at, execution_id, started_at, created_by, created_at)
          VALUES (${i.id}, ${s.id}, ${i.activityId}, NOW() - ${ago(i.daysAgo)}::interval, ${i.executionId},
            NULL, ${pmoId}, NOW() - ${ago(s.daysAgo + 3)}::interval)
        `;
        if (i.executionId) {
          await tx`UPDATE review_session_item SET started_at = NOW() - ${ago(i.daysAgo)}::interval WHERE id = ${i.id}`;
        }
      }
    }

    await seedTaskTrees(
      createPgRepositoryContext(tx as unknown as Sql, ''),
      SEED_PROJECT_SETS.map((b) => b.id),
      pmoId,
    );
  });

  return { seeded: true };
}

async function main(): Promise<void> {
  const databaseUrl = readEnv().DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      'DATABASE_URL 环境变量未设置，无法执行 PostgreSQL 数据引导（参考 .env.example）',
    );
  }

  const sql = postgres(databaseUrl, { max: 1 });
  try {
    const res = await seedPgDatabase(sql);
    console.log(
      res.seeded
        ? 'PostgreSQL database seeded successfully.'
        : 'PostgreSQL database already seeded (skipped).',
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  main().catch((err) => {
    console.error('db:seed failed:', err);
    process.exit(1);
  });
}
