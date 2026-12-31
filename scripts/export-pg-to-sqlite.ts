import 'dotenv/config';
import fs from 'node:fs';
import path from 'pathe';
import postgres from 'postgres';
import {
  booleanToSqliteInt,
  jsonValueToSqliteText,
  pgTimestampToSqliteUtc,
} from '../packages/db/src/pg/converters.ts';
import { openDatabase, withTransaction } from '../packages/db/src/sqlite/connection.ts';
import { runMigrations } from '../packages/db/src/sqlite/migrate.ts';
import {
  listTablesInForeignKeyOrder,
  parentsFirst,
  parentsFirstBy,
  PRESET_ROW_TABLES,
} from '../packages/db/src/sqlite/tables.ts';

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
    const tables = listTablesInForeignKeyOrder(sqliteDb);

    const snapshot = await sql.begin('ISOLATION LEVEL REPEATABLE READ READ ONLY', async (tx) => {
      const data = new Map<string, Array<Record<string, any>>>();
      for (const tbl of tables) {
        const rows = await tx.unsafe<Array<Record<string, any>>>(`SELECT * FROM ${tbl}`);
        data.set(tbl, rows);
      }
      const sumRows = await tx<{ total_score: string }[]>`
        SELECT COALESCE(SUM(final_score), 0)::text AS total_score FROM review_execution WHERE lifecycle_status = 'COMPLETED' AND is_revoked = FALSE
      `;
      return { data, sumFinalScore: Number(sumRows[0]?.total_score ?? 0) };
    });

    const rowsOf = (tbl: string) => snapshot.data.get(tbl) ?? [];

    withTransaction(sqliteDb, () => {
      const insUser = sqliteDb.prepare(
        `INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, job_grade, account_kind, is_leader, is_biz_admin, is_expert, status, failed_login_attempts, locked_until, must_change_pwd, last_login_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          r.job_grade ?? null,
          r.account_kind,
          booleanToSqliteInt(r.is_leader),
          booleanToSqliteInt(r.is_biz_admin),
          booleanToSqliteInt(r.is_expert),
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
        `INSERT INTO ai_model_config (id, display_name, provider_type, capability_type, base_url, api_key_encrypted, api_key_mask, model_name, default_params_json, timeout_ms, is_active, priority, last_tested_at, last_test_status, last_test_latency_ms, last_call_ok_at, last_call_failed_at, last_call_error, consecutive_call_failures, created_by, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          Number(r.priority ?? 100),
          pgTimestampToSqliteUtc(r.last_tested_at),
          r.last_test_status ?? null,
          r.last_test_latency_ms ?? null,
          pgTimestampToSqliteUtc(r.last_call_ok_at),
          pgTimestampToSqliteUtc(r.last_call_failed_at),
          r.last_call_error ?? null,
          Number(r.consecutive_call_failures ?? 0),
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

      // 预设行先清掉，再复制源库的全部行
      for (const tbl of PRESET_ROW_TABLES) sqliteDb.prepare(`DELETE FROM ${tbl}`).run();

      // 模板与目录
      const insMetaTask = sqliteDb.prepare(
        `INSERT INTO meta_task_template (code, name, actor, provides_json, cites_json, condition, completion_mode, notify_roles_json, notify_at, note, material_role, sort_order, is_active, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('meta_task_template')) {
        insMetaTask.run(
          r.code,
          r.name,
          r.actor,
          jsonValueToSqliteText(r.provides_json, '[]'),
          jsonValueToSqliteText(r.cites_json, '[]'),
          r.condition ?? null,
          r.completion_mode,
          jsonValueToSqliteText(r.notify_roles_json, '[]'),
          r.notify_at ?? null,
          r.note ?? null,
          r.material_role ?? null,
          Number(r.sort_order ?? 1),
          booleanToSqliteInt(r.is_active),
          r.updated_by ?? null,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      const insCommonFlow = sqliteDb.prepare(
        `INSERT INTO common_flow (task_kind, preset_meta_tasks_json, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('common_flow')) {
        insCommonFlow.run(
          r.task_kind,
          jsonValueToSqliteText(r.preset_meta_tasks_json, '[]'),
          r.updated_by ?? null,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      // 材料名录与材料集（任务模板引用材料集，先写）
      const insMaterialKind = sqliteDb.prepare(
        `INSERT INTO material_kind (code, name, tags_json, default_submitter, suggested_stages_json, suggested_task_kinds_json, condition, note, sort_order, is_active, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('material_kind')) {
        insMaterialKind.run(
          r.code,
          r.name,
          jsonValueToSqliteText(r.tags_json, '[]'),
          r.default_submitter,
          jsonValueToSqliteText(r.suggested_stages_json, '[]'),
          jsonValueToSqliteText(r.suggested_task_kinds_json, '[]'),
          r.condition ?? null,
          r.note ?? null,
          Number(r.sort_order ?? 1),
          booleanToSqliteInt(r.is_active),
          r.updated_by ?? null,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      const insMaterialSet = sqliteDb.prepare(
        `INSERT INTO material_set (code, name, description, sort_order, is_active, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('material_set')) {
        insMaterialSet.run(
          r.code,
          r.name,
          r.description ?? null,
          Number(r.sort_order ?? 1),
          booleanToSqliteInt(r.is_active),
          r.updated_by ?? null,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      const insMaterialSetEntry = sqliteDb.prepare(
        `INSERT INTO material_set_entry (set_code, seq, material_kind_code, required, note)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('material_set_entry')) {
        insMaterialSetEntry.run(
          r.set_code,
          Number(r.seq),
          r.material_kind_code,
          booleanToSqliteInt(r.required),
          r.note ?? null,
        );
      }
      const insReviewModel = sqliteDb.prepare(
        `INSERT INTO review_model (id, code, name, nature, review_mode, max_rounds, score_caps_json, confirm_basis, description, is_active, sort_order, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('review_model')) {
        insReviewModel.run(
          r.id,
          r.code,
          r.name,
          r.nature,
          r.review_mode,
          r.max_rounds === null ? null : Number(r.max_rounds),
          jsonValueToSqliteText(r.score_caps_json, '[]'),
          r.confirm_basis,
          r.description ?? null,
          booleanToSqliteInt(r.is_active),
          Number(r.sort_order ?? 1),
          r.updated_by ?? null,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      // Domain B（五个环节由迁移写入，不复制）
      const insProjectSet = sqliteDb.prepare(
        `INSERT INTO project_set (id, code, name, description, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('project_set')) {
        insProjectSet.run(
          r.id,
          r.code,
          r.name,
          r.description ?? null,
          Number(r.sort_order ?? 1),
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const insProj = sqliteDb.prepare(
        `INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, visibility_scope, project_set_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('project')) {
        insProj.run(
          r.id,
          r.project_code,
          r.name,
          r.description ?? null,
          r.dept_code,
          r.industry_code,
          r.owner_id,
          r.visibility_scope,
          r.project_set_id ?? null,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const insMember = sqliteDb.prepare(
        `INSERT INTO project_member (id, project_id, user_id, project_role, created_at) VALUES (?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('project_member')) {
        insMember.run(
          r.id,
          r.project_id,
          r.user_id,
          r.project_role,
          pgTimestampToSqliteUtc(r.created_at),
        );
      }

      const actRows = rowsOf('activity');
      const insAct = sqliteDb.prepare(
        `INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, current_execution_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of actRows) {
        insAct.run(
          r.id,
          r.project_id,
          r.activity_type,
          r.stage_code,
          r.stage_name,
          Number(r.stage_order),
          r.title,
          r.description ?? null,
          Number(r.sort_order),
          jsonValueToSqliteText(r.materials_json, '[]'),
          r.status,
          r.current_execution_id ?? null,
          r.created_by,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      const updActDep = sqliteDb.prepare(
        `UPDATE activity SET depends_on_activity_id = ? WHERE id = ?`,
      );
      for (const r of actRows) {
        if (r.depends_on_activity_id) updActDep.run(r.depends_on_activity_id, r.id);
      }

      // Domain C（评分模型与基线引用评审，评审写入后再写）
      // 任务模板：上级在前；默认评分模型在评分模型写入后再补上
      const insTemplate = sqliteDb.prepare(
        `INSERT INTO task_template (code, name, task_kind, parent_code, sort_order, is_required, predecessor_codes_json, check_kind, confirm_options_json, exit_codes_json, default_review_model_id, default_material_set_code, uses_common_flow, preset_meta_tasks_json, is_active, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of parentsFirst(
        rowsOf('task_template') as Array<Record<string, any> & { code: string }>,
      )) {
        insTemplate.run(
          r.code,
          r.name,
          r.task_kind,
          r.parent_code ?? null,
          Number(r.sort_order ?? 1),
          booleanToSqliteInt(r.is_required),
          jsonValueToSqliteText(r.predecessor_codes_json, '[]'),
          r.check_kind ?? null,
          jsonValueToSqliteText(r.confirm_options_json, '[]'),
          jsonValueToSqliteText(r.exit_codes_json, '[]'),
          r.default_review_model_id ?? null,
          r.default_material_set_code ?? null,
          booleanToSqliteInt(r.uses_common_flow),
          jsonValueToSqliteText(r.preset_meta_tasks_json, '[]'),
          booleanToSqliteInt(r.is_active),
          r.updated_by ?? null,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      // 评审，评审写入后再补上评审项的 review_id；所属的评审任务不设外键，照搬
      const insReview = sqliteDb.prepare(
        `INSERT INTO review (id, review_code, title, kind_code, stage_code, task_id, derived_from_review_id, review_model_id, review_rule_json, materials_json, status, dispatch_params_json, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('review')) {
        insReview.run(
          r.id,
          r.review_code,
          r.title,
          r.kind_code,
          r.stage_code,
          r.task_id ?? null,
          null,
          r.review_model_id ?? null,
          r.review_rule_json === null || r.review_rule_json === undefined
            ? null
            : jsonValueToSqliteText(r.review_rule_json, 'null'),
          jsonValueToSqliteText(r.materials_json, '[]'),
          r.status,
          r.dispatch_params_json === null || r.dispatch_params_json === undefined
            ? null
            : jsonValueToSqliteText(r.dispatch_params_json, 'null'),
          r.created_by,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      // 派生来源指向评审自身，全部写入后再补上
      const updReviewDerived = sqliteDb.prepare(
        `UPDATE review SET derived_from_review_id = ? WHERE id = ?`,
      );
      for (const r of rowsOf('review')) {
        if (r.derived_from_review_id) updReviewDerived.run(r.derived_from_review_id, r.id);
      }
      // 评分模型与基线：基线的复制来源指向基线自身，全部写入后再补上
      const insRubric = sqliteDb.prepare(
        `INSERT INTO rubric (id, code, name, bound_review_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('rubric')) {
        insRubric.run(
          r.id,
          r.code,
          r.name,
          r.bound_review_id ?? null,
          r.created_by,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      const updTemplateRubric = sqliteDb.prepare(
        `UPDATE task_template SET default_rubric_id = ? WHERE code = ?`,
      );
      for (const r of rowsOf('task_template')) {
        if (r.default_rubric_id) updTemplateRubric.run(r.default_rubric_id, r.code);
      }
      const insBaseline = sqliteDb.prepare(
        `INSERT INTO rubric_baseline (id, rubric_id, kind, review_id, frozen_at, revision, confirmed_by, confirmed_at, confirmed_revision, copied_from_baseline_id, source_type, source_meta_json, schema_json, sop_markdown, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('rubric_baseline')) {
        insBaseline.run(
          r.id,
          r.rubric_id,
          r.kind,
          r.review_id ?? null,
          pgTimestampToSqliteUtc(r.frozen_at),
          Number(r.revision),
          r.confirmed_by ?? null,
          pgTimestampToSqliteUtc(r.confirmed_at),
          r.confirmed_revision === null || r.confirmed_revision === undefined
            ? null
            : Number(r.confirmed_revision),
          r.source_type,
          jsonValueToSqliteText(r.source_meta_json, '{}'),
          jsonValueToSqliteText(r.schema_json, '{}'),
          r.sop_markdown ?? '',
          r.created_by,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      const updBaselineCopied = sqliteDb.prepare(
        `UPDATE rubric_baseline SET copied_from_baseline_id = ? WHERE id = ?`,
      );
      for (const r of rowsOf('rubric_baseline')) {
        if (r.copied_from_baseline_id) updBaselineCopied.run(r.copied_from_baseline_id, r.id);
      }
      const insCodeSeq = sqliteDb.prepare(
        `INSERT INTO review_code_seq (year, last_seq) VALUES (?, ?)`,
      );
      for (const r of rowsOf('review_code_seq')) {
        insCodeSeq.run(Number(r.year), Number(r.last_seq));
      }
      const updActReview = sqliteDb.prepare(`UPDATE activity SET review_id = ? WHERE id = ?`);
      for (const r of actRows) {
        if (r.review_id) updActReview.run(r.review_id, r.id);
      }

      const insSpec = sqliteDb.prepare(
        `INSERT INTO review_activity_spec (activity_id, rubric_baseline_id, updated_at)
         VALUES (?, ?, ?)`,
      );
      for (const r of rowsOf('review_activity_spec')) {
        insSpec.run(
          r.activity_id,
          r.rubric_baseline_id ?? null,
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const execRows = [...rowsOf('review_execution')].sort(
        (a, b) => Number(a.depth) - Number(b.depth),
      );
      const insExec = sqliteDb.prepare(
        `INSERT INTO review_execution (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, revoke_reason, revoked_by, revoked_at, rubric_baseline_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, submitted_expert_count, total_score, final_score, is_capped, overall_score_json, summary_comment, completed_by, completed_at, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of execRows) {
        insExec.run(
          r.id,
          r.activity_id,
          r.parent_execution_id ?? null,
          Number(r.depth),
          Number(r.sequence_no),
          r.lifecycle_status,
          r.outcome ?? null,
          booleanToSqliteInt(r.is_revoked),
          r.revoke_reason ?? null,
          r.revoked_by ?? null,
          pgTimestampToSqliteUtc(r.revoked_at),
          r.rubric_baseline_id ?? null,
          jsonValueToSqliteText(r.rubric_snapshot_json, '{}'),
          r.sop_snapshot ?? '',
          jsonValueToSqliteText(r.materials_snapshot_json, '[]'),
          r.score_cap === null || r.score_cap === undefined ? null : Number(r.score_cap),
          r.submitted_expert_count ?? null,
          r.total_score === null || r.total_score === undefined ? null : Number(r.total_score),
          r.final_score === null || r.final_score === undefined ? null : Number(r.final_score),
          r.is_capped === null || r.is_capped === undefined
            ? null
            : booleanToSqliteInt(r.is_capped),
          r.overall_score_json === null || r.overall_score_json === undefined
            ? null
            : jsonValueToSqliteText(r.overall_score_json, 'null'),
          r.summary_comment ?? null,
          r.completed_by ?? null,
          pgTimestampToSqliteUtc(r.completed_at),
          r.created_by,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }

      const insExp = sqliteDb.prepare(
        `INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, replaced_by_user_id, replace_reason, assigned_by, assigned_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('review_execution_expert')) {
        insExp.run(
          r.id,
          r.execution_id,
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
        `INSERT INTO review_submission (id, execution_id, expert_id, score_json, overall_comment, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('review_submission')) {
        insSub.run(
          r.id,
          r.execution_id,
          r.expert_id,
          jsonValueToSqliteText(r.score_json, '{"items":[],"overallComment":""}'),
          r.overall_comment ?? '',
          pgTimestampToSqliteUtc(r.submitted_at),
        );
      }

      const insObjective = sqliteDb.prepare(
        `INSERT INTO review_execution_objective (execution_id, item_id, not_applicable, target_count, actual_count, result_score, result_passed, comment, entered_by, entered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('review_execution_objective')) {
        insObjective.run(
          r.execution_id,
          r.item_id,
          booleanToSqliteInt(r.not_applicable === true),
          r.target_count === null || r.target_count === undefined ? null : Number(r.target_count),
          r.actual_count === null || r.actual_count === undefined ? null : Number(r.actual_count),
          r.result_score === null || r.result_score === undefined ? null : Number(r.result_score),
          r.result_passed === null || r.result_passed === undefined
            ? null
            : booleanToSqliteInt(r.result_passed),
          r.comment ?? '',
          r.entered_by,
          pgTimestampToSqliteUtc(r.entered_at),
        );
      }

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
          r.output_json === null || r.output_json === undefined
            ? null
            : jsonValueToSqliteText(r.output_json, 'null'),
          Number(r.retry_count ?? 0),
          Number(r.prompt_tokens ?? 0),
          Number(r.completion_tokens ?? 0),
          r.latency_ms ?? null,
          pgTimestampToSqliteUtc(r.created_at),
        );
      }

      // 通用任务与任务内的项目
      const insTask = sqliteDb.prepare(
        `INSERT INTO review_assignment (id, task_type, title, assignee_id, assignee_role, source_type, source_id, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('review_assignment')) {
        insTask.run(
          r.id,
          r.task_type,
          r.title,
          r.assignee_id,
          r.assignee_role ?? 'EXPERT',
          r.source_type,
          r.source_id,
          r.status,
          r.created_by,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      const insTaskProject = sqliteDb.prepare(
        `INSERT INTO review_assignment_project (task_id, project_id, sort_order) VALUES (?, ?, ?)`,
      );
      for (const r of rowsOf('review_assignment_project')) {
        insTaskProject.run(r.task_id, r.project_id, Number(r.sort_order ?? 0));
      }

      // 项目集的任务（上级在前）、元任务与材料清单
      const insProjectTask = sqliteDb.prepare(
        `INSERT INTO task (id, project_set_id, template_code, parent_id, name, task_kind, check_kind, sort_order, is_required, confirm_options_json, exit_task_ids_json, predecessor_ids_json, review_model_id, rubric_id, started_at, created_by, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of parentsFirstBy(
        rowsOf('task'),
        (x) => String(x.id),
        (x) => (x.parent_id ? String(x.parent_id) : null),
      )) {
        insProjectTask.run(
          r.id,
          r.project_set_id,
          r.template_code,
          r.parent_id ?? null,
          r.name,
          r.task_kind,
          r.check_kind ?? null,
          Number(r.sort_order ?? 1),
          booleanToSqliteInt(r.is_required),
          jsonValueToSqliteText(r.confirm_options_json, '[]'),
          jsonValueToSqliteText(r.exit_task_ids_json, '[]'),
          jsonValueToSqliteText(r.predecessor_ids_json, '[]'),
          r.review_model_id ?? null,
          r.rubric_id ?? null,
          r.started_at ? pgTimestampToSqliteUtc(r.started_at) : null,
          r.created_by ?? null,
          r.updated_by ?? null,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      const insMetaTaskRow = sqliteDb.prepare(
        `INSERT INTO meta_task (id, task_id, template_code, phase, sort_order, name, actor, provides_json, cites_json, condition, completion_mode, notify_roles_json, notify_at, notify_member_scope, notify_admin_ids_json, note, material_role, is_required, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('meta_task')) {
        insMetaTaskRow.run(
          r.id,
          r.task_id,
          r.template_code ?? null,
          r.phase ?? null,
          Number(r.sort_order ?? 1),
          r.name,
          r.actor,
          jsonValueToSqliteText(r.provides_json, '[]'),
          jsonValueToSqliteText(r.cites_json, '[]'),
          r.condition ?? null,
          r.completion_mode,
          jsonValueToSqliteText(r.notify_roles_json, '[]'),
          r.notify_at ?? null,
          r.notify_member_scope ?? 'ALL',
          jsonValueToSqliteText(r.notify_admin_ids_json, '[]'),
          r.note ?? null,
          r.material_role ?? null,
          booleanToSqliteInt(r.is_required),
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      const insMaterialList = sqliteDb.prepare(
        `INSERT INTO material_list (id, task_id, source_set_code, status, published_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('material_list')) {
        insMaterialList.run(
          r.id,
          r.task_id,
          r.source_set_code ?? null,
          r.status,
          r.published_at ? pgTimestampToSqliteUtc(r.published_at) : null,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      const insMaterialListEntry = sqliteDb.prepare(
        `INSERT INTO material_list_entry (list_id, seq, material_kind_code, submitter, required, note)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('material_list_entry')) {
        insMaterialListEntry.run(
          r.list_id,
          Number(r.seq),
          r.material_kind_code,
          r.submitter,
          booleanToSqliteInt(r.required),
          r.note ?? null,
        );
      }

      // 项目的资料（文件在存储目录里，按 storage_path 对应，随存储目录一并迁移）
      const insMaterial = sqliteDb.prepare(
        `INSERT INTO material (id, project_id, material_kind_code, series_id, version_no, title, form, url, file_name, file_size, mime_type, checksum, storage_path, note, uploaded_by, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('material')) {
        insMaterial.run(
          r.id,
          r.project_id,
          r.material_kind_code,
          r.series_id,
          Number(r.version_no),
          r.title,
          r.form,
          r.url ?? null,
          r.file_name ?? null,
          r.file_size === null || r.file_size === undefined ? null : Number(r.file_size),
          r.mime_type ?? null,
          r.checksum ?? null,
          r.storage_path ?? null,
          r.note ?? null,
          r.uploaded_by,
          pgTimestampToSqliteUtc(r.uploaded_at),
        );
      }

      // 评审会与日程（日程引用评审会、评审项与开评的那一次）
      const insReviewSession = sqliteDb.prepare(
        `INSERT INTO review_session (id, review_id, seq, title, scheduled_at, mode, location, note, notice_sent_at, notice_stale, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('review_session')) {
        insReviewSession.run(
          r.id,
          r.review_id,
          Number(r.seq),
          r.title,
          pgTimestampToSqliteUtc(r.scheduled_at),
          r.mode ?? null,
          r.location ?? null,
          r.note ?? null,
          pgTimestampToSqliteUtc(r.notice_sent_at),
          r.notice_stale ? 1 : 0,
          r.created_by,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.updated_at),
        );
      }
      const insSessionItem = sqliteDb.prepare(
        `INSERT INTO review_session_item (id, session_id, activity_id, planned_at, execution_id, started_at, cancelled_at, cancelled_by, cancel_reason, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('review_session_item')) {
        insSessionItem.run(
          r.id,
          r.session_id,
          r.activity_id,
          pgTimestampToSqliteUtc(r.planned_at),
          r.execution_id ?? null,
          pgTimestampToSqliteUtc(r.started_at),
          pgTimestampToSqliteUtc(r.cancelled_at),
          r.cancelled_by ?? null,
          r.cancel_reason ?? null,
          r.created_by,
          pgTimestampToSqliteUtc(r.created_at),
        );
      }

      // 任务项结论（更正指向上一条，上一条先写）与不可撤销的项目终止登记
      const insConclusion = sqliteDb.prepare(
        `INSERT INTO task_item_conclusion (id, task_id, project_id, conclusion_kind, result, material_refs_json, note, supersedes_id, registered_by, registered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of parentsFirstBy(
        rowsOf('task_item_conclusion'),
        (r) => String(r.id),
        (r) => (r.supersedes_id ? String(r.supersedes_id) : null),
      )) {
        insConclusion.run(
          r.id,
          r.task_id ?? null,
          r.project_id,
          r.conclusion_kind,
          r.result,
          jsonValueToSqliteText(r.material_refs_json, '[]'),
          r.note ?? null,
          r.supersedes_id ?? null,
          r.registered_by,
          pgTimestampToSqliteUtc(r.registered_at),
        );
      }
      const insTermination = sqliteDb.prepare(
        `INSERT INTO project_termination (id, project_id, termination_kind, reason, material_refs_json, registered_by, registered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('project_termination')) {
        insTermination.run(
          r.id,
          r.project_id,
          r.termination_kind,
          r.reason,
          jsonValueToSqliteText(r.material_refs_json, '[]'),
          r.registered_by,
          pgTimestampToSqliteUtc(r.registered_at),
        );
      }

      // 任务项与元任务的完成记录
      const insTaskItem = sqliteDb.prepare(
        `INSERT INTO task_item (task_id, project_id, completed_at, completed_by, removed_at, removed_by, removed_reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('task_item')) {
        insTaskItem.run(
          r.task_id,
          r.project_id,
          r.completed_at ? pgTimestampToSqliteUtc(r.completed_at) : null,
          r.completed_by ?? null,
          r.removed_at ? pgTimestampToSqliteUtc(r.removed_at) : null,
          r.removed_by ?? null,
          r.removed_reason ?? null,
          pgTimestampToSqliteUtc(r.created_at),
        );
      }
      const insMetaTaskProgress = sqliteDb.prepare(
        `INSERT INTO meta_task_progress (id, meta_task_id, project_id, completed_at, completed_by, note)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('meta_task_progress')) {
        insMetaTaskProgress.run(
          r.id,
          r.meta_task_id,
          r.project_id ?? null,
          pgTimestampToSqliteUtc(r.completed_at),
          r.completed_by ?? null,
          r.note ?? null,
        );
      }

      // 看板 AI 分析存档
      const insAnalysis = sqliteDb.prepare(
        `INSERT INTO dashboard_analysis (id, scope_type, scope_key, scope_json, data_fingerprint, input_snapshot_json, output_json, model_name, trace_record_id, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rowsOf('dashboard_analysis')) {
        insAnalysis.run(
          r.id,
          r.scope_type,
          r.scope_key,
          jsonValueToSqliteText(r.scope_json, '{}'),
          r.data_fingerprint,
          jsonValueToSqliteText(r.input_snapshot_json, '{}'),
          jsonValueToSqliteText(r.output_json, '{}'),
          r.model_name,
          r.trace_record_id ?? null,
          r.created_by,
          pgTimestampToSqliteUtc(r.created_at),
        );
      }

      // 长任务（评分模型 AI 调整、Excel 导入的进度与结果）
      const insLongJob = sqliteDb.prepare(
        `INSERT INTO long_job (id, kind, status, target_type, target_id, progress_json, result_json, error_message, trace_id, created_by, created_at, heartbeat_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const jsonTextOrNull = (raw: unknown) =>
        raw == null ? null : jsonValueToSqliteText(raw, 'null');
      for (const r of rowsOf('long_job')) {
        insLongJob.run(
          r.id,
          r.kind,
          r.status,
          r.target_type,
          r.target_id,
          jsonTextOrNull(r.progress_json),
          jsonTextOrNull(r.result_json),
          r.error_message ?? null,
          r.trace_id,
          r.created_by,
          pgTimestampToSqliteUtc(r.created_at),
          pgTimestampToSqliteUtc(r.heartbeat_at),
          pgTimestampToSqliteUtc(r.finished_at),
        );
      }
    });

    const integrity = sqliteDb.prepare('PRAGMA integrity_check;').get() as {
      integrity_check: string;
    };
    if (integrity.integrity_check !== 'ok') {
      throw new Error(`导出 SQLite 完整性校验失败: ${integrity.integrity_check}`);
    }
    const fkIssues = sqliteDb.prepare('PRAGMA foreign_key_check;').all();
    if (fkIssues.length > 0) {
      throw new Error(`导出 SQLite 外键校验发现 ${fkIssues.length} 条异常`);
    }

    for (const tbl of tables) {
      const sqCount = (sqliteDb.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get() as { c: number })
        .c;
      const pgCount = rowsOf(tbl).length;
      if (sqCount !== pgCount) {
        throw new Error(`导出核对失败: 表 ${tbl} 行数不一致 (PG=${pgCount}, SQLite=${sqCount})`);
      }
    }

    const sqSum = (
      sqliteDb
        .prepare(
          `SELECT COALESCE(SUM(final_score), 0) AS s FROM review_execution WHERE lifecycle_status = 'COMPLETED' AND is_revoked = 0`,
        )
        .get() as { s: number }
    ).s;
    if (Math.abs(sqSum - snapshot.sumFinalScore) > 0.01) {
      throw new Error(
        `导出核对失败: COMPLETED final_score 汇总不一致 (PG=${snapshot.sumFinalScore}, SQLite=${sqSum})`,
      );
    }

    console.log(`PostgreSQL 17 -> SQLite rollback snapshot exported and verified at ${targetPath}`);
  } finally {
    sqliteDb.close();
    await sql.end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error('export-pg-to-sqlite failed:', err);
  process.exit(1);
});
