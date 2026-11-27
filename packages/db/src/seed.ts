import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ScoringRubricSchemaDTO } from '../../rubric-core/src/types.ts';
import { hashPassword } from '../../infrastructure/src/security.ts';
import { getStorageRoot } from '../../infrastructure/src/storage.ts';
import { type DbClient, withTransaction } from './schema.ts';

function buildStandardRubric(
  dim1Title: string,
  dim1Items: Array<{ id: string; title: string; tag: string; score: number }>,
  dim2Title: string,
  dim2Items: Array<{ id: string; title: string; tag: string; score: number }>,
  dim3Title: string,
  dim3Items: Array<{ id: string; title: string; tag: string; score: number }>,
): { schema: ScoringRubricSchemaDTO; sop: string } {
  const sum = (arr: Array<{ score: number }>) => arr.reduce((a, b) => a + b.score, 0);
  const schema: ScoringRubricSchemaDTO = {
    schemaVersion: '1.0',
    maxTotalScore: 100,
    scoreStep: 0.5,
    requireOverallComment: true,
    scoringRule: {
      maxRounds: 3,
      roundScoreCaps: [100, 85, 85],
      passScore: 85,
    },
    dimensions: [
      {
        dimensionId: 'dim_1',
        title: dim1Title,
        maxScore: sum(dim1Items),
        items: dim1Items.map((it) => ({
          itemId: it.id,
          title: it.title,
          categoryTag: it.tag,
          maxScore: it.score,
          requireCommentBelowRatio: 0.8,
          sopAnchor: it.id,
        })),
      },
      {
        dimensionId: 'dim_2',
        title: dim2Title,
        maxScore: sum(dim2Items),
        items: dim2Items.map((it) => ({
          itemId: it.id,
          title: it.title,
          categoryTag: it.tag,
          maxScore: it.score,
          requireCommentBelowRatio: 0.8,
          sopAnchor: it.id,
        })),
      },
      {
        dimensionId: 'dim_3',
        title: dim3Title,
        maxScore: sum(dim3Items),
        items: dim3Items.map((it) => ({
          itemId: it.id,
          title: it.title,
          categoryTag: it.tag,
          maxScore: it.score,
          requireCommentBelowRatio: 0.8,
          sopAnchor: it.id,
        })),
      },
    ],
  };

  const allItems = [...dim1Items, ...dim2Items, ...dim3Items];
  const sop = allItems
    .map(
      (it) =>
        `<!-- item:${it.id} -->\n### ${it.title}（${it.score}分）\n- **优秀（85%~100%）**：论证严密、交付物完整、边界与异常处理清晰，具备直接落地条件。\n- **一般（65%~84%）**：主干方案成立，但缺少关键指标量化、容灾回滚或跨团队接口说明。\n- **不足（<65%）**：关键要素缺失、存在明显架构缺陷或引入未经审批的外部依赖。\n- **扣分说明**：得分低于满分 80% 时，必须在评审意见中写明具体缺陷及整改建议。`,
    )
    .join('\n\n');

  return { schema, sop };
}

