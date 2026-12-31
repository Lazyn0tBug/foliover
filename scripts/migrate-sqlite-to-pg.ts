import 'dotenv/config';
import path from 'pathe';
import { DatabaseSync } from 'node:sqlite';
import postgres from 'postgres';
import {
  SERIAL_IDENTITY_TABLES,
  parseJsonSafe,
  sqliteIntToBoolean,
  sqliteTextToPgTimestamp,
} from '../packages/db/src/pg/converters.ts';
import { runPgMigrations } from '../packages/db/src/pg/migrate.ts';
import {
  FIXED_ROW_TABLES,
  PRESET_ROW_TABLES,
  listTablesInForeignKeyOrder,
  parentsFirst,
  parentsFirstBy,
} from '../packages/db/src/sqlite/tables.ts';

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
    const integrity = sqliteDb.prepare('PRAGMA integrity_check;').get() as {
      integrity_check: string;
    };
    if (integrity.integrity_check !== 'ok') {
      throw new Error(`源 SQLite 完整性校验失败: ${integrity.integrity_check}`);
    }
    const fkIssues = sqliteDb.prepare('PRAGMA foreign_key_check;').all();
    if (fkIssues.length > 0) {
      throw new Error(`源 SQLite 外键校验存在 ${fkIssues.length} 条异常`);
    }

    const nonMockModels = sqliteDb
      .prepare(`SELECT COUNT(*) AS c FROM ai_model_config WHERE base_url NOT LIKE 'mock://%'`)
      .get() as { c: number };
    if (nonMockModels.c > 0 && !process.env.APP_MASTER_KEY) {
      throw new Error('检测到已配置的真实模型密文，请确认目标环境也设置了相同的 APP_MASTER_KEY');
    }

    const tables = listTablesInForeignKeyOrder(sqliteDb);
    const sourceCounts = new Map<string, number>();
    for (const tbl of tables) {
      const row = sqliteDb.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get() as { c: number };
      sourceCounts.set(tbl, row.c);
    }
    const sqliteSumRow = sqliteDb
      .prepare(
        `SELECT COALESCE(SUM(final_score), 0) AS total_score FROM review_execution WHERE lifecycle_status = 'COMPLETED' AND is_revoked = 0`,
      )
      .get() as { total_score: number };
    const sqliteInProgressRow = sqliteDb
      .prepare(`SELECT COUNT(*) AS c FROM activity WHERE status = 'IN_PROGRESS'`)
      .get() as { c: number };

    if (dryRun) {
      console.log('Dry-run pre-flight passed. Source SQLite table counts:');
      for (const tbl of tables) {
        console.log(`  - ${tbl}: ${sourceCounts.get(tbl)}`);
      }
      console.log(
        `  COMPLETED active final_score sum: ${sqliteSumRow.total_score}, IN_PROGRESS activities: ${sqliteInProgressRow.c}`,
      );
      return;
    }

    sql = postgres(pgUrl, { max: 1 });
    if (autoMigrate) {
      await runPgMigrations(sql);
    }

    for (const tbl of tables) {
      if (FIXED_ROW_TABLES.has(tbl) || PRESET_ROW_TABLES.has(tbl)) continue;
      const rows = await sql.unsafe<{ c: number }[]>(`SELECT COUNT(*)::int AS c FROM ${tbl}`);
      if ((rows[0]?.c ?? 0) > 0) {
        throw new Error(
          `目标 PostgreSQL 表 ${tbl} 非空（已有 ${rows[0].c} 行），为防误覆盖已中止迁移`,
        );
      }
    }

    const allRows = (tbl: string) =>
      sqliteDb.prepare(`SELECT * FROM ${tbl}`).all() as Array<Record<string, any>>;

    await sql.begin(async (tx) => {
      for (const r of allRows('sys_user')) {
        await tx`
          INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, job_grade, account_kind, is_leader, is_biz_admin, is_expert, status, failed_login_attempts, locked_until, must_change_pwd, last_login_at, created_at, updated_at)
          VALUES (${r.id}, ${r.username}, ${r.password_hash}, ${r.display_name}, ${r.emp_no}, ${r.dept_code}, ${r.industry_code}, ${r.job_grade ?? null}, ${r.account_kind}, ${sqliteIntToBoolean(r.is_leader)}, ${sqliteIntToBoolean(r.is_biz_admin)}, ${sqliteIntToBoolean(r.is_expert)}, ${r.status}, ${r.failed_login_attempts}, ${sqliteTextToPgTimestamp(r.locked_until)}, ${sqliteIntToBoolean(r.must_change_pwd)}, ${sqliteTextToPgTimestamp(r.last_login_at)}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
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
          INSERT INTO ai_model_config (id, display_name, provider_type, capability_type, base_url, api_key_encrypted, api_key_mask, model_name, default_params_json, timeout_ms, is_active, priority, last_tested_at, last_test_status, last_test_latency_ms, last_call_ok_at, last_call_failed_at, last_call_error, consecutive_call_failures, created_by, updated_by, created_at, updated_at)
          VALUES (${r.id}, ${r.display_name}, ${r.provider_type}, ${r.capability_type}, ${r.base_url}, ${r.api_key_encrypted}, ${r.api_key_mask}, ${r.model_name}, ${tx.json(parseJsonSafe(r.default_params_json, {}) as any)}, ${r.timeout_ms}, ${sqliteIntToBoolean(r.is_active)}, ${r.priority ?? 100}, ${sqliteTextToPgTimestamp(r.last_tested_at)}, ${r.last_test_status}, ${r.last_test_latency_ms}, ${sqliteTextToPgTimestamp(r.last_call_ok_at)}, ${sqliteTextToPgTimestamp(r.last_call_failed_at)}, ${r.last_call_error}, ${r.consecutive_call_failures ?? 0}, ${r.created_by}, ${r.updated_by}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('ai_agent_route')) {
        await tx`
          INSERT INTO ai_agent_route (agent_type, description, primary_model_id, fallback_model_id, updated_by, updated_at)
          VALUES (${r.agent_type}, ${r.description}, ${r.primary_model_id}, ${r.fallback_model_id}, ${r.updated_by}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      // 预设行先清掉，再复制源库的全部行
      for (const tbl of PRESET_ROW_TABLES) await tx.unsafe(`DELETE FROM ${tbl}`);

      // 模板与目录
      for (const r of allRows('meta_task_template')) {
        await tx`
          INSERT INTO meta_task_template (code, name, actor, provides_json, cites_json, condition, completion_mode, notify_roles_json, notify_at, note, material_role, sort_order, is_active, updated_by, created_at, updated_at)
          VALUES (${r.code}, ${r.name}, ${r.actor}, ${tx.json(parseJsonSafe(r.provides_json, []) as any)}, ${tx.json(parseJsonSafe(r.cites_json, []) as any)}, ${r.condition ?? null}, ${r.completion_mode}, ${tx.json(parseJsonSafe(r.notify_roles_json, []) as any)}, ${r.notify_at ?? null}, ${r.note ?? null}, ${r.material_role ?? null}, ${r.sort_order ?? 1}, ${sqliteIntToBoolean(r.is_active)}, ${r.updated_by ?? null}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      for (const r of allRows('common_flow')) {
        await tx`
          INSERT INTO common_flow (task_kind, preset_meta_tasks_json, updated_by, created_at, updated_at)
          VALUES (${r.task_kind}, ${tx.json(parseJsonSafe(r.preset_meta_tasks_json, []) as any)}, ${r.updated_by ?? null}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      // 材料名录与材料集（任务模板引用材料集，先写）
      for (const r of allRows('material_kind')) {
        await tx`
          INSERT INTO material_kind (code, name, tags_json, default_submitter, suggested_stages_json, suggested_task_kinds_json, condition, note, sort_order, is_active, updated_by, created_at, updated_at)
          VALUES (${r.code}, ${r.name}, ${tx.json(parseJsonSafe(r.tags_json, []) as any)}, ${r.default_submitter}, ${tx.json(parseJsonSafe(r.suggested_stages_json, []) as any)}, ${tx.json(parseJsonSafe(r.suggested_task_kinds_json, []) as any)}, ${r.condition ?? null}, ${r.note ?? null}, ${r.sort_order ?? 1}, ${sqliteIntToBoolean(r.is_active)}, ${r.updated_by ?? null}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      for (const r of allRows('material_set')) {
        await tx`
          INSERT INTO material_set (code, name, description, sort_order, is_active, updated_by, created_at, updated_at)
          VALUES (${r.code}, ${r.name}, ${r.description ?? null}, ${r.sort_order ?? 1}, ${sqliteIntToBoolean(r.is_active)}, ${r.updated_by ?? null}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      for (const r of allRows('material_set_entry')) {
        await tx`
          INSERT INTO material_set_entry (set_code, seq, material_kind_code, required, note)
          VALUES (${r.set_code}, ${r.seq}, ${r.material_kind_code}, ${sqliteIntToBoolean(r.required)}, ${r.note ?? null})
        `;
      }
      for (const r of allRows('review_model')) {
        await tx`
          INSERT INTO review_model (id, code, name, nature, review_mode, max_rounds, score_caps_json, confirm_basis, description, is_active, sort_order, updated_by, created_at, updated_at)
          VALUES (${r.id}, ${r.code}, ${r.name}, ${r.nature}, ${r.review_mode}, ${r.max_rounds}, ${tx.json(parseJsonSafe(r.score_caps_json, []) as any)}, ${r.confirm_basis}, ${r.description ?? null}, ${sqliteIntToBoolean(r.is_active)}, ${r.sort_order ?? 1}, ${r.updated_by ?? null}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      // Domain B（五个环节由迁移写入，不复制）
      for (const r of allRows('project_set')) {
        await tx`
          INSERT INTO project_set (id, code, name, description, sort_order, created_at, updated_at)
          VALUES (${r.id}, ${r.code}, ${r.name}, ${r.description}, ${r.sort_order ?? 1}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('project')) {
        await tx`
          INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, visibility_scope, project_set_id, created_at, updated_at)
          VALUES (${r.id}, ${r.project_code}, ${r.name}, ${r.description}, ${r.dept_code}, ${r.industry_code}, ${r.owner_id}, ${r.visibility_scope}, ${r.project_set_id ?? null}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('project_member')) {
        await tx`
          INSERT INTO project_member (id, project_id, user_id, project_role, created_at)
          VALUES (${r.id}, ${r.project_id}, ${r.user_id}, ${r.project_role}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      // Activity depends_on_activity_id self-FK safe insert (null first then patch)
      const activityRows = allRows('activity');
      for (const r of activityRows) {
        await tx`
          INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, current_execution_id, created_by, created_at, updated_at)
          VALUES (${r.id}, ${r.project_id}, ${r.activity_type}, ${r.stage_code}, ${r.stage_name}, ${r.stage_order}, ${r.title}, ${r.description}, ${r.sort_order}, NULL, ${tx.json(parseJsonSafe(r.materials_json, []) as any)}, ${r.status}, ${r.current_execution_id}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      for (const r of activityRows) {
        if (r.depends_on_activity_id) {
          await tx`UPDATE activity SET depends_on_activity_id = ${r.depends_on_activity_id} WHERE id = ${r.id}`;
        }
      }

      // Domain C（评分模型与基线引用评审，评审写入后再写）
      // 任务模板：上级在前；默认评分模型在评分模型写入后再补上
      for (const r of parentsFirst(
        allRows('task_template') as Array<Record<string, any> & { code: string }>,
      )) {
        await tx`
          INSERT INTO task_template (code, name, task_kind, parent_code, sort_order, is_required, predecessor_codes_json, check_kind, confirm_options_json, exit_codes_json, default_review_model_id, default_material_set_code, uses_common_flow, preset_meta_tasks_json, is_active, updated_by, created_at, updated_at)
          VALUES (${r.code}, ${r.name}, ${r.task_kind}, ${r.parent_code ?? null}, ${r.sort_order ?? 1}, ${sqliteIntToBoolean(r.is_required ?? 0)}, ${tx.json(parseJsonSafe(r.predecessor_codes_json, []) as any)}, ${r.check_kind ?? null}, ${tx.json(parseJsonSafe(r.confirm_options_json, []) as any)}, ${tx.json(parseJsonSafe(r.exit_codes_json, []) as any)}, ${r.default_review_model_id ?? null}, ${r.default_material_set_code ?? null}, ${sqliteIntToBoolean(r.uses_common_flow)}, ${tx.json(parseJsonSafe(r.preset_meta_tasks_json, []) as any)}, ${sqliteIntToBoolean(r.is_active)}, ${r.updated_by ?? null}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      // 评审，评审写入后再补上评审项的 review_id；所属的评审任务不设外键，照搬
      for (const r of allRows('review')) {
        await tx`
          INSERT INTO review (id, review_code, title, kind_code, stage_code, task_id, review_model_id, review_rule_json, materials_json, status, dispatch_params_json, created_by, created_at, updated_at)
          VALUES (${r.id}, ${r.review_code}, ${r.title}, ${r.kind_code}, ${r.stage_code}, ${r.task_id ?? null}, ${r.review_model_id ?? null}, ${r.review_rule_json ? tx.json(parseJsonSafe(r.review_rule_json, null) as any) : null}, ${tx.json(parseJsonSafe(r.materials_json, []) as any)}, ${r.status}, ${r.dispatch_params_json ? tx.json(parseJsonSafe(r.dispatch_params_json, null) as any) : null}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      // 派生来源指向评审自身，全部写入后再补上；评审编号计数照搬
      for (const r of allRows('review')) {
        if (r.derived_from_review_id) {
          await tx`UPDATE review SET derived_from_review_id = ${r.derived_from_review_id} WHERE id = ${r.id}`;
        }
      }
      // 评分模型与基线：基线的复制来源指向基线自身，全部写入后再补上
      for (const r of allRows('rubric')) {
        await tx`
          INSERT INTO rubric (id, code, name, bound_review_id, created_by, created_at, updated_at)
          VALUES (${r.id}, ${r.code}, ${r.name}, ${r.bound_review_id ?? null}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      for (const r of allRows('task_template')) {
        if (r.default_rubric_id) {
          await tx`UPDATE task_template SET default_rubric_id = ${r.default_rubric_id} WHERE code = ${r.code}`;
        }
      }
      for (const r of allRows('rubric_baseline')) {
        await tx`
          INSERT INTO rubric_baseline (id, rubric_id, kind, review_id, frozen_at, revision, confirmed_by, confirmed_at, confirmed_revision, copied_from_baseline_id, source_type, source_meta_json, schema_json, sop_markdown, created_by, created_at, updated_at)
          VALUES (${r.id}, ${r.rubric_id}, ${r.kind}, ${r.review_id ?? null}, ${sqliteTextToPgTimestamp(r.frozen_at)}, ${Number(r.revision)}, ${r.confirmed_by ?? null}, ${sqliteTextToPgTimestamp(r.confirmed_at)}, ${r.confirmed_revision ?? null}, NULL, ${r.source_type}, ${tx.json(parseJsonSafe(r.source_meta_json, {}) as any)}, ${tx.json(parseJsonSafe(r.schema_json, {}) as any)}, ${r.sop_markdown ?? ''}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      for (const r of allRows('rubric_baseline')) {
        if (r.copied_from_baseline_id) {
          await tx`UPDATE rubric_baseline SET copied_from_baseline_id = ${r.copied_from_baseline_id} WHERE id = ${r.id}`;
        }
      }
      for (const r of allRows('review_code_seq')) {
        await tx`INSERT INTO review_code_seq (year, last_seq) VALUES (${Number(r.year)}, ${Number(r.last_seq)})`;
      }
      for (const r of activityRows) {
        if (r.review_id) {
          await tx`UPDATE activity SET review_id = ${r.review_id} WHERE id = ${r.id}`;
        }
      }

      for (const r of allRows('review_activity_spec')) {
        await tx`
          INSERT INTO review_activity_spec (activity_id, rubric_baseline_id, updated_at)
          VALUES (${r.activity_id}, ${r.rubric_baseline_id}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      // review_execution ordered by depth ASC so parent_execution_id exists before child insert
      const execRows = allRows('review_execution').sort(
        (a, b) => Number(a.depth) - Number(b.depth),
      );
      for (const r of execRows) {
        await tx`
          INSERT INTO review_execution (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, revoke_reason, revoked_by, revoked_at, rubric_baseline_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, submitted_expert_count, total_score, final_score, is_capped, overall_score_json, summary_comment, completed_by, completed_at, created_by, created_at, updated_at)
          VALUES (${r.id}, ${r.activity_id}, ${r.parent_execution_id}, ${r.depth}, ${r.sequence_no}, ${r.lifecycle_status}, ${r.outcome}, ${sqliteIntToBoolean(r.is_revoked)}, ${r.revoke_reason}, ${r.revoked_by}, ${sqliteTextToPgTimestamp(r.revoked_at)}, ${r.rubric_baseline_id}, ${tx.json(parseJsonSafe(r.rubric_snapshot_json, {}) as any)}, ${r.sop_snapshot ?? ''}, ${tx.json(parseJsonSafe(r.materials_snapshot_json, []) as any)}, ${r.score_cap}, ${r.submitted_expert_count}, ${r.total_score}, ${r.final_score}, ${r.is_capped === null ? null : sqliteIntToBoolean(r.is_capped)}, ${r.overall_score_json === null ? null : tx.json(parseJsonSafe(r.overall_score_json, null) as any)}, ${r.summary_comment}, ${r.completed_by}, ${sqliteTextToPgTimestamp(r.completed_at)}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }

      for (const r of allRows('review_execution_expert')) {
        await tx`
          INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, replaced_by_user_id, replace_reason, assigned_by, assigned_at)
          VALUES (${r.id}, ${r.execution_id}, ${r.user_id}, ${r.assign_mode}, ${r.status}, ${r.replaced_by_user_id}, ${r.replace_reason}, ${r.assigned_by}, ${sqliteTextToPgTimestamp(r.assigned_at)})
        `;
      }

      for (const r of allRows('review_submission')) {
        await tx`
          INSERT INTO review_submission (id, execution_id, expert_id, score_json, overall_comment, submitted_at)
          VALUES (${r.id}, ${r.execution_id}, ${r.expert_id}, ${tx.json(parseJsonSafe(r.score_json, { items: [], overallComment: '' }) as any)}, ${r.overall_comment ?? ''}, ${sqliteTextToPgTimestamp(r.submitted_at)})
        `;
      }

      for (const r of allRows('review_execution_objective')) {
        await tx`
          INSERT INTO review_execution_objective (execution_id, item_id, not_applicable, target_count, actual_count, result_score, result_passed, comment, entered_by, entered_at)
          VALUES (${r.execution_id}, ${r.item_id}, ${sqliteIntToBoolean(r.not_applicable ?? 0)}, ${r.target_count ?? null}, ${r.actual_count ?? null}, ${r.result_score}, ${r.result_passed === null ? null : sqliteIntToBoolean(r.result_passed)}, ${r.comment ?? ''}, ${r.entered_by}, ${sqliteTextToPgTimestamp(r.entered_at)})
        `;
      }

      for (const r of allRows('agent_run_trace')) {
        await tx`
          INSERT INTO agent_run_trace (id, trace_id, agent_type, business_ref_id, triggered_by, model_config_id, model_name, skill_package_id, ontology_version, status, input_snapshot, steps_json, output_json, retry_count, prompt_tokens, completion_tokens, latency_ms, created_at)
          VALUES (${r.id}, ${r.trace_id}, ${r.agent_type}, ${r.business_ref_id}, ${r.triggered_by}, ${r.model_config_id}, ${r.model_name}, ${r.skill_package_id}, ${r.ontology_version}, ${r.status}, ${tx.json(parseJsonSafe(r.input_snapshot, {}) as any)}, ${tx.json(parseJsonSafe(r.steps_json, []) as any)}, ${r.output_json === null ? null : tx.json(parseJsonSafe(r.output_json, null) as any)}, ${r.retry_count}, ${r.prompt_tokens}, ${r.completion_tokens}, ${r.latency_ms}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      // 通用任务与任务内的项目
      for (const r of allRows('review_assignment')) {
        await tx`
          INSERT INTO review_assignment (id, task_type, title, assignee_id, assignee_role, source_type, source_id, status, created_by, created_at, updated_at)
          VALUES (${r.id}, ${r.task_type}, ${r.title}, ${r.assignee_id}, ${r.assignee_role ?? 'EXPERT'}, ${r.source_type}, ${r.source_id}, ${r.status}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      for (const r of allRows('review_assignment_project')) {
        await tx`
          INSERT INTO review_assignment_project (task_id, project_id, sort_order)
          VALUES (${r.task_id}, ${r.project_id}, ${r.sort_order ?? 0})
        `;
      }

      // 项目集的任务（上级在前）、元任务与材料清单
      for (const r of parentsFirstBy(
        allRows('task'),
        (x) => String(x.id),
        (x) => (x.parent_id ? String(x.parent_id) : null),
      )) {
        await tx`
          INSERT INTO task (id, project_set_id, template_code, parent_id, name, task_kind, check_kind, sort_order, is_required, confirm_options_json, exit_task_ids_json, predecessor_ids_json, review_model_id, rubric_id, started_at, created_by, updated_by, created_at, updated_at)
          VALUES (${r.id}, ${r.project_set_id}, ${r.template_code}, ${r.parent_id ?? null}, ${r.name}, ${r.task_kind}, ${r.check_kind ?? null}, ${r.sort_order ?? 1}, ${sqliteIntToBoolean(r.is_required ?? 0)}, ${tx.json(parseJsonSafe(r.confirm_options_json, []) as any)}, ${tx.json(parseJsonSafe(r.exit_task_ids_json, []) as any)}, ${tx.json(parseJsonSafe(r.predecessor_ids_json, []) as any)}, ${r.review_model_id ?? null}, ${r.rubric_id ?? null}, ${r.started_at ? sqliteTextToPgTimestamp(r.started_at) : null}, ${r.created_by ?? null}, ${r.updated_by ?? null}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      for (const r of allRows('meta_task')) {
        await tx`
          INSERT INTO meta_task (id, task_id, template_code, phase, sort_order, name, actor, provides_json, cites_json, condition, completion_mode, notify_roles_json, notify_at, notify_member_scope, notify_admin_ids_json, note, material_role, is_required, created_at, updated_at)
          VALUES (${r.id}, ${r.task_id}, ${r.template_code ?? null}, ${r.phase ?? null}, ${r.sort_order ?? 1}, ${r.name}, ${r.actor}, ${tx.json(parseJsonSafe(r.provides_json, []) as any)}, ${tx.json(parseJsonSafe(r.cites_json, []) as any)}, ${r.condition ?? null}, ${r.completion_mode}, ${tx.json(parseJsonSafe(r.notify_roles_json, []) as any)}, ${r.notify_at ?? null}, ${r.notify_member_scope ?? 'ALL'}, ${tx.json(parseJsonSafe(r.notify_admin_ids_json, []) as any)}, ${r.note ?? null}, ${r.material_role ?? null}, ${sqliteIntToBoolean(r.is_required ?? 0)}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      for (const r of allRows('material_list')) {
        await tx`
          INSERT INTO material_list (id, task_id, source_set_code, status, published_at, created_at, updated_at)
          VALUES (${r.id}, ${r.task_id}, ${r.source_set_code ?? null}, ${r.status}, ${r.published_at ? sqliteTextToPgTimestamp(r.published_at) : null}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      for (const r of allRows('material_list_entry')) {
        await tx`
          INSERT INTO material_list_entry (list_id, seq, material_kind_code, submitter, required, note)
          VALUES (${r.list_id}, ${r.seq}, ${r.material_kind_code}, ${r.submitter}, ${sqliteIntToBoolean(r.required)}, ${r.note ?? null})
        `;
      }

      // 项目的资料（文件在存储目录里，按 storage_path 对应，随存储目录一并迁移）
      for (const r of allRows('material')) {
        await tx`
          INSERT INTO material (id, project_id, material_kind_code, series_id, version_no, title, form, url, file_name, file_size, mime_type, checksum, storage_path, note, uploaded_by, uploaded_at)
          VALUES (${r.id}, ${r.project_id}, ${r.material_kind_code}, ${r.series_id}, ${r.version_no}, ${r.title}, ${r.form}, ${r.url ?? null}, ${r.file_name ?? null}, ${r.file_size ?? null}, ${r.mime_type ?? null}, ${r.checksum ?? null}, ${r.storage_path ?? null}, ${r.note ?? null}, ${r.uploaded_by}, ${sqliteTextToPgTimestamp(r.uploaded_at)})
        `;
      }

      // 评审会与日程（日程引用评审会、评审项与开评的那一次）
      for (const r of allRows('review_session')) {
        await tx`
          INSERT INTO review_session (id, review_id, seq, title, scheduled_at, mode, location, note, notice_sent_at, notice_stale, created_by, created_at, updated_at)
          VALUES (${r.id}, ${r.review_id}, ${r.seq}, ${r.title}, ${r.scheduled_at ? sqliteTextToPgTimestamp(r.scheduled_at) : null}, ${r.mode ?? null}, ${r.location ?? null}, ${r.note ?? null}, ${r.notice_sent_at ? sqliteTextToPgTimestamp(r.notice_sent_at) : null}, ${sqliteIntToBoolean(r.notice_stale)}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.updated_at)})
        `;
      }
      for (const r of allRows('review_session_item')) {
        await tx`
          INSERT INTO review_session_item (id, session_id, activity_id, planned_at, execution_id, started_at, cancelled_at, cancelled_by, cancel_reason, created_by, created_at)
          VALUES (${r.id}, ${r.session_id}, ${r.activity_id}, ${r.planned_at ? sqliteTextToPgTimestamp(r.planned_at) : null}, ${r.execution_id ?? null}, ${r.started_at ? sqliteTextToPgTimestamp(r.started_at) : null}, ${r.cancelled_at ? sqliteTextToPgTimestamp(r.cancelled_at) : null}, ${r.cancelled_by ?? null}, ${r.cancel_reason ?? null}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      // 任务项结论（更正指向上一条，上一条先写）与不可撤销的项目终止登记
      for (const r of parentsFirstBy(
        allRows('task_item_conclusion'),
        (r) => String(r.id),
        (r) => (r.supersedes_id ? String(r.supersedes_id) : null),
      )) {
        await tx`
          INSERT INTO task_item_conclusion (id, task_id, project_id, conclusion_kind, result, material_refs_json, note, supersedes_id, registered_by, registered_at)
          VALUES (${r.id}, ${r.task_id ?? null}, ${r.project_id}, ${r.conclusion_kind}, ${r.result}, ${tx.json(parseJsonSafe(r.material_refs_json, []) as any)}, ${r.note ?? null}, ${r.supersedes_id ?? null}, ${r.registered_by}, ${sqliteTextToPgTimestamp(r.registered_at)})
        `;
      }
      for (const r of allRows('project_termination')) {
        await tx`
          INSERT INTO project_termination (id, project_id, termination_kind, reason, material_refs_json, registered_by, registered_at)
          VALUES (${r.id}, ${r.project_id}, ${r.termination_kind}, ${r.reason}, ${tx.json(parseJsonSafe(r.material_refs_json, []) as any)}, ${r.registered_by}, ${sqliteTextToPgTimestamp(r.registered_at)})
        `;
      }

      // 任务项与元任务的完成记录
      for (const r of allRows('task_item')) {
        await tx`
          INSERT INTO task_item (task_id, project_id, completed_at, completed_by, removed_at, removed_by, removed_reason, created_at)
          VALUES (${r.task_id}, ${r.project_id}, ${r.completed_at ? sqliteTextToPgTimestamp(r.completed_at) : null}, ${r.completed_by ?? null}, ${r.removed_at ? sqliteTextToPgTimestamp(r.removed_at) : null}, ${r.removed_by ?? null}, ${r.removed_reason ?? null}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }
      for (const r of allRows('meta_task_progress')) {
        await tx`
          INSERT INTO meta_task_progress (id, meta_task_id, project_id, completed_at, completed_by, note)
          VALUES (${r.id}, ${r.meta_task_id}, ${r.project_id ?? null}, ${sqliteTextToPgTimestamp(r.completed_at)}, ${r.completed_by ?? null}, ${r.note ?? null})
        `;
      }

      // 看板 AI 分析存档
      for (const r of allRows('dashboard_analysis')) {
        await tx`
          INSERT INTO dashboard_analysis (id, scope_type, scope_key, scope_json, data_fingerprint, input_snapshot_json, output_json, model_name, trace_record_id, created_by, created_at)
          VALUES (${r.id}, ${r.scope_type}, ${r.scope_key}, ${tx.json(parseJsonSafe(r.scope_json, {}) as any)}, ${r.data_fingerprint}, ${tx.json(parseJsonSafe(r.input_snapshot_json, {}) as any)}, ${tx.json(parseJsonSafe(r.output_json, {}) as any)}, ${r.model_name}, ${r.trace_record_id}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)})
        `;
      }

      // 长任务（评分模型 AI 调整、Excel 导入的进度与结果）
      const jsonOrNull = (raw: unknown) =>
        raw == null ? null : tx.json(parseJsonSafe(raw, null) as any);
      for (const r of allRows('long_job')) {
        await tx`
          INSERT INTO long_job (id, kind, status, target_type, target_id, progress_json, result_json, error_message, trace_id, created_by, created_at, heartbeat_at, finished_at)
          VALUES (${r.id}, ${r.kind}, ${r.status}, ${r.target_type}, ${r.target_id}, ${jsonOrNull(r.progress_json)}, ${jsonOrNull(r.result_json)}, ${r.error_message}, ${r.trace_id}, ${r.created_by}, ${sqliteTextToPgTimestamp(r.created_at)}, ${sqliteTextToPgTimestamp(r.heartbeat_at)}, ${sqliteTextToPgTimestamp(r.finished_at)})
        `;
      }

      for (const seqTbl of SERIAL_IDENTITY_TABLES) {
        await tx.unsafe(
          `SELECT setval(pg_get_serial_sequence('${seqTbl}', 'id'), COALESCE((SELECT MAX(id) FROM ${seqTbl}), 1), (SELECT COUNT(*) > 0 FROM ${seqTbl}))`,
        );
      }

      for (const tbl of tables) {
        const pgRow = await tx.unsafe<{ c: number }[]>(`SELECT COUNT(*)::int AS c FROM ${tbl}`);
        const pgCount = Number(pgRow[0]?.c ?? 0);
        const sqCount = sourceCounts.get(tbl) ?? 0;
        if (pgCount !== sqCount) {
          throw new Error(`迁移核对失败: 表 ${tbl} 行数不一致 (SQLite=${sqCount}, PG=${pgCount})`);
        }
      }

      const pgSumRows = await tx<{ total_score: string }[]>`
        SELECT COALESCE(SUM(final_score), 0)::text AS total_score FROM review_execution WHERE lifecycle_status = 'COMPLETED' AND is_revoked = FALSE
      `;
      if (Math.abs(Number(pgSumRows[0].total_score) - Number(sqliteSumRow.total_score)) > 0.01) {
        throw new Error(
          `迁移核对失败: COMPLETED final_score 汇总不一致 (SQLite=${sqliteSumRow.total_score}, PG=${pgSumRows[0].total_score})`,
        );
      }

      const pgInProgRows = await tx<
        { c: number }[]
      >`SELECT COUNT(*)::int AS c FROM activity WHERE status = 'IN_PROGRESS'`;
      if (Number(pgInProgRows[0].c) !== sqliteInProgressRow.c) {
        throw new Error(
          `迁移核对失败: IN_PROGRESS 活动数不一致 (SQLite=${sqliteInProgressRow.c}, PG=${pgInProgRows[0].c})`,
        );
      }
    });

    console.log(
      `SQLite -> PostgreSQL 17 migration completed and verified (${tables.length} tables, score sum, and sequences aligned).`,
    );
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
