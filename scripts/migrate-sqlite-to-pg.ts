import 'dotenv/config';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import postgres from 'postgres';
import {
  SERIAL_IDENTITY_TABLES,
  V1_TABLE_TOPOLOGY,
  parseJsonSafe,
  sqliteIntToBoolean,
  sqliteTextToPgTimestamp,
} from '../packages/db/src/pg/converters.ts';
import { runPgMigrations } from '../packages/db/src/pg/migrate.ts';

function parseArgs(argv: string[]) {
  let sqlitePath = process.env.DB_PATH ?? path.resolve(process.cwd(), 'data', 'foliover.sqlite');
  let pgUrl = process.env.DATABASE_URL ?? '';
  let autoMigrate = false;
  let dryRun = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--sqlite' && argv[i + 1]) sqlitePath = path.resolve(argv[++i]);
    else if (arg === '--pg' && argv[i + 1]) pgUrl = argv[++i];
    else if (arg === '--auto-migrate') autoMigrate = true;
    else if (arg === '--dry-run') dryRun = true;
  }
  return { sqlitePath, pgUrl, autoMigrate, dryRun };
}

async function main(): Promise<void> {
  const { sqlitePath, pgUrl, autoMigrate, dryRun } = parseArgs(process.argv.slice(2));
  if (!dryRun && !pgUrl) {
    throw new Error('缺少目标 PostgreSQL 连接串，请设置 DATABASE_URL 或传入 --pg <url>');
  }

  const sqliteDb = new DatabaseSync(sqlitePath, { readOnly: true });
  let sql: ReturnType<typeof postgres> | null = null;

  try {
    // 1. Pre-flight SQLite integrity & FK check
    const integrity = sqliteDb.prepare('PRAGMA integrity_check;').get() as { integrity_check: string };
    if (integrity.integrity_check !== 'ok') {
      throw new Error(`源 SQLite 完整性校验失败: ${integrity.integrity_check}`);
    }
    const fkIssues = sqliteDb.prepare('PRAGMA foreign_key_check;').all();
    if (fkIssues.length > 0) {
      throw new Error(`源 SQLite 外键校验存在 ${fkIssues.length} 条异常`);
    }

    // Check APP_MASTER_KEY presence if non-mock encrypted model credentials exist
    const nonMockModels = sqliteDb
      .prepare(`SELECT COUNT(*) AS c FROM ai_model_config WHERE base_url NOT LIKE 'mock://%'`)
      .get() as { c: number };
    if (nonMockModels.c > 0 && !process.env.APP_MASTER_KEY) {
      throw new Error('检测到已配置的真实模型密文，请确认目标环境也设置了相同的 APP_MASTER_KEY');
    }

    // Collect source counts
    const sourceCounts = new Map<string, number>();
    for (const tbl of V1_TABLE_TOPOLOGY) {
      const row = sqliteDb.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get() as { c: number };
      sourceCounts.set(tbl, row.c);
    }
    const sqliteSumRow = sqliteDb
      .prepare(`SELECT COALESCE(SUM(final_score), 0) AS total_score FROM review_round WHERE status = 'COMPLETED'`)
      .get() as { total_score: number };
    const sqliteInReviewRow = sqliteDb
      .prepare(`SELECT COUNT(*) AS c FROM review_task WHERE status = 'IN_REVIEW'`)
      .get() as { c: number };

    if (dryRun) {
      console.log('Dry-run pre-flight passed. Source SQLite table counts:');
      for (const tbl of V1_TABLE_TOPOLOGY) {
        console.log(`  - ${tbl}: ${sourceCounts.get(tbl)}`);
      }
      console.log(`  COMPLETED final_score sum: ${sqliteSumRow.total_score}, IN_REVIEW tasks: ${sqliteInReviewRow.c}`);
      return;
    }

    sql = postgres(pgUrl, { max: 1 });
    if (autoMigrate) {
      await runPgMigrations(sql);
    }

    // Ensure target PG V1 tables are empty before import
    for (const tbl of V1_TABLE_TOPOLOGY) {
      const rows = await sql.unsafe<{ c: number }[]>(`SELECT COUNT(*)::int AS c FROM ${tbl}`);
      if ((rows[0]?.c ?? 0) > 0) {
        throw new Error(`目标 PostgreSQL 表 ${tbl} 非空（已有 ${rows[0].c} 行），为防误覆盖已中止迁移`);
      }
    }

    const allRows = (tbl: string) => sqliteDb.prepare(`SELECT * FROM ${tbl}`).all() as Array<Record<string, any>>;

    await sql.begin(async (tx) => {
      // Domain A
      for (const r of allRows('sys_user')) {
        await tx`
          INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, is_expert, platform_role, status, failed_login_attempts, locked_until, must_change_pwd, last_login_at, created_at, updated_at)
          VALUES (${r.id}, ${r.username}, ${r.password_hash}, ${r.display_name}, ${r.emp_no}, ${r.dept_code}, ${r.industry_code}, ${sqliteIntToBoolean(r.is_expert)}, ${r.platform_role}, ${r.status}, ${r.failed_login_attempts}, ${sqliteTextToPgTimestamp(r.locked_until)}, ${sqliteIntToBoolean(r.must_change_pwd)}, ${sqliteTextToPgTimestamp(r.last_login_at)}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('sys_session')) {
        await tx`
          INSERT INTO sys_session (id, user_id, token_hash, ip_address, user_agent, expires_at, revoked_at, created_at)
          VALUES (${r.id}, ${r.user_id}, ${r.token_hash}, ${r.ip_address}, ${r.user_agent}, ${sqliteTextToPgTimestamp(r.expires_at)}, ${sqliteTextToPgTimestamp(r.revoked_at)}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      for (const r of allRows('sys_config')) {
        await tx`
          INSERT INTO sys_config (config_key, config_value, description, updated_by, updated_at)
          VALUES (${r.config_key}, ${tx.json(parseJsonSafe(r.config_value, null) as any)}, ${r.description}, ${r.updated_by}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('sys_dict')) {
        await tx`
          INSERT INTO sys_dict (id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active)
          VALUES (${r.id}, ${r.dict_type}, ${r.dict_code}, ${r.dict_label}, ${r.sort_order}, ${tx.json(parseJsonSafe(r.extra_json, {}) as any)}, ${sqliteIntToBoolean(r.is_active)})
        `;
      }

      for (const r of allRows('sys_notification')) {
        await tx`
          INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id, is_read, created_at)
          VALUES (${r.id}, ${r.recipient_id}, ${r.category}, ${r.title}, ${r.content}, ${r.target_url}, ${r.ref_entity_id}, ${sqliteIntToBoolean(r.is_read)}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      for (const r of allRows('business_audit_log')) {
        await tx`
          INSERT INTO business_audit_log (id, trace_id, actor_id, actor_role, action, target_type, target_id, reason, diff_snapshot, client_ip, created_at)
          VALUES (${r.id}, ${r.trace_id}, ${r.actor_id}, ${r.actor_role}, ${r.action}, ${r.target_type}, ${r.target_id}, ${r.reason}, ${tx.json(parseJsonSafe(r.diff_snapshot, {}) as any)}, ${r.client_ip}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      for (const r of allRows('ai_model_config')) {
        await tx`
          INSERT INTO ai_model_config (id, display_name, provider_type, capability_type, base_url, api_key_encrypted, api_key_mask, model_name, default_params_json, timeout_ms, is_active, last_tested_at, last_test_status, last_test_latency_ms, created_by, updated_by, created_at, updated_at)
          VALUES (${r.id}, ${r.display_name}, ${r.provider_type}, ${r.capability_type}, ${r.base_url}, ${r.api_key_encrypted}, ${r.api_key_mask}, ${r.model_name}, ${tx.json(parseJsonSafe(r.default_params_json, {}) as any)}, ${r.timeout_ms}, ${sqliteIntToBoolean(r.is_active)}, ${sqliteTextToPgTimestamp(r.last_tested_at)}, ${r.last_test_status}, ${r.last_test_latency_ms}, ${r.created_by}, ${r.updated_by}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('ai_agent_route')) {
        await tx`
          INSERT INTO ai_agent_route (agent_type, description, primary_model_id, fallback_model_id, updated_by, updated_at)
          VALUES (${r.agent_type}, ${r.description}, ${r.primary_model_id}, ${r.fallback_model_id}, ${r.updated_by}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      // Domain B
      for (const r of allRows('skill_package')) {
        await tx`
          INSERT INTO skill_package (id, package_code, package_type, name, version, status, revision, schema_json, sop_markdown, change_summary, created_by, published_by, published_at, created_at, updated_at)
          VALUES (${r.id}, ${r.package_code}, ${r.package_type}, ${r.name}, ${r.version}, ${r.status}, ${r.revision ?? 1}, ${tx.json(parseJsonSafe(r.schema_json, {}) as any)}, ${r.sop_markdown ?? ''}, ${r.change_summary}, ${r.created_by}, ${r.published_by}, ${sqliteTextToPgTimestamp(r.published_at)}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('stage_definition')) {
        await tx`
          INSERT INTO stage_definition (stage_code, name, sort_order, is_active, revision, updated_by, updated_at)
          VALUES (${r.stage_code}, ${r.name}, ${r.sort_order}, ${sqliteIntToBoolean(r.is_active)}, ${r.revision ?? 1}, ${r.updated_by}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('stage_review_binding')) {
        await tx`
          INSERT INTO stage_review_binding (stage_code, package_code, sort_order)
          VALUES (${r.stage_code}, ${r.package_code}, ${r.sort_order})
        `;
      }

      // Two-phase insert for project.current_node_id circular FK
      const projectRows = allRows('project');
      for (const r of projectRows) {
        await tx`
          INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, current_node_id, status, visibility_scope, meta_json, created_at, updated_at)
          VALUES (${r.id}, ${r.project_code}, ${r.name}, ${r.description}, ${r.dept_code}, ${r.industry_code}, ${r.owner_id}, NULL, ${r.status}, ${r.visibility_scope}, ${tx.json(parseJsonSafe(r.meta_json, {}) as any)}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('project_member')) {
        await tx`
          INSERT INTO project_member (id, project_id, user_id, project_role, created_at)
          VALUES (${r.id}, ${r.project_id}, ${r.user_id}, ${r.project_role}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      for (const r of allRows('project_node')) {
        await tx`
          INSERT INTO project_node (id, project_id, stage_code, stage_name, stage_order, node_status, submitted_by, submitted_at, completed_at, created_at, updated_at)
          VALUES (${r.id}, ${r.project_id}, ${r.stage_code}, ${r.stage_name}, ${r.stage_order}, ${r.node_status}, ${r.submitted_by}, ${sqliteTextToPgTimestamp(r.submitted_at)}, ${sqliteTextToPgTimestamp(r.completed_at)}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of projectRows) {
        if (r.current_node_id) {
          await tx`UPDATE project SET current_node_id = ${r.current_node_id} WHERE id = ${r.id}`;
        }
      }

      // Two-phase insert for review_task.current_round_id circular FK
      const taskRows = allRows('review_task');
      for (const r of taskRows) {
        await tx`
          INSERT INTO review_task (id, project_id, node_id, package_code, display_name, sort_order, rubric_package_id, status, current_round_id, created_at, updated_at)
          VALUES (${r.id}, ${r.project_id}, ${r.node_id}, ${r.package_code}, ${r.display_name}, ${r.sort_order}, ${r.rubric_package_id}, ${r.status}, NULL, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('review_round')) {
        await tx`
          INSERT INTO review_round (id, task_id, round_no, rubric_package_id, score_cap, pass_score, status, submitted_expert_count, avg_score, final_score, is_capped, is_passed, summary_comment, completed_by, completed_at, void_reason, voided_by, voided_at, created_by, created_at, updated_at)
          VALUES (${r.id}, ${r.task_id}, ${r.round_no}, ${r.rubric_package_id}, ${r.score_cap}, ${r.pass_score}, ${r.status}, ${r.submitted_expert_count}, ${r.avg_score}, ${r.final_score}, ${r.is_capped === null ? null : sqliteIntToBoolean(r.is_capped)}, ${r.is_passed === null ? null : sqliteIntToBoolean(r.is_passed)}, ${r.summary_comment}, ${r.completed_by}, ${sqliteTextToPgTimestamp(r.completed_at)}, ${r.void_reason}, ${r.voided_by}, ${sqliteTextToPgTimestamp(r.voided_at)}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of taskRows) {
        if (r.current_round_id) {
          await tx`UPDATE review_task SET current_round_id = ${r.current_round_id} WHERE id = ${r.id}`;
        }
      }

      for (const r of allRows('review_round_expert')) {
        await tx`
          INSERT INTO review_round_expert (id, round_id, user_id, assign_mode, status, replaced_by_user_id, replace_reason, assigned_by, assigned_at)
          VALUES (${r.id}, ${r.round_id}, ${r.user_id}, ${r.assign_mode}, ${r.status}, ${r.replaced_by_user_id}, ${r.replace_reason}, ${r.assigned_by}, ${sqliteTextToPgTimestamp(r.assigned_at)})
        `;
      }

      for (const r of allRows('review_submission')) {
        await tx`
          INSERT INTO review_submission (id, round_id, reviewer_type, reviewer_id, agent_trace_id, status, scores_json, total_score, overall_comment, evidence_refs, return_count, last_return_reason, submitted_at, created_at, updated_at)
          VALUES (${r.id}, ${r.round_id}, ${r.reviewer_type}, ${r.reviewer_id}, ${r.agent_trace_id}, ${r.status}, ${tx.json(parseJsonSafe(r.scores_json, { dimensions: [] }) as any)}, ${r.total_score}, ${r.overall_comment ?? ''}, ${tx.json(parseJsonSafe(r.evidence_refs, []) as any)}, ${r.return_count ?? 0}, ${r.last_return_reason}, ${sqliteTextToPgTimestamp(r.submitted_at)}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('review_score_item')) {
        await tx`
          INSERT INTO review_score_item (id, submission_id, round_id, project_id, rubric_package_id, reviewer_type, dimension_id, item_id, category_tag, score, max_score, item_comment, created_at)
          VALUES (${r.id}, ${r.submission_id}, ${r.round_id}, ${r.project_id}, ${r.rubric_package_id}, ${r.reviewer_type}, ${r.dimension_id}, ${r.item_id}, ${r.category_tag}, ${r.score}, ${r.max_score}, ${r.item_comment}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      for (const r of allRows('artifact')) {
        await tx`
          INSERT INTO artifact (id, project_id, file_name, file_ext, mime_type, file_size_bytes, file_hash, storage_uri, preview_pdf_uri, parsed_markdown_uri, parse_status, uploaded_by, created_at)
          VALUES (${r.id}, ${r.project_id}, ${r.file_name}, ${r.file_ext}, ${r.mime_type}, ${r.file_size_bytes}, ${r.file_hash}, ${r.storage_uri}, ${r.preview_pdf_uri}, ${r.parsed_markdown_uri}, ${r.parse_status}, ${r.uploaded_by}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      for (const r of allRows('review_round_artifact')) {
        await tx`
          INSERT INTO review_round_artifact (round_id, artifact_id)
          VALUES (${r.round_id}, ${r.artifact_id})
        `;
      }

      for (const r of allRows('async_job')) {
        await tx`
          INSERT INTO async_job (id, job_type, payload_json, status, attempts, max_attempts, run_after, locked_at, locked_by, heartbeat_at, result_json, last_error, created_by, created_at, updated_at)
          VALUES (${r.id}, ${r.job_type}, ${tx.json(parseJsonSafe(r.payload_json, {}) as any)}, ${r.status}, ${r.attempts}, ${r.max_attempts}, ${sqliteTextToPgTimestamp(r.run_after)}, ${sqliteTextToPgTimestamp(r.locked_at)}, ${r.locked_by}, ${sqliteTextToPgTimestamp(r.heartbeat_at)}, ${r.result_json === null ? null : tx.json(parseJsonSafe(r.result_json, null) as any)}, ${r.last_error}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('domain_event_outbox')) {
        await tx`
          INSERT INTO domain_event_outbox (id, event_type, aggregate_type, aggregate_id, payload_json, processed_at, attempts, last_error, created_at)
          VALUES (${r.id}, ${r.event_type}, ${r.aggregate_type}, ${r.aggregate_id}, ${tx.json(parseJsonSafe(r.payload_json, {}) as any)}, ${sqliteTextToPgTimestamp(r.processed_at)}, ${r.attempts}, ${r.last_error}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      // Domain C
      for (const r of allRows('agent_run_trace')) {
        await tx`
          INSERT INTO agent_run_trace (id, trace_id, agent_type, business_ref_id, triggered_by, model_config_id, model_name, skill_package_id, ontology_version, status, input_snapshot, steps_json, output_json, retry_count, prompt_tokens, completion_tokens, latency_ms, created_at)
          VALUES (${r.id}, ${r.trace_id}, ${r.agent_type}, ${r.business_ref_id}, ${r.triggered_by}, ${r.model_config_id}, ${r.model_name}, ${r.skill_package_id}, ${r.ontology_version}, ${r.status}, ${tx.json(parseJsonSafe(r.input_snapshot, {}) as any)}, ${tx.json(parseJsonSafe(r.steps_json, []) as any)}, ${r.output_json === null ? null : tx.json(parseJsonSafe(r.output_json, null) as any)}, ${r.retry_count}, ${r.prompt_tokens}, ${r.completion_tokens}, ${r.latency_ms}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      for (const r of allRows('agent_eval_case')) {
        await tx`
          INSERT INTO agent_eval_case (id, agent_type, case_name, source_trace_id, input_payload, expected_output, eval_criteria_json, is_active, created_by, created_at)
          VALUES (${r.id}, ${r.agent_type}, ${r.case_name}, ${r.source_trace_id}, ${tx.json(parseJsonSafe(r.input_payload, {}) as any)}, ${tx.json(parseJsonSafe(r.expected_output, {}) as any)}, ${tx.json(parseJsonSafe(r.eval_criteria_json, {}) as any)}, ${sqliteIntToBoolean(r.is_active)}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      for (const r of allRows('agent_eval_run')) {
        await tx`
          INSERT INTO agent_eval_run (id, agent_type, target_model_config_id, target_model_name, target_skill_id, total_cases, passed_cases, metrics_json, case_results_json, triggered_by, created_at)
          VALUES (${r.id}, ${r.agent_type}, ${r.target_model_config_id}, ${r.target_model_name}, ${r.target_skill_id}, ${r.total_cases}, ${r.passed_cases}, ${tx.json(parseJsonSafe(r.metrics_json, {}) as any)}, ${tx.json(parseJsonSafe(r.case_results_json, []) as any)}, ${r.triggered_by}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      // Recalibrate BIGSERIAL sequences
      for (const seqTbl of SERIAL_IDENTITY_TABLES) {
        await tx.unsafe(
          `SELECT setval(pg_get_serial_sequence('${seqTbl}', 'id'), COALESCE((SELECT MAX(id) FROM ${seqTbl}), 1), (SELECT COUNT(*) > 0 FROM ${seqTbl}))`,
        );
      }

      // Parity verification inside transaction
      for (const tbl of V1_TABLE_TOPOLOGY) {
        const pgRow = await tx.unsafe<{ c: number }[]>(`SELECT COUNT(*)::int AS c FROM ${tbl}`);
        const pgCount = Number(pgRow[0]?.c ?? 0);
        const sqCount = sourceCounts.get(tbl) ?? 0;
        if (pgCount !== sqCount) {
          throw new Error(`迁移核对失败: 表 ${tbl} 行数不一致 (SQLite=${sqCount}, PG=${pgCount})`);
        }
      }

      const pgSumRows = await tx<{ total_score: string }[]>`
        SELECT COALESCE(SUM(final_score), 0)::text AS total_score FROM review_round WHERE status = 'COMPLETED'
      `;
      if (Math.abs(Number(pgSumRows[0].total_score) - Number(sqliteSumRow.total_score)) > 0.01) {
        throw new Error(
          `迁移核对失败: COMPLETED final_score 汇总不一致 (SQLite=${sqliteSumRow.total_score}, PG=${pgSumRows[0].total_score})`,
        );
      }

      const pgInReviewRows = await tx<{ c: number }[]>`SELECT COUNT(*)::int AS c FROM review_task WHERE status = 'IN_REVIEW'`;
      if (Number(pgInReviewRows[0].c) !== sqliteInReviewRow.c) {
        throw new Error(`迁移核对失败: IN_REVIEW 任务数不一致 (SQLite=${sqliteInReviewRow.c}, PG=${pgInReviewRows[0].c})`);
      }
    });

    console.log('SQLite -> PostgreSQL 17 migration completed and verified (26 tables, score sum, and sequences aligned).');
  } finally {
    sqliteDb.close();
    if (sql) {
      await sql.end({ timeout: 5 });
    }
  }
}

main().catch((err) => {
  console.error('migrate-sqlite-to-pg failed:', err);
  process.exit(1);
});