export async function seedDatabase(db: DbClient): Promise<void> {
  const existingUsers = db.prepare('SELECT COUNT(*) AS cnt FROM sys_user').get() as { cnt: number };
  if (existingUsers.cnt > 0) {
    return;
  }

  const defaultPwdHash = await hashPassword('Foliover@2026');

  withTransaction(db, () => {
    // 1. Dicts
    const dicts: Array<[string, string, string, number]> = [
      ['DEPT', 'DEPT_PMO', '项目管理办公室（PMO）', 1],
      ['DEPT', 'DEPT_RD', '核心研发中心', 2],
      ['DEPT', 'DEPT_ARCH', '架构与平台部', 3],
      ['DEPT', 'DEPT_QA', '质量保障部', 4],
      ['DEPT', 'DEPT_BIZ', '行业解决方案部', 5],
      ['INDUSTRY', 'IND_MFG', '智能制造', 1],
      ['INDUSTRY', 'IND_FIN', '金融科技', 2],
      ['INDUSTRY', 'IND_ENERGY', '能源电力', 3],
      ['INDUSTRY', 'IND_GOV', '政务公共', 4],
      ['INDUSTRY', 'IND_HEALTH', '医疗健康', 5],
      ['CATEGORY_TAG', 'ARCHITECTURE', '系统架构', 1],
      ['CATEGORY_TAG', 'SECURITY', '安全合规', 2],
      ['CATEGORY_TAG', 'TECH_STACK', '技术路线', 3],
      ['CATEGORY_TAG', 'DELIVERY', '工程交付', 4],
      ['CATEGORY_TAG', 'OPS', '内网运维', 5],
      ['CATEGORY_TAG', 'VALUE', '业务价值', 6],
      ['PROJECT_TYPE', 'NEW_BUILD', '新建研发', 1],
      ['PROJECT_TYPE', 'UPGRADE', '升级改造', 2],
      ['PROJECT_TYPE', 'PLATFORM', '底座平台', 3],
    ];
    const insertDict = db.prepare(
      `INSERT OR IGNORE INTO sys_dict (id, dict_type, dict_code, dict_label, sort_order) VALUES (?, ?, ?, ?, ?)`,
    );
    for (const [type, code, label, order] of dicts) {
      insertDict.run(crypto.randomUUID(), type, code, label, order);
    }

    // 2. Sys Config
    const configs: Array<[string, unknown, string]> = [
      ['upload.maxSizeMb', 50, '单份评审材料上传大小上限（MB）'],
      ['upload.allowedExts', ['.pdf', '.docx', '.pptx', '.xlsx', '.csv', '.txt', '.md', '.png', '.jpg'], '允许上传的文件扩展名白名单'],
      ['auth.maxFailedAttempts', 5, '连续登录失败锁定阈值'],
      ['auth.lockMinutes', 15, '账号锁定时长（分钟）'],
    ];
    const insertCfg = db.prepare(
      `INSERT OR IGNORE INTO sys_config (config_key, config_value, description) VALUES (?, ?, ?)`,
    );
    for (const [k, v, d] of configs) {
      insertCfg.run(k, JSON.stringify(v), d);
    }

    // 3. Users (password: Foliover@2026, hashed with Argon2id)
    const users = [
      {
        id: '11111111-1111-4111-8111-111111111101',
        username: 'admin',
        displayName: '系统管理员',
        empNo: 'E0001',
        deptCode: 'DEPT_ARCH',
        industryCode: 'IND_GOV',
        isExpert: 0,
        role: 'SYS_ADMIN',
      },
      {
        id: '11111111-1111-4111-8111-111111111102',
        username: 'pmo',
        displayName: '林敏（PMO 业务管理员）',
        empNo: 'E0002',
        deptCode: 'DEPT_PMO',
        industryCode: 'IND_GOV',
        isExpert: 0,
        role: 'BIZ_ADMIN',
      },
      {
        id: '11111111-1111-4111-8111-111111111103',
        username: 'zhang_arch',
        displayName: '张志远（金融首席架构专家）',
        empNo: 'E1001',
        deptCode: 'DEPT_ARCH',
        industryCode: 'IND_FIN',
        isExpert: 1,
        role: 'USER',
      },
      {
        id: '11111111-1111-4111-8111-111111111104',
        username: 'li_sec',
        displayName: '李雪梅（能源安全合规专家）',
        empNo: 'E1002',
        deptCode: 'DEPT_QA',
        industryCode: 'IND_ENERGY',
        isExpert: 1,
        role: 'USER',
      },
      {
        id: '11111111-1111-4111-8111-111111111105',
        username: 'wang_qa',
        displayName: '王海涛（政务交付质量专家）',
        empNo: 'E1003',
        deptCode: 'DEPT_QA',
        industryCode: 'IND_GOV',
        isExpert: 1,
        role: 'USER',
      },
      {
        id: '11111111-1111-4111-8111-111111111106',
        username: 'zhao_mfg',
        displayName: '赵建国（制造行业专家）',
        empNo: 'E1004',
        deptCode: 'DEPT_BIZ',
        industryCode: 'IND_MFG',
        isExpert: 1,
        role: 'USER',
      },
      {
        id: '11111111-1111-4111-8111-111111111107',
        username: 'chen_dev',
        displayName: '陈晨（研发项目负责人）',
        empNo: 'E2001',
        deptCode: 'DEPT_RD',
        industryCode: 'IND_MFG',
        isExpert: 0,
        role: 'USER',
      },
    ];

    const insertUser = db.prepare(
      `INSERT INTO sys_user (id, username, password_hash, display_name, emp_no, dept_code, industry_code, is_expert, platform_role, status, must_change_pwd)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 0)`,
    );
    for (const u of users) {
      insertUser.run(u.id, u.username, defaultPwdHash, u.displayName, u.empNo, u.deptCode, u.industryCode, u.isExpert, u.role);
    }

    // 4. Default AI Model Config (Offline Mock) & 8 Agent Routes
    const mockModelId = '22222222-2222-4222-8222-222222222201';
    db.prepare(
      `INSERT INTO ai_model_config
        (id, display_name, provider_type, capability_type, base_url, api_key_encrypted, api_key_mask, model_name, is_active, last_tested_at, last_test_status, last_test_latency_ms, created_by)
       VALUES (?, ?, 'OPENAI_COMPATIBLE', 'CHAT', 'mock://local-rubric-copilot', 'mock', 'mock-****local', 'foliover-copilot-local', 1, datetime('now'), 'OK', 4, ?)`,
    ).run(mockModelId, '内网离线 Mock 模型（内置规则助手）', users[0].id);

    const routes: Array<[string, string, string | null]> = [
      ['RUBRIC_COPILOT', 'V1 评审模板 AI 助手（旧表导入 / 对话改表 / 计分规则转写）', mockModelId],
      ['VISION_PARSER', 'V2 架构图与拓扑图视觉解析（预留）', null],
      ['PRE_REVIEW', 'V2 多模态文档辅助预审（预留）', null],
      ['OPINION_SUMMARY', 'V2 出分意见汇总起草（预留）', null],
      ['MONTHLY_AUDIT', 'V3 月报防注水交叉核查（预留）', null],
      ['CAP_EXTRACT', 'V3 能力成果全要素抽取（预留）', null],
      ['CAP_EMBEDDING', 'V3 能力语义向量生成（预留）', null],
      ['CAP_DEDUP', 'V3 能力查重与重叠治理建议（预留）', null],
    ];
    const insertRoute = db.prepare(
      `INSERT INTO ai_agent_route (agent_type, description, primary_model_id) VALUES (?, ?, ?)`,
    );
    for (const [type, desc, modelId] of routes) {
      insertRoute.run(type, desc, modelId);
    }

    // 5. Default 6 Published SkillPackages + 6 StageDefinitions
    const rubrics: Array<{
      id: string;
      stageCode: string;
      stageName: string;
      packageCode: string;
      name: string;
      data: ReturnType<typeof buildStandardRubric>;
    }> = [
      {
        id: '33333333-3333-4333-8333-333333333301',
        stageCode: 'INITIATION',
        stageName: '立项',
        packageCode: 'INIT_REVIEW',
        name: '立项评审模板',
        data: buildStandardRubric(
          '一、业务价值与目标清晰度',
          [
            { id: 'init_val_01', title: '业务痛点与投入产出合理性', tag: 'VALUE', score: 25 },
            { id: 'init_val_02', title: '建设范围与边界清晰度', tag: 'VALUE', score: 15 },
          ],
          '二、技术可行性与架构合规',
          [
            { id: 'init_tech_01', title: '技术路线与内网基线适配度', tag: 'TECH_STACK', score: 20 },
            { id: 'init_tech_02', title: '既有能力复用与防重复建设评估', tag: 'ARCHITECTURE', score: 15 },
          ],
          '三、资源计划与风险管控',
          [
            { id: 'init_del_01', title: '里程碑排期与关键风险预案', tag: 'DELIVERY', score: 25 },
          ],
        ),
      },
      {
        id: '33333333-3333-4333-8333-333333333302',
        stageCode: 'DESIGN',
        stageName: '设计',
        packageCode: 'DESIGN_REVIEW',
        name: '系统设计评审模板',
        data: buildStandardRubric(
          '一、系统架构与技术路线',
          [
            { id: 'arch_01', title: '总体架构合理性与高可用设计', tag: 'ARCHITECTURE', score: 20 },
            { id: 'arch_02', title: '技术栈选型合规性与内网可运维性', tag: 'TECH_STACK', score: 20 },
          ],
          '二、数据模型与接口契约',
          [
            { id: 'data_01', title: '核心数据模型与事务一致性边界', tag: 'ARCHITECTURE', score: 20 },
            { id: 'api_01', title: '对外接口契约与幂等容错设计', tag: 'DELIVERY', score: 15 },
          ],
          '三、内网安全与灾备设计',
          [
            { id: 'sec_01', title: '权限隔离、审计留痕与密钥保护', tag: 'SECURITY', score: 25 },
          ],
        ),
      },
      {
        id: '33333333-3333-4333-8333-333333333303',
        stageCode: 'DEVELOPMENT',
        stageName: '研发',
        packageCode: 'DEV_REVIEW',
        name: '研发阶段评审模板',
        data: buildStandardRubric(
          '一、代码质量与工程规范',
          [
            { id: 'dev_01', title: '分层隔离与静态门禁达标情况', tag: 'DELIVERY', score: 30 },
            { id: 'dev_02', title: '核心模块单元测试覆盖率', tag: 'DELIVERY', score: 20 },
          ],
          '二、安全编码与依赖合规',
          [
            { id: 'dev_sec_01', title: '敏感凭证保护与越权防线自检', tag: 'SECURITY', score: 25 },
          ],
          '三、联调进展与性能摸底',
          [
            { id: 'dev_ops_01', title: '核心链路压测与日志可观测性', tag: 'OPS', score: 25 },
          ],
        ),
      },
      {
        id: '33333333-3333-4333-8333-333333333304',
        stageCode: 'ACCEPTANCE_TEST',
        stageName: '验收测试',
        packageCode: 'TEST_REVIEW',
        name: '验收测试评审模板',
        data: buildStandardRubric(
          '一、功能与回归测试充分性',
          [
            { id: 'test_01', title: '业务需求与边界用例覆盖完整度', tag: 'DELIVERY', score: 35 },
            { id: 'test_02', title: '遗留缺陷收敛与严重级别清零', tag: 'DELIVERY', score: 20 },
          ],
          '二、安全测试与渗透验证',
          [
            { id: 'test_sec_01', title: '权限越权与常见漏洞回归结果', tag: 'SECURITY', score: 25 },
          ],
          '三、性能与灾备恢复演练',
          [
            { id: 'test_ops_01', title: '并发稳定性与备份恢复实测结果', tag: 'OPS', score: 20 },
          ],
        ),
      },
      {
        id: '33333333-3333-4333-8333-333333333305',
        stageCode: 'PRE_ACCEPTANCE',
        stageName: '初验',
        packageCode: 'PRE_ACCEPT_REVIEW',
        name: '项目初验评审模板',
        data: buildStandardRubric(
          '一、试运行稳定性与业务适配',
          [
            { id: 'pre_01', title: '生产试运行故障率与 SLA 达标', tag: 'OPS', score: 35 },
            { id: 'pre_02', title: '业务用户 UAT 反馈整改闭环', tag: 'VALUE', score: 25 },
          ],
          '二、运维移交准备度',
          [
            { id: 'pre_03', title: '部署手册、监控告警与应急预案完备性', tag: 'OPS', score: 20 },
          ],
          '三、资料齐套性',
          [
            { id: 'pre_04', title: '设计/测试/运维交付文档齐套度', tag: 'DELIVERY', score: 20 },
          ],
        ),
      },
      {
        id: '33333333-3333-4333-8333-333333333306',
        stageCode: 'FINAL_ACCEPTANCE',
        stageName: '终验',
        packageCode: 'FINAL_ACCEPT_REVIEW',
        name: '项目终验评审模板',
        data: buildStandardRubric(
          '一、建设目标与价值达成度',
          [
            { id: 'fin_01', title: '立项指标与核心业务成效达成情况', tag: 'VALUE', score: 35 },
            { id: 'fin_02', title: '系统长期运行稳定性与安全零事故', tag: 'OPS', score: 25 },
          ],
          '二、能力沉淀与资产归档',
          [
            { id: 'fin_03', title: '可复用能力组件文档化与代码归档', tag: 'ARCHITECTURE', score: 20 },
          ],
          '三、售后维保与知识转移',
          [
            { id: 'fin_04', title: '运维团队培训与持续保障交接闭环', tag: 'DELIVERY', score: 20 },
          ],
        ),
      },
    ];

    const insertSkill = db.prepare(
      `INSERT INTO skill_package
        (id, package_code, package_type, name, version, status, revision, schema_json, sop_markdown, change_summary, created_by, published_by, published_at)
       VALUES (?, ?, 'SCORING_RUBRIC', ?, 'v1.0', 'PUBLISHED', 1, ?, ?, '系统初始预置标准评审模板', ?, ?, datetime('now'))`,
    );
    const insertStage = db.prepare(
      `INSERT INTO stage_definition (stage_code, name, sort_order, is_active, revision, updated_by) VALUES (?, ?, ?, 1, 1, ?)`,
    );
    const insertBinding = db.prepare(
      `INSERT INTO stage_review_binding (stage_code, package_code, sort_order) VALUES (?, ?, 1)`,
    );

    rubrics.forEach((r, idx) => {
      insertSkill.run(
        r.id,
        r.packageCode,
        r.name,
        JSON.stringify(r.data.schema),
        r.data.sop,
        users[1].id,
        users[1].id,
      );
      insertStage.run(r.stageCode, r.stageName, idx + 1, users[1].id);
      insertBinding.run(r.stageCode, r.packageCode);
    });

    // 6. Seed 2 realistic Projects so all workflows can be immediately experienced
    const proj1Id = '44444444-4444-4444-8444-444444444401';
    const proj1Nodes = rubrics.map((r, idx) => ({
      id: `55555555-5555-4555-8555-55555555550${idx + 1}`,
      taskId: `66666666-6666-4666-8666-66666666660${idx + 1}`,
      rubric: r,
      order: idx + 1,
    }));

    db.prepare(
      `INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, current_node_id, status, visibility_scope)
       VALUES (?, 'PRJ-2026-001', '智能制造数字孪生工厂底座平台', '覆盖产线设备实时建模、异常预警与工艺仿真，当前处于设计评审打分阶段。', 'DEPT_RD', 'IND_MFG', ?, ?, 'IN_PROGRESS', 'PUBLIC_INTERNAL')`,
    ).run(proj1Id, users[6].id, proj1Nodes[1].id);

    db.prepare(`INSERT INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, 'OWNER')`).run(
      crypto.randomUUID(),
      proj1Id,
      users[6].id,
    );

    for (const n of proj1Nodes) {
      const nodeStatus = n.order === 1 ? 'COMPLETED' : n.order === 2 ? 'IN_REVIEW' : 'NOT_STARTED';
      db.prepare(
        `INSERT INTO project_node (id, project_id, stage_code, stage_name, stage_order, node_status, submitted_by, submitted_at, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        n.id,
        proj1Id,
        n.rubric.stageCode,
        n.rubric.stageName,
        n.order,
        nodeStatus,
        n.order <= 2 ? users[1].id : null,
        n.order <= 2 ? new Date().toISOString() : null,
        n.order === 1 ? new Date().toISOString() : null,
      );

      const taskStatus = n.order === 1 ? 'PASSED' : n.order === 2 ? 'IN_REVIEW' : 'NOT_STARTED';
      db.prepare(
        `INSERT INTO review_task (id, project_id, node_id, package_code, display_name, sort_order, rubric_package_id, status)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      ).run(
        n.taskId,
        proj1Id,
        n.id,
        n.rubric.packageCode,
        n.rubric.name,
        n.order <= 2 ? n.rubric.id : null,
        taskStatus,
      );
    }

    // Create sample artifact on disk for Project 1
    const sampleDoc = Buffer.from(
      '# 智能制造数字孪生工厂底座平台 · 系统设计说明书\n\n## 1. 总体架构\n采用分层解耦架构，设备采集网关经消息总线汇聚至孪生计算引擎，主备高可用部署。\n\n## 2. 安全设计\n内网统一会话鉴权、操作日志不可篡改落库、加密保存外部模型凭证。\n',
      'utf8',
    );
    const fileHash = crypto.createHash('sha256').update(sampleDoc).digest('hex');
    const storageRoot = getStorageRoot();
    const bucketDir = path.join(storageRoot, 'artifacts', fileHash.slice(0, 2));
    fs.mkdirSync(bucketDir, { recursive: true });
    fs.writeFileSync(path.join(bucketDir, `${fileHash}.md`), sampleDoc);

    const artId = '77777777-7777-4777-8777-777777777701';
    db.prepare(
      `INSERT INTO artifact (id, project_id, file_name, file_ext, mime_type, file_size_bytes, file_hash, storage_uri, uploaded_by)
       VALUES (?, ?, '数字孪生平台系统设计说明书_v1.0.md', '.md', 'text/markdown', ?, ?, ?, ?)`,
    ).run(artId, proj1Id, sampleDoc.length, fileHash, path.join('artifacts', fileHash.slice(0, 2), `${fileHash}.md`), users[6].id);

    // Completed Round 1 for Node 1 (立项)
    const round1InitId = '88888888-8888-4888-8888-888888888801';
    db.prepare(
      `INSERT INTO review_round (id, task_id, round_no, rubric_package_id, score_cap, pass_score, status, submitted_expert_count, avg_score, final_score, is_capped, is_passed, summary_comment, completed_by, completed_at, created_by)
       VALUES (?, ?, 1, ?, 100, 85, 'COMPLETED', 2, 91.5, 91.5, 0, 1, '立项目标明确，同意立项推进。', ?, datetime('now', '-2 days'), ?)`,
    ).run(round1InitId, proj1Nodes[0].taskId, rubrics[0].id, users[1].id, users[1].id);
    db.prepare(`UPDATE review_task SET current_round_id = ? WHERE id = ?`).run(round1InitId, proj1Nodes[0].taskId);

    // Active SCORING Round 1 for Node 2 (设计) with zhang_arch (SUBMITTED) & li_sec (DRAFT pending)
    const round1DesignId = '88888888-8888-4888-8888-888888888802';
    db.prepare(
      `INSERT INTO review_round (id, task_id, round_no, rubric_package_id, score_cap, pass_score, status, created_by)
       VALUES (?, ?, 1, ?, 100, 85, 'SCORING', ?)`,
    ).run(round1DesignId, proj1Nodes[1].taskId, rubrics[1].id, users[1].id);
    db.prepare(`INSERT INTO review_round_artifact (round_id, artifact_id) VALUES (?, ?)`).run(round1DesignId, artId);

    db.prepare(
      `INSERT INTO review_round_expert (id, round_id, user_id, assign_mode, status, assigned_by)
       VALUES (?, ?, ?, 'SUGGESTED', 'ASSIGNED', ?)`,
    ).run(crypto.randomUUID(), round1DesignId, users[2].id, users[1].id);
    db.prepare(
      `INSERT INTO review_round_expert (id, round_id, user_id, assign_mode, status, assigned_by)
       VALUES (?, ?, ?, 'SUGGESTED', 'ASSIGNED', ?)`,
    ).run(crypto.randomUUID(), round1DesignId, users[3].id, users[1].id);

    const zhangScores = {
      dimensions: [
        {
          dimensionId: 'dim_1',
          items: [
            { itemId: 'arch_01', score: 18, comment: '' },
            { itemId: 'arch_02', score: 18.5, comment: '' },
          ],
        },
        {
          dimensionId: 'dim_2',
          items: [
            { itemId: 'data_01', score: 17, comment: '' },
            { itemId: 'api_01', score: 13.5, comment: '' },
          ],
        },
        {
          dimensionId: 'dim_3',
          items: [{ itemId: 'sec_01', score: 22, comment: '' }],
        },
      ],
    };
    const subZhangId = '99999999-9999-4999-8999-999999999901';
    db.prepare(
      `INSERT INTO review_submission (id, round_id, reviewer_type, reviewer_id, status, scores_json, total_score, overall_comment, submitted_at)
       VALUES (?, ?, 'HUMAN', ?, 'SUBMITTED', ?, 89, '总体架构清晰，建议补充设备接入端限流策略细节。', datetime('now'))`,
    ).run(subZhangId, round1DesignId, users[2].id, JSON.stringify(zhangScores));

    const itemLookup = new Map<string, { dimId: string; maxScore: number; tag?: string }>();
    for (const d of rubrics[1].data.schema.dimensions) {
      for (const it of d.items) {
        itemLookup.set(it.itemId, { dimId: d.dimensionId, maxScore: it.maxScore, tag: it.categoryTag });
      }
    }
    const insertItem = db.prepare(
      `INSERT INTO review_score_item (submission_id, round_id, project_id, rubric_package_id, reviewer_type, dimension_id, item_id, category_tag, score, max_score, item_comment)
       VALUES (?, ?, ?, ?, 'HUMAN', ?, ?, ?, ?, ?, ?)`,
    );
    for (const d of zhangScores.dimensions) {
      for (const it of d.items) {
        const meta = itemLookup.get(it.itemId)!;
        insertItem.run(subZhangId, round1DesignId, proj1Id, rubrics[1].id, meta.dimId, it.itemId, meta.tag ?? null, it.score, meta.maxScore, it.comment);
      }
    }

    // Create TODO notification for li_sec to score
    db.prepare(
      `INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id)
       VALUES (?, ?, 'TODO_SCORE', '待打分：智能制造数字孪生工厂底座平台 · 设计评审', '您已被分配为「系统设计评审模板」第 1 次评审的评审专家，请下载材料并完成打分。', ?, ?)`,
    ).run(crypto.randomUUID(), users[3].id, `/rounds/${round1DesignId}/score`, round1DesignId);

    // Project 2 (Financial core transformation, at INITIATION IN_PROGRESS)
    const proj2Id = '44444444-4444-4444-8444-444444444402';
    const proj2FirstNodeId = '55555555-5555-4555-8555-555555555511';
    db.prepare(
      `INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, current_node_id, status, visibility_scope)
       VALUES (?, 'PRJ-2026-002', '新一代核心账务分布式改造项目', '面向金融核心业务的高可靠内网账务改造，待立项提交评审。', 'DEPT_RD', 'IND_FIN', ?, ?, 'IN_PROGRESS', 'PUBLIC_INTERNAL')`,
    ).run(proj2Id, users[6].id, proj2FirstNodeId);
    db.prepare(`INSERT INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, 'OWNER')`).run(
      crypto.randomUUID(),
      proj2Id,
      users[6].id,
    );

    rubrics.forEach((r, idx) => {
      const nodeId = idx === 0 ? proj2FirstNodeId : crypto.randomUUID();
      const nodeStatus = idx === 0 ? 'IN_PROGRESS' : 'NOT_STARTED';
      db.prepare(
        `INSERT INTO project_node (id, project_id, stage_code, stage_name, stage_order, node_status)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(nodeId, proj2Id, r.stageCode, r.stageName, idx + 1, nodeStatus);

      db.prepare(
        `INSERT INTO review_task (id, project_id, node_id, package_code, display_name, sort_order, status)
         VALUES (?, ?, ?, ?, ?, 1, 'NOT_STARTED')`,
      ).run(crypto.randomUUID(), proj2Id, nodeId, r.packageCode, r.name);
    });
  });
}
