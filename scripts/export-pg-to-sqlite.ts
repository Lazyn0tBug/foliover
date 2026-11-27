import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import {
  V1_TABLE_TOPOLOGY,
  booleanToSqliteInt,
  jsonValueToSqliteText,
  pgTimestampToSqliteUtc,
} from '../packages/db/src/pg/converters.ts';
import { openDatabase, runMigrations, withTransaction } from '../packages/db/src/schema.ts';

function parseArgs(argv: string[]) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  let targetPath = path.resolve(process.cwd(), 'data', `foliover_rollback_${ts}.sqlite`);
  let pgUrl = process.env.DATABASE_URL ?? '';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--target' && argv[i + 1]) targetPath = path.resolve(argv[++i]);
    else if (arg === '--pg' && argv[i + 1]) pgUrl = argv[++i];
  }
  return { targetPath, pgUrl };
}

async function main(): Promise<void> {
  const { targetPath, pgUrl } = parseArgs(process.argv.slice(2));
  if (!pgUrl) {
    throw new Error('缺少源 PostgreSQL 连接串，请设置 DATABASE_URL 或传入 --pg <url>');
  }
  if (fs.existsSync(targetPath)) {
    throw new Error(`目标回退文件已存在: ${targetPath}，请指定一个新的输出路径`);
  }

  const sql = postgres(pgUrl, { max: 1 });
  const sqliteDb = openDatabase(targetPath);

  try {
    runMigrations(sqliteDb);

    // Snapshot all 26 V1 tables in a repeatable-read PG transaction
    const snapshot = await sql.begin('ISOLATION LEVEL REPEATABLE READ READ ONLY', async (tx) => {
      const data = new Map<string, Array<Record<string, any>>>();
      for (const tbl of V1_TABLE_TOPOLOGY) {
        const rows = await tx.unsafe<Array<Record<string, any>>>(`SELECT * FROM ${tbl}`);
        data.set(tbl, rows);
      }
      const sumRows = await tx<{ total_score: string }[]>`
        SELECT COALESCE(SUM(final_score), 0)::text AS total_score FROM review_round WHERE status = 'COMPLETED'
      `;
      return { data, sumFinalScore: Number(sumRows[0]?.total_score ?? 0) };
    });

    const rowsOf = (tbl: string) => snapshot.data.get(tbl) ?? [];

    withTransaction(sqliteDb, () => {
      // Domain A
      const insUser = sqliteDb.prepare(
        `INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, is_expert, platform_role, status, failed_login_attempts, locked_until, must_change_pwd, last_login_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('sys_user')) {
        insUser.run(
          r.id,
          r.username,
          r.password_hash,
          r.display_name,
          r.emp_no ?? null,
          r.dept_code,
          r.industry_code,
          booleanToSqliteInt(r.is_expert),
          r.platform_role,
          r.status,
          Number(r.failed_login_attempts ?? 0),
          pgTimestampToSqliteUtc(r.locked_until),
          booleanToSqliteInt(r.must_change_pwd),
          pgTimestampToSqliteUtc(r.last_login_at),
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const insSession = sqliteDb.prepare(
        `INSERT INTO sys_session (id, user_id, token_hash, ip_address, user_agent, expires_at, revoked_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('sys_session')) {
        insSession.run(
          r.id,
          r.user_id,
          r.token_hash,
          r.ip_address ?? null,
          r.user_agent ?? null,
          pgTimestampToSqliteUtc(r.expires_at),
          pgTimestampToSqliteUtc(r.revoked_at),
          pgTimestampToSqliteUtc(r.created_at),
        );
      }

      const insConfig = sqliteDb.prepare(
        `INSERT INTO sys_config (config_key, config_value, description, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('sys_config')) {
        insConfig.run(
          r.config_key,
          jsonValueToSqliteText(r.config_value, 'null'),
          r.description ?? null,
          r.updated_by ?? null,
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const insDict = sqliteDb.prepare(
        `INSERT INTO sys_dict (id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('sys_dict')) {
        insDict.run(
          r.id,
          r.dict_type,
          r.dict_code,
          r.dict_label,
          Number(r.sort_order ?? 0),
          jsonValueToSqliteText(r.extra_json, '{}'),
          booleanToSqliteInt(r.is_active),
        );
      }

      const insNotif = sqliteDb.prepare(
        `INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id, is_read, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('sys_notification')) {
        insNotif.run(
          r.id,
          r.recipient_id,
          r.category,
          r.title,
          r.content ?? null,
          r.target_url ?? null,
          r.ref_entity_id ?? null,
          booleanToSqliteInt(r.is_read),
          pgTimestampToSqliteUtc(r.created_at),
        );
      }

      const insAudit = sqliteDb.prepare(
        `INSERT INTO business_audit_log (id, trace_id, actor_id, actor_role, action, target_type, target_id, reason, diff_snapshot, client_ip, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('business_audit_log')) {
        insAudit.run(
          Number(r.id),
          r.trace_id,
          r.actor_id ?? null,
          r.actor_role,
          r.action,
          r.target_type,
          r.target_id,
          r.reason ?? null,
          jsonValueToSqliteText(r.diff_snapshot, '{}'),
          r.client_ip ?? null,
          pgTimestampToSqliteUtc(r.created_at),
        );
      }

      const insModel = sqliteDb.prepare(
        `INSERT INTO ai_model_config (id, display_name, provider_type, capability_type, base_url, api_key_encrypted, api_key_mask, model_name, default_params_json, timeout_ms, is_active, last_tested_at, last_test_status, last_test_latency_ms, created_by, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('ai_model_config')) {
        insModel.run(
          r.id,
          r.display_name,
          r.provider_type,
          r.capability_type,
          r.base_url,
          r.api_key_encrypted,
          r.api_key_mask,
          r.model_name,
          jsonValueToSqliteText(r.default_params_json, '{}'),
          Number(r.timeout_ms),
          booleanToSqliteInt(r.is_active),
          pgTimestampToSqliteUtc(r.last_tested_at),
          r.last_test_status ?? null,
          r.last_test_latency_ms ?? null,
          r.created_by,
          r.updated_by ?? null,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const insRoute = sqliteDb.prepare(
        `INSERT INTO ai_agent_route (agent_type, description, primary_model_id, fallback_model_id, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('ai_agent_route')) {
        insRoute.run(
          r.agent_type,
          r.description,
          r.primary_model_id ?? null,
          r.fallback_model_id ?? null,
          r.updated_by ?? null,
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      // Domain B
      const insSkill = sqliteDb.prepare(
        `INSERT INTO skill_package (id, package_code, package_type, name, version, status, revision, schema_json, sop_markdown, change_summary, created_by, published_by, published_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('skill_package')) {
        insSkill.run(
          r.id,
          r.package_code,
          r.package_type,
          r.name,
          r.version,
          r.status,
          Number(r.revision ?? 1),
          jsonValueToSqliteText(r.schema_json, '{}'),
          r.sop_markdown ?? '',
          r.change_summary ?? null,
          r.created_by,
          r.published_by ?? null,
          pgTimestampToSqliteUtc(r.published_at),
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const insStage = sqliteDb.prepare(
        `INSERT INTO stage_definition (stage_code, name, sort_order, is_active, revision, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('stage_definition')) {
        insStage.run(
          r.stage_code,
          r.name,
          Number(r.sort_order),
          booleanToSqliteInt(r.is_active),
          Number(r.revision ?? 1),
          r.updated_by ?? null,
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const insBind = sqliteDb.prepare(
        `INSERT INTO stage_review_binding (stage_code, package_code, sort_order) VALUES (?, ?, ?)`,
      );
      for (const r of rowsOf('stage_review_binding')) {
        insBind.run(r.stage_code, r.package_code, Number(r.sort_order));
      }

      // Two-phase insert for project.current_node_id
      const projectRows = rowsOf('project');
      const insProj = sqliteDb.prepare(
        `INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, current_node_id, status, visibility_scope, meta_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
      );
      for (const r of projectRows) {
        insProj.run(
          r.id,
          r.project_code,
          r.name,
          r.description ?? null,
          r.dept_code,
          r.industry_code,
          r.owner_id,
          r.status,
          r.visibility_scope,
          jsonValueToSqliteText(r.meta_json, '{}'),
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const insMember = sqliteDb.prepare(
        `INSERT INTO project_member (id, project_id, user_id, project_role, created_at) VALUES (?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('project_member')) {
        insMember.run(r.id, r.project_id, r.user_id, r.project_role, pgTimestampToSqliteUtc(r.created_at));
      }

      const insNode = sqliteDb.prepare(
        `INSERT INTO project_node (id, project_id, stage_code, stage_name, stage_order, node_status, submitted_by, submitted_at, completed_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('project_node')) {
        insNode.run(
          r.id,
          r.project_id,
          r.stage_code,
          r.stage_name,
          Number(r.stage_order),
          r.node_status,
          r.submitted_by ?? null,
          pgTimestampToSqliteUtc(r.submitted_at),
          pgTimestampToSqliteUtc(r.completed_at),
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const updProjNode = sqliteDb.prepare(`UPDATE project SET current_node_id = ? WHERE id = ?`);
      for (const r of projectRows) {
        if (r.current_node_id) updProjNode.run(r.current_node_id, r.id);
      }

      // Two-phase insert for review_task.current_round_id
      const taskRows = rowsOf('review_task');
      const insTask = sqliteDb.prepare(
        `INSERT INTO review_task (id, project_id, node_id, package_code, display_name, sort_order, rubric_package_id, status, current_round_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      );
      for (const r of taskRows) {
        insTask.run(
          r.id,
          r.project_id,
          r.node_id,
          r.package_code,
          r.display_name,
          Number(r.sort_order),
          r.rubric_package_id ?? null,
          r.status,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const insRound = sqliteDb.prepare(
        `INSERT INTO review_round (id, task_id, round_no, rubric_package_id, score_cap, pass_score, status, submitted_expert_count, avg_score, final_score, is_capped, is_passed, summary_comment, completed_by, completed_at, void_reason, voided_by, voided_at, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('review_round')) {
        insRound.run(
          r.id,
          r.task_id,
          Number(r.round_no),
          r.rubric_package_id,
          Number(r.score_cap),
          Number(r.pass_score),
          r.status,
          r.submitted_expert_count ?? null,
          r.avg_score === null || r.avg_score === undefined ? null : Number(r.avg_score),
          r.final_score === null || r.final_score === undefined ? null : Number(r.final_score),
          r.is_capped === null || r.is_capped === undefined ? null : booleanToSqliteInt(r.is_capped),
          r.is_passed === null || r.is_passed === undefined ? null : booleanToSqliteInt(r.is_passed),
          r.summary_comment ?? null,
          r.completed_by ?? null,
          pgTimestampToSqliteUtc(r.completed_at),
          r.void_reason ?? null,
          r.voided_by ?? null,
          pgTimestampToSqliteUtc(r.voided_at),
          r.created_by,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const updTaskRound = sqliteDb.prepare(`UPDATE review_task SET current_round_id = ? WHERE id = ?`);
      for (const r of taskRows) {
        if (r.current_round_id) updTaskRound.run(r.current_round_id, r.id);
      }

      const insExp = sqliteDb.prepare(
        `INSERT INTO review_round_expert (id, round_id, user_id, assign_mode, status, replaced_by_user_id, replace_reason, assigned_by, assigned_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('review_round_expert')) {
        insExp.run(
          r.id,
          r.round_id,
          r.user_id,
          r.assign_mode,
          r.status,
          r.replaced_by_user_id ?? null,
          r.replace_reason ?? null,
          r.assigned_by,
          pgTimestampToSqliteUtc(r.assigned_at),
        );
      }

      const insSub = sqliteDb.prepare(
        `INSERT INTO review_submission (id, round_id, reviewer_type, reviewer_id, agent_trace_id, status, scores_json, total_score, overall_comment, evidence_refs, return_count, last_return_reason, submitted_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('review_submission')) {
        insSub.run(
          r.id,
          r.round_id,
          r.reviewer_type,
          r.reviewer_id ?? null,
          r.agent_trace_id ?? null,
          r.status,
          jsonValueToSqliteText(r.scores_json, '{"dimensions":[]}'),
          r.total_score === null || r.total_score === undefined ? null : Number(r.total_score),
          r.overall_comment ?? '',
          jsonValueToSqliteText(r.evidence_refs, '[]'),
          Number(r.return_count ?? 0),
          r.last_return_reason ?? null,
          pgTimestampToSqliteUtc(r.submitted_at),
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const insItem = sqliteDb.prepare(
        `INSERT INTO review_score_item (id, submission_id, round_id, project_id, rubric_package_id, reviewer_type, dimension_id, item_id, category_tag, score, max_score, item_comment, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('review_score_item')) {
        insItem.run(
          Number(r.id),
          r.submission_id,
          r.round_id,
          r.project_id,
          r.rubric_package_id,
          r.reviewer_type,
          r.dimension_id,
          r.item_id,
          r.category_tag ?? null,
          Number(r.score),
          Number(r.max_score),
          r.item_comment ?? null,
          pgTimestampToSqliteUtc(r.created_at),
        );
      }

      const insArt = sqliteDb.prepare(
        `INSERT INTO artifact (id, project_id, file_name, file_ext, mime_type, file_size_bytes, file_hash, storage_uri, preview_pdf_uri, parsed_markdown_uri, parse_status, uploaded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('artifact')) {
        insArt.run(
          r.id,
          r.project_id,
          r.file_name,
          r.file_ext,
          r.mime_type,
          Number(r.file_size_bytes),
          r.file_hash,
          r.storage_uri,
          r.preview_pdf_uri ?? null,
          r.parsed_markdown_uri ?? null,
          r.parse_status,
          r.uploaded_by,
          pgTimestampToSqliteUtc(r.created_at),
        );
      }

      const insRoundArt = sqliteDb.prepare(`INSERT INTO review_round_artifact (round_id, artifact_id) VALUES (?, ?)`);
      for (const r of rowsOf('review_round_artifact')) {
        insRoundArt.run(r.round_id, r.artifact_id);
      }

      const insJob = sqliteDb.prepare(
        `INSERT INTO async_job (id, job_type, payload_json, status, attempts, max_attempts, run_after, locked_at, locked_by, heartbeat_at, result_json, last_error, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('async_job')) {
        insJob.run(
          Number(r.id),
          r.job_type,
          jsonValueToSqliteText(r.payload_json, '{}'),
          r.status,
          Number(r.attempts),
          Number(r.max_attempts),
          pgTimestampToSqliteUtc(r.run_after),
          pgTimestampToSqliteUtc(r.locked_at),
          r.locked_by ?? null,
          pgTimestampToSqliteUtc(r.heartbeat_at),
          r.result_json === null || r.result_json === undefined ? null : jsonValueToSqliteText(r.result_json, 'null'),
          r.last_error ?? null,
          r.created_by ?? null,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const insOutbox = sqliteDb.prepare(
        `INSERT INTO domain_event_outbox (id, event_type, aggregate_type, aggregate_id, payload_json, processed_at, attempts, last_error, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('domain_event_outbox')) {
        insOutbox.run(
          Number(r.id),
          r.event_type,
          r.aggregate_type,
          r.aggregate_id,
          jsonValueToSqliteText(r.payload_json, '{}'),
          pgTimestampToSqliteUtc(r.processed_at),
          Number(r.attempts),
          r.last_error ?? null,
          pgTimestampToSqliteUtc(r.created_at),
        );
      }

      // Domain C
      const insTrace = sqliteDb.prepare(
        `INSERT INTO agent_run_trace (id, trace_id, agent_type, business_ref_id, triggered_by, model_config_id, model_name, skill_package_id, ontology_version, status, input_snapshot, steps_json, output_json, retry_count, prompt_tokens, completion_tokens, latency_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('agent_run_trace')) {
        insTrace.run(
          r.id,
          r.trace_id,
          r.agent_type,
          r.business_ref_id ?? null,
          r.triggered_by ?? null,
          r.model_config_id ?? null,
          r.model_name,
          r.skill_package_id ?? null,
          r.ontology_version ?? null,
          r.status,
          jsonValueToSqliteText(r.input_snapshot, '{}'),
          jsonValueToSqliteText(r.steps_json, '[]'),
          r.output_json === null || r.output_json === undefined ? null : jsonValueToSqliteText(r.output_json, 'null'),
          Number(r.retry_count ?? 0),
          Number(r.prompt_tokens ?? 0),
          Number(r.completion_tokens ?? 0),
          r.latency_ms ?? null,
          pgTimestampToSqliteUtc(r.created_at),
        );
      }

      const insCase = sqliteDb.prepare(
        `INSERT INTO agent_eval_case (id, agent_type, case_name, source_trace_id, input_payload, expected_output, eval_criteria_json, is_active, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('agent_eval_case')) {
        insCase.run(
          r.id,
          r.agent_type,
          r.case_name,
          r.source_trace_id ?? null,
          jsonValueToSqliteText(r.input_payload, '{}'),
          jsonValueToSqliteText(r.expected_output, '{}'),
          jsonValueToSqliteText(r.eval_criteria_json, '{}'),
          booleanToSqliteInt(r.is_active),
          r.created_by,
          pgTimestampToSqliteUtc(r.created_at),
        );
      }

      const insRun = sqliteDb.prepare(
        `INSERT INTO agent_eval_run (id, agent_type, target_model_config_id, target_model_name, target_skill_id, total_cases, passed_cases, metrics_json, case_results_json, triggered_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('agent_eval_run')) {
        insRun.run(
          r.id,
          r.agent_type,
          r.target_model_config_id ?? null,
          r.target_model_name,
          r.target_skill_id ?? null,
          Number(r.total_cases),
          Number(r.passed_cases),
          jsonValueToSqliteText(r.metrics_json, '{}'),
          jsonValueToSqliteText(r.case_results_json, '[]'),
          r.triggered_by,
          pgTimestampToSqliteUtc(r.created_at),
        );
      }
    });

    // Post-export integrity & parity checks
    const integrity = sqliteDb.prepare('PRAGMA integrity_check;').get() as { integrity_check: string };
    if (integrity.integrity_check !== 'ok') {
      throw new Error(`导出 SQLite 完整性校验失败: ${integrity.integrity_check}`);
    }
    const fkIssues = sqliteDb.prepare('PRAGMA foreign_key_check;').all();
    if (fkIssues.length > 0) {
      throw new Error(`导出 SQLite 外键校验发现 ${fkIssues.length} 条异常`);
    }

    for (const tbl of V1_TABLE_TOPOLOGY) {
      const sqCount = (sqliteDb.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get() as { c: number }).c;
      const pgCount = rowsOf(tbl).length;
      if (sqCount !== pgCount) {
        throw new Error(`导出核对失败: 表 ${tbl} 行数不一致 (PG=${pgCount}, SQLite=${sqCount})`);
      }
    }

    const sqSum = (
      sqliteDb.prepare(`SELECT COALESCE(SUM(final_score), 0) AS s FROM review_round WHERE status = 'COMPLETED'`).get() as {
        s: number;
      }
    ).s;
    if (Math.abs(sqSum - snapshot.sumFinalScore) > 0.01) {
      throw new Error(`导出核对失败: COMPLETED final_score 汇总不一致 (PG=${snapshot.sumFinalScore}, SQLite=${sqSum})`);
    }

    console.log(`PostgreSQL 17 -> V0 SQLite rollback snapshot exported and verified at ${targetPath}`);
  } finally {
    sqliteDb.close();
    await sql.end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error('export-pg-to-sqlite failed:', err);
  process.exit(1);
});
