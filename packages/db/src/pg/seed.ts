import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { hashPassword } from '../../../infrastructure/src/security.ts';
import { evaluateExecutionVerdict } from '../../../rubric-core/src/hybrid-verdict.ts';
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
        INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, job_grade, is_expert, platform_role, status, must_change_pwd)
        VALUES (${u.id}, ${u.username}, ${defaultPwdHash}, ${u.displayName}, ${u.empNo}, ${u.deptCode}, ${u.industryCode}, ${u.jobGrade}, ${u.isExpert}, ${u.role}, 'ACTIVE', ${credentialPolicy.mustChangePwd})
      `;
    }

    await tx`
      INSERT INTO ai_model_config
        (id, display_name, provider_type, capability_type, priority, base_url, api_key_encrypted, api_key_mask, model_name, is_active, last_tested_at, last_test_status, last_test_latency_ms, created_by)
      VALUES (${SEED_MOCK_MODEL_ID}, '内网离线 Mock 模型（内置编译助手）', 'OPENAI_COMPATIBLE', 'CHAT', 1, 'mock://local-rubric-copilot', 'mock', 'mock-****local', 'foliover-copilot-local', true, NOW(), 'OK', 4, ${adminId})
    `;

    for (const st of SEED_STAGES) {
      await tx`
        INSERT INTO stage_definition (stage_code, name, sort_order, is_active, revision, project_status_label, updated_by)
        VALUES (${st.stageCode}, ${st.name}, ${st.sortOrder}, true, 1, ${st.projectStatusLabel}, ${pmoId})
      `;
    }

    for (const r of SEED_RUBRICS) {
      await tx`
        INSERT INTO rubric
          (id, code, name, version, status, source_type, source_meta_json, revision, schema_json, sop_markdown, created_by, published_by, published_at)
        VALUES (${r.id}, ${r.code}, ${r.name}, ${r.version}, 'PUBLISHED', ${r.sourceType}, ${tx.json(r.sourceMetaJson as any)}, 1, ${tx.json(r.schemaJson as any)}, ${r.sopMarkdown}, ${pmoId}, ${pmoId}, NOW())
      `;
    }

    for (const k of SEED_REVIEW_KINDS) {
      await tx`
        INSERT INTO review_kind (kind_code, name, stage_code, default_rubric_id, default_retry_policy_json, allow_late_join, sort_order, is_active, revision, updated_by)
        VALUES (${k.kindCode}, ${k.name}, ${k.stageCode}, ${k.defaultRubricId}, ${tx.json(k.defaultRetryPolicy as any)}, ${k.allowLateJoin}, ${k.sortOrder}, true, 1, ${pmoId})
      `;
    }

    for (const r of SEED_REVIEWS) {
      await tx`
        INSERT INTO review (id, review_code, title, kind_code, stage_code, rubric_id, retry_policy_json, materials_json, status, created_by)
        VALUES (${r.id}, ${r.reviewCode}, ${r.title}, ${r.kindCode}, ${r.stageCode}, ${r.rubricId}, ${tx.json(r.retryPolicy as any)}, ${tx.json([] as any)}, ${r.status}, ${pmoId})
      `;
    }

    for (const b of SEED_BATCHES) {
      await tx`
        INSERT INTO project_batch (id, batch_code, name, description, sort_order)
        VALUES (${b.id}, ${b.batchCode}, ${b.name}, ${b.description}, ${b.sortOrder})
      `;
    }

    await tx`
      INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, current_stage_code, visibility_scope, batch_id)
      VALUES (${SEED_PROJ1_ID}, 'PRJ-2026-001', '智能制造数字孪生工厂底座平台', '覆盖产线设备实时建模、异常预警与工艺仿真，当前处于系统设计混合评审阶段。', 'DEPT_RD', 'IND_MFG', ${chenId}, 'DESIGN', 'PUBLIC_INTERNAL', ${SEED_BATCH1_ID})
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
      INSERT INTO review_activity_spec (activity_id, rubric_id, allow_retry, max_attempts, retry_score_caps_json)
      VALUES (${SEED_ACT1_INIT_ID}, ${initRubric.id}, true, 2, ${tx.json([100, 90] as any)})
    `;
    await tx`
      INSERT INTO review_execution
        (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, submitted_expert_count, avg_score, final_score, is_capped, result_summary_json, summary_comment, completed_by, completed_at, created_by)
      VALUES (${SEED_EXEC1_INIT_ID}, ${SEED_ACT1_INIT_ID}, NULL, 1, 1, 'COMPLETED', 'PASSED', false, ${initRubric.id}, ${tx.json(initRubric.schemaJson as any)}, ${initRubric.sopMarkdown}, ${tx.json(initMats as any)}, 100, 2, ${initVerdict.normalizedScore}, ${initVerdict.finalScore}, false, ${tx.json(initVerdict as any)}, '立项目标明确，通过立项评审。', ${pmoId}, NOW() - INTERVAL '2 days', ${pmoId})
    `;

    await tx`
      INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, current_execution_id, created_by)
      VALUES (${SEED_ACT2_DESIGN_ID}, ${SEED_PROJ1_ID}, 'REVIEW', 'DESIGN', '设计', 2, '总体架构与安全门禁混合评审', '同时检验架构设计分值、安全一票否决及 P99 性能阈值。', 1, NULL, ${tx.json(SEED_DESIGN_MATERIALS as any)}, 'IN_PROGRESS', ${SEED_EXEC2_DESIGN_ID}, ${pmoId})
    `;
    await tx`
      INSERT INTO review_activity_spec (activity_id, rubric_id, allow_retry, max_attempts, retry_score_caps_json)
      VALUES (${SEED_ACT2_DESIGN_ID}, ${designRubric.id}, true, 3, ${tx.json([100, 90, 85] as any)})
    `;
    await tx`
      INSERT INTO review_execution
        (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, created_by)
      VALUES (${SEED_EXEC2_DESIGN_ID}, ${SEED_ACT2_DESIGN_ID}, NULL, 1, 1, 'SCORING', NULL, false, ${designRubric.id}, ${tx.json(designRubric.schemaJson as any)}, ${designRubric.sopMarkdown}, ${tx.json(SEED_DESIGN_MATERIALS as any)}, 100, ${pmoId})
    `;
    await tx`
      INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
      VALUES (${crypto.randomUUID()}, ${SEED_EXEC2_DESIGN_ID}, ${zhangId}, 'TASK', 'ASSIGNED', ${pmoId})
    `;
    await tx`
      INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
      VALUES (${crypto.randomUUID()}, ${SEED_EXEC2_DESIGN_ID}, ${liId}, 'TASK', 'ASSIGNED', ${pmoId})
    `;

    // v6：评审任务（专家的待评项目来自任务）。
    await tx`
      UPDATE review SET dispatch_params_json = ${tx.json(SEED_DESIGN_DISPATCH_PARAMS as any)}
      WHERE id = ${SEED_REVIEW_DESIGN_ID}
    `;
    for (const t of SEED_TASKS) {
      await tx`
        INSERT INTO task (id, task_type, title, assignee_id, assignee_role, source_type, source_id, status, created_by)
        VALUES (${t.id}, 'REVIEW', ${t.title}, ${SEED_USERS[t.assigneeIndex]!.id}, 'EXPERT', 'REVIEW', ${t.reviewId}, 'OPEN', ${pmoId})
      `;
      for (const [i, projectId] of t.projectIds.entries()) {
        await tx`
          INSERT INTO task_project (task_id, project_id, sort_order) VALUES (${t.id}, ${projectId}, ${i})
        `;
      }
    }

    await tx`
      INSERT INTO review_submission (id, execution_id, expert_id, status, responses_json, computed_total_score, overall_comment, submitted_at)
      VALUES (${SEED_SUB_ZHANG_ID}, ${SEED_EXEC2_DESIGN_ID}, ${zhangId}, 'SUBMITTED', ${tx.json(SEED_ZHANG_DESIGN_RESPONSES as any)}, 88.5, '总体架构清晰、安全红线合规，建议补充设备接入限流预案。', NOW())
    `;

    const metaMap = new Map(
      designRubric.schemaJson.dimensions.flatMap((d) =>
        d.items.map((it) => [it.itemId, it] as const),
      ),
    );
    for (const r of SEED_ZHANG_DESIGN_RESPONSES.items) {
      const meta = metaMap.get(r.itemId)!;
      await tx`
        INSERT INTO review_submission_item (id, submission_id, execution_id, item_id, item_type, category_tag, score_value, bool_value, metric_value, comment)
        VALUES (${crypto.randomUUID()}, ${SEED_SUB_ZHANG_ID}, ${SEED_EXEC2_DESIGN_ID}, ${r.itemId}, ${meta.itemType}, ${meta.categoryTag ?? null}, ${r.scoreValue ?? null}, ${typeof r.passedValue === 'boolean' ? r.passedValue : null}, ${r.metricValue ?? null}, ${r.comment})
      `;
    }

    await tx`
      INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, created_by)
      VALUES (${SEED_ACT3_PRE_ACCEPT_ID}, ${SEED_PROJ1_ID}, 'REVIEW', 'PRE_ACCEPTANCE', '初验', 4, '上线初验红线门禁评审', '依赖系统设计评审通过后发起上线准入核查。', 1, ${SEED_ACT2_DESIGN_ID}, ${tx.json([] as any)}, 'PENDING', ${pmoId})
    `;
    await tx`
      INSERT INTO review_activity_spec (activity_id, rubric_id, allow_retry, max_attempts, retry_score_caps_json)
      VALUES (${SEED_ACT3_PRE_ACCEPT_ID}, ${SEED_RUBRICS[2].id}, true, NULL, ${tx.json([] as any)})
    `;

    await tx`
      INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id)
      VALUES (${crypto.randomUUID()}, ${liId}, 'TODO_SCORE', '待打分：智能制造数字孪生工厂底座平台 · 总体架构与安全门禁混合评审', '您已被分配为第 1 次执行的评审专家，请查收线下/线上材料并完成打分。', ${`/executions/${SEED_EXEC2_DESIGN_ID}/score`}, ${SEED_EXEC2_DESIGN_ID})
    `;

    await tx`
      INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, current_stage_code, visibility_scope, batch_id)
      VALUES (${SEED_PROJ2_ID}, 'PRJ-2026-002', '新一代核心账务分布式改造项目', '面向金融核心业务的高可靠账务改造，待发起立项评审。', 'DEPT_RD', 'IND_FIN', ${chenId}, 'INITIATION', 'PUBLIC_INTERNAL', ${SEED_BATCH1_ID})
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
      INSERT INTO review_activity_spec (activity_id, rubric_id, allow_retry, max_attempts, retry_score_caps_json)
      VALUES (${SEED_ACT4_PROJ2_INIT_ID}, ${initRubric.id}, true, 2, ${tx.json([100, 90] as any)})
    `;

    for (const r of SEED_REVIEWS) {
      for (const activityId of r.activityIds) {
        await tx`UPDATE activity SET review_id = ${r.id} WHERE id = ${activityId}`;
      }
    }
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
