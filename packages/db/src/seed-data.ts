import type { ExpertScoreDTO, HybridRubricSchemaDTO } from '../../rubric-core/src/hybrid-types.ts';
import type { MaterialRef } from '../../domain/src/skeleton/types.ts';

export const SEED_DICTS: Array<[string, string, string, number]> = [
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
];

export const SEED_CONFIGS: Array<[string, unknown, string]> = [
  ['upload.maxSizeMb', 50, '单份文件上传大小上限（MB）'],
  [
    'upload.allowedExts',
    ['.xlsx', '.csv', '.pdf', '.docx', '.md'],
    '允许导入或登记的常见文档扩展名',
  ],
  ['auth.maxFailedAttempts', 5, '连续登录失败锁定阈值'],
  ['auth.lockMinutes', 15, '账号锁定时长（分钟）'],
];

export const SEED_USERS = [
  {
    id: '11111111-1111-4111-8111-111111111101',
    username: 'admin',
    displayName: '系统管理员',
    empNo: 'E0001',
    deptCode: 'DEPT_ARCH',
    industryCode: 'IND_GOV',
    jobGrade: null,
    isExpert: false,
    role: 'SYS_ADMIN',
  },
  {
    id: '11111111-1111-4111-8111-111111111102',
    username: 'pmo',
    displayName: '林敏（PMO 业务管理员）',
    empNo: 'E0002',
    deptCode: 'DEPT_PMO',
    industryCode: 'IND_GOV',
    jobGrade: 'M2',
    isExpert: false,
    role: 'BIZ_ADMIN',
  },
  {
    id: '11111111-1111-4111-8111-111111111103',
    username: 'zhang_arch',
    displayName: '张志远（金融首席架构专家）',
    empNo: 'E1001',
    deptCode: 'DEPT_ARCH',
    industryCode: 'IND_FIN',
    jobGrade: 'P9',
    isExpert: true,
    role: 'USER',
  },
  {
    id: '11111111-1111-4111-8111-111111111104',
    username: 'li_sec',
    displayName: '李雪梅（能源安全合规专家）',
    empNo: 'E1002',
    deptCode: 'DEPT_QA',
    industryCode: 'IND_ENERGY',
    jobGrade: 'P8',
    isExpert: true,
    role: 'USER',
  },
  {
    id: '11111111-1111-4111-8111-111111111105',
    username: 'wang_qa',
    displayName: '王海涛（政务交付质量专家）',
    empNo: 'E1003',
    deptCode: 'DEPT_QA',
    industryCode: 'IND_GOV',
    jobGrade: 'P7',
    isExpert: true,
    role: 'USER',
  },
  {
    id: '11111111-1111-4111-8111-111111111106',
    username: 'zhao_mfg',
    displayName: '赵建国（制造行业专家）',
    empNo: 'E1004',
    deptCode: 'DEPT_BIZ',
    industryCode: 'IND_MFG',
    jobGrade: 'P8',
    isExpert: true,
    role: 'USER',
  },
  {
    id: '11111111-1111-4111-8111-111111111107',
    username: 'chen_dev',
    displayName: '陈晨（研发项目负责人）',
    empNo: 'E2001',
    deptCode: 'DEPT_RD',
    industryCode: 'IND_MFG',
    jobGrade: 'P7',
    isExpert: false,
    role: 'USER',
  },
] as const;

export const SEED_MOCK_MODEL_ID = '22222222-2222-4222-8222-222222222201';

/** projectStatusLabel：该阶段评审通过后，项目显示的状态；为空表示该阶段不改变项目状态。 */
export const SEED_STAGES: Array<{
  stageCode: string;
  name: string;
  sortOrder: number;
  projectStatusLabel: string | null;
}> = [
  { stageCode: 'INITIATION', name: '立项', sortOrder: 1, projectStatusLabel: '开始' },
  { stageCode: 'DESIGN', name: '设计', sortOrder: 2, projectStatusLabel: null },
  { stageCode: 'DEVELOPMENT', name: '研发', sortOrder: 3, projectStatusLabel: null },
  { stageCode: 'PRE_ACCEPTANCE', name: '初验', sortOrder: 4, projectStatusLabel: '研发完成' },
  { stageCode: 'FINAL_ACCEPTANCE', name: '终验', sortOrder: 5, projectStatusLabel: '交付' },
];

/**
 * v7：种子评分体系按 3.0 编写。
 * - 立项评分：主观计分 + 一个加分项（附加题，满分不计入总满分）。
 * - 系统设计：主观计分 + 主观通过项（全票）+ 意见项；种子设计评审正在打分，所以只含主观项。
 * - 上线准出：只有通过项（主观安全通过 + 两个客观通过项）+ 意见项，不设及格线；
 *   客观项由录入人录入，P5.2 之前含客观项的评审不能出分，因此只挂在未开评的初验评审上。
 */
export const SEED_RUBRICS: Array<{
  id: string;
  code: string;
  name: string;
  version: string;
  sourceType: 'MANUAL' | 'EXCEL_AI_COMPILED';
  sourceMetaJson: Record<string, unknown>;
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
}> = [
  {
    id: '33333333-3333-4333-8333-333333333301',
    code: 'RUBRIC_INIT_SCORE',
    name: '立项可行性量化评分体系',
    version: '1.0',
    sourceType: 'MANUAL',
    sourceMetaJson: {
      preset: true,
      description: '主观打分卡（满分 100，及格线 80，另有 5 分附加题）',
    },
    schemaJson: {
      schemaVersion: '3.0',
      scoreStep: 0.5,
      requireOverallComment: true,
      verdictRule: {
        passScore: 80,
        customSummaryNote:
          '主观得分（各位专家打分的平均）加附加题得分，经本轮总分上限后达到 80 分即通过；未通过可再评，最多 2 次。',
      },
      defaultRetryPolicy: {
        allowRetry: true,
        maxAttempts: 2,
        attemptScoreCaps: [100, 90],
      },
      dimensions: [
        {
          dimensionId: 'dim_init_val',
          title: '一、业务价值与目标边界',
          items: [
            {
              itemId: 'init_val_01',
              title: '业务痛点与投入产出合理性',
              categoryTag: 'VALUE',
              sopAnchor: 'init_val_01',
              scoring: { method: 'EXPERT_SCORE', maxScore: 25, requireCommentBelowRatio: 0.8 },
            },
            {
              itemId: 'init_val_02',
              title: '建设范围与交付边界清晰度',
              categoryTag: 'VALUE',
              sopAnchor: 'init_val_02',
              scoring: { method: 'EXPERT_SCORE', maxScore: 15, requireCommentBelowRatio: 0.8 },
            },
          ],
        },
        {
          dimensionId: 'dim_init_tech',
          title: '二、技术路线与资源计划',
          items: [
            {
              itemId: 'init_tech_01',
              title: '内网技术基线与架构合规度',
              categoryTag: 'TECH_STACK',
              sopAnchor: 'init_tech_01',
              scoring: { method: 'EXPERT_SCORE', maxScore: 35, requireCommentBelowRatio: 0.8 },
            },
            {
              itemId: 'init_del_01',
              title: '里程碑排期与风险预案完备性',
              categoryTag: 'DELIVERY',
              sopAnchor: 'init_del_01',
              scoring: { method: 'EXPERT_SCORE', maxScore: 25, requireCommentBelowRatio: 0.8 },
            },
          ],
        },
        {
          dimensionId: 'dim_init_bonus',
          title: '三、附加题',
          items: [
            {
              itemId: 'init_bonus_01',
              title: '既有能力复用与跨部门推广价值（附加题）',
              categoryTag: 'VALUE',
              sopAnchor: 'init_bonus_01',
              bonus: true,
              scoring: { method: 'EXPERT_SCORE', maxScore: 5, requireCommentBelowRatio: 0 },
            },
          ],
        },
      ],
    },
    sopMarkdown: [
      '<!-- item:init_val_01 -->\n### 业务痛点与投入产出合理性（25分）\n- 明确量化收益目标、工期成本与可验证里程碑。',
      '<!-- item:init_val_02 -->\n### 建设范围与交付边界清晰度（15分）\n- 上下游接口责任清晰，不与既有能力重复建设。',
      '<!-- item:init_tech_01 -->\n### 内网技术基线与架构合规度（35分）\n- 符合内网部署、PostgreSQL/SQLite 双模与隔离运行要求。',
      '<!-- item:init_del_01 -->\n### 里程碑排期与风险预案完备性（25分）\n- 关键风险均制定可执行预案与负责人。',
      '<!-- item:init_bonus_01 -->\n### 既有能力复用与跨部门推广价值（附加题，5分）\n- 附加题：得分加进总分，满分不计入 100 分；没有亮点可打 0 分。',
    ].join('\n\n'),
  },
  {
    id: '33333333-3333-4333-8333-333333333302',
    code: 'RUBRIC_DESIGN_HYBRID',
    name: '系统设计混合评审体系（打分 + 安全通过项 + 意见）',
    version: '1.0',
    sourceType: 'EXCEL_AI_COMPILED',
    sourceMetaJson: {
      sourceFileName: '研发设计混合评审表_v2.xlsx',
      degraded: false,
      aiInferences: [
        '“高危安全漏洞红线（一票否决）”映射为主观通过项，全票通过',
        '“主要技术风险与整改建议”映射为意见项',
      ],
    },
    schemaJson: {
      schemaVersion: '3.0',
      scoreStep: 0.5,
      requireOverallComment: true,
      verdictRule: {
        passScore: 80,
        customSummaryNote: '安全通过项须全票通过，且总分（经本轮上限后）达到 80 分及以上。',
      },
      defaultRetryPolicy: {
        allowRetry: true,
        maxAttempts: 3,
        attemptScoreCaps: [100, 90, 85],
      },
      dimensions: [
        {
          dimensionId: 'dim_arch',
          title: '一、系统架构与数据一致性',
          items: [
            {
              itemId: 'arch_01',
              title: '总体分层与高可用容灾设计',
              categoryTag: 'ARCHITECTURE',
              sopAnchor: 'arch_01',
              scoring: { method: 'EXPERT_SCORE', maxScore: 30, requireCommentBelowRatio: 0.8 },
            },
            {
              itemId: 'data_01',
              title: '核心数据模型与事务锁边界',
              categoryTag: 'ARCHITECTURE',
              sopAnchor: 'data_01',
              scoring: { method: 'EXPERT_SCORE', maxScore: 30, requireCommentBelowRatio: 0.8 },
            },
          ],
        },
        {
          dimensionId: 'dim_sec_delivery',
          title: '二、安全红线与交付规范',
          items: [
            {
              itemId: 'sec_veto_01',
              title: '未发现高危安全漏洞或越权风险',
              categoryTag: 'SECURITY',
              sopAnchor: 'sec_veto_01',
              scoring: {
                method: 'EXPERT_PASS',
                voteRule: 'UNANIMOUS',
                requireCommentWhenFailed: true,
              },
            },
            {
              itemId: 'del_score_01',
              title: '接口契约规范与可观测性设计',
              categoryTag: 'DELIVERY',
              sopAnchor: 'del_score_01',
              scoring: { method: 'EXPERT_SCORE', maxScore: 40, requireCommentBelowRatio: 0.8 },
            },
            {
              itemId: 'design_risk_text',
              title: '主要技术风险与整改建议',
              categoryTag: 'ARCHITECTURE',
              sopAnchor: 'design_risk_text',
              scoring: { method: 'EXPERT_COMMENT' },
            },
          ],
        },
      ],
    },
    sopMarkdown: [
      '<!-- item:arch_01 -->\n### 总体分层与高可用容灾设计（30分）\n- 检查域边界清晰度、故障隔离与无单点依赖方案。',
      '<!-- item:data_01 -->\n### 核心数据模型与事务锁边界（30分）\n- 核对双库迁移一致性、部分唯一索引及审计防篡改设计。',
      '<!-- item:sec_veto_01 -->\n### 未发现高危安全漏洞或越权风险（通过项，全票）\n- 存在明文密钥、越权读取分数或 SQL 拼接漏洞时判不通过，必须写明风险位置；任一专家判不通过即本项不通过，评审整体不通过。',
      '<!-- item:del_score_01 -->\n### 接口契约规范与可观测性设计（40分）\n- 重点关注 TraceId 全链路追踪、错误码明确度与异常降级机制。',
      '<!-- item:design_risk_text -->\n### 主要技术风险与整改建议\n- 定性汇总专家发现的核心隐患与后续落地要求。',
    ].join('\n\n'),
  },
  {
    id: '33333333-3333-4333-8333-333333333303',
    code: 'RUBRIC_GATE_RELEASE',
    name: '上线准出检查表（只有通过项）',
    version: '1.0',
    sourceType: 'MANUAL',
    sourceMetaJson: { preset: true, description: '只有通过项的准出检查：不打分、不设及格线' },
    schemaJson: {
      schemaVersion: '3.0',
      scoreStep: 0.5,
      requireOverallComment: true,
      verdictRule: {
        customSummaryNote:
          '安全扫描须全票通过；覆盖率与回归缺陷由录入人按实测录入，全部通过方可准出。',
      },
      defaultRetryPolicy: {
        allowRetry: true,
        maxAttempts: null,
      },
      dimensions: [
        {
          dimensionId: 'dim_release_gate',
          title: '一、准出检查',
          items: [
            {
              itemId: 'rel_sec_gate',
              title: '安全扫描无中高危遗留漏洞',
              categoryTag: 'SECURITY',
              sopAnchor: 'rel_sec_gate',
              scoring: {
                method: 'EXPERT_PASS',
                voteRule: 'UNANIMOUS',
                requireCommentWhenFailed: true,
              },
            },
            {
              itemId: 'rel_cov_threshold',
              title: '核心模块单测与集成覆盖率不低于 80%',
              categoryTag: 'DELIVERY',
              sopAnchor: 'rel_cov_threshold',
              scoring: {
                method: 'OBJECTIVE',
                kind: 'PASS_FAIL',
                inputs: [{ name: '覆盖率', type: 'NUMBER', unit: '%' }],
                formula: '覆盖率 >= 80',
                template: {
                  kind: 'COMPARE_PASS',
                  params: { inputName: '覆盖率', unit: '%', operator: '>=', targetValue: 80 },
                },
              },
            },
            {
              itemId: 'rel_open_bugs',
              title: '回归测试无未关闭的严重缺陷',
              categoryTag: 'DELIVERY',
              sopAnchor: 'rel_open_bugs',
              scoring: {
                method: 'OBJECTIVE',
                kind: 'PASS_FAIL',
                inputs: [{ name: '严重缺陷数', type: 'NUMBER', unit: '个' }],
                formula: '严重缺陷数 = 0',
                template: {
                  kind: 'COMPARE_PASS',
                  params: { inputName: '严重缺陷数', unit: '个', operator: '==', targetValue: 0 },
                },
              },
            },
            {
              itemId: 'rel_notes',
              title: '上线交接与回滚预案意见',
              categoryTag: 'OPS',
              sopAnchor: 'rel_notes',
              scoring: { method: 'EXPERT_COMMENT' },
            },
          ],
        },
      ],
    },
    sopMarkdown: [
      '<!-- item:rel_sec_gate -->\n### 安全扫描无中高危遗留漏洞\n- 须全票通过。',
      '<!-- item:rel_cov_threshold -->\n### 核心模块单测与集成覆盖率（>= 80%）\n- 客观项：由录入人按测试报告录入实际覆盖百分比，系统按公式判定。',
      '<!-- item:rel_open_bugs -->\n### 回归测试无未关闭的严重缺陷\n- 客观项：由录入人录入未关闭的严重缺陷个数，为 0 才通过。',
      '<!-- item:rel_notes -->\n### 上线交接与回滚预案意见\n- 填写回滚窗口与值守安排。',
    ].join('\n\n'),
  },
];

export const SEED_BATCH1_ID = '66666666-6666-4666-8666-666666666601';

export const SEED_BATCHES: Array<{
  id: string;
  batchCode: string;
  name: string;
  description: string | null;
  sortOrder: number;
}> = [
  {
    id: SEED_BATCH1_ID,
    batchCode: 'B2026_01',
    name: '26 年第一批',
    description: '演示数据：两个种子项目均属于该批次。',
    sortOrder: 1,
  },
];

const SEED_RETRY_POLICY = { allowRetry: true, maxAttempts: 3, attemptScoreCaps: [] as number[] };

export const SEED_REVIEW_KINDS: Array<{
  kindCode: string;
  name: string;
  stageCode: string;
  defaultRubricId: string | null;
  defaultRetryPolicy: typeof SEED_RETRY_POLICY;
  allowLateJoin: boolean;
  sortOrder: number;
}> = [
  {
    kindCode: 'INIT_REVIEW',
    name: '立项评审',
    stageCode: 'INITIATION',
    defaultRubricId: '33333333-3333-4333-8333-333333333301',
    defaultRetryPolicy: SEED_RETRY_POLICY,
    allowLateJoin: true,
    sortOrder: 1,
  },
  {
    kindCode: 'DESIGN_REVIEW',
    name: '系统设计评审',
    stageCode: 'DESIGN',
    defaultRubricId: '33333333-3333-4333-8333-333333333302',
    defaultRetryPolicy: SEED_RETRY_POLICY,
    allowLateJoin: false,
    sortOrder: 2,
  },
  {
    kindCode: 'PRE_ACCEPT_REVIEW',
    name: '初验评审',
    stageCode: 'PRE_ACCEPTANCE',
    defaultRubricId: '33333333-3333-4333-8333-333333333303',
    defaultRetryPolicy: SEED_RETRY_POLICY,
    allowLateJoin: false,
    sortOrder: 3,
  },
  {
    kindCode: 'FINAL_ACCEPT_REVIEW',
    name: '终验评审',
    stageCode: 'FINAL_ACCEPTANCE',
    defaultRubricId: '33333333-3333-4333-8333-333333333303',
    defaultRetryPolicy: SEED_RETRY_POLICY,
    allowLateJoin: false,
    sortOrder: 4,
  },
];

export const SEED_PROJ1_ID = '44444444-4444-4444-8444-444444444401';
export const SEED_PROJ2_ID = '44444444-4444-4444-8444-444444444402';

export const SEED_ACT1_INIT_ID = '55555555-5555-4555-8555-555555555501';
export const SEED_ACT2_DESIGN_ID = '55555555-5555-4555-8555-555555555502';
export const SEED_ACT3_PRE_ACCEPT_ID = '55555555-5555-4555-8555-555555555503';
export const SEED_ACT4_PROJ2_INIT_ID = '55555555-5555-4555-8555-555555555504';

/**
 * v6：种子评审。每个种子评审项都挂在一次评审下（评审项只能经评审创建）；
 * 评审的评分体系与再评约定和其评审项一致。
 */
export const SEED_REVIEW_INIT_ID = '77777777-7777-4777-8777-777777777701';
export const SEED_REVIEW_DESIGN_ID = '77777777-7777-4777-8777-777777777702';
export const SEED_REVIEW_PRE_ACCEPT_ID = '77777777-7777-4777-8777-777777777703';

export const SEED_REVIEWS: Array<{
  id: string;
  reviewCode: string;
  title: string;
  kindCode: string;
  stageCode: string;
  rubricId: string;
  retryPolicy: { allowRetry: boolean; maxAttempts: number | null; attemptScoreCaps: number[] };
  status: 'PLANNING' | 'IN_PROGRESS' | 'CLOSED';
  activityIds: string[];
}> = [
  {
    id: SEED_REVIEW_INIT_ID,
    reviewCode: 'RV-2026-001',
    title: '26 年第一批立项评审',
    kindCode: 'INIT_REVIEW',
    stageCode: 'INITIATION',
    rubricId: '33333333-3333-4333-8333-333333333301',
    retryPolicy: { allowRetry: true, maxAttempts: 2, attemptScoreCaps: [100, 90] },
    status: 'IN_PROGRESS',
    activityIds: [SEED_ACT1_INIT_ID, SEED_ACT4_PROJ2_INIT_ID],
  },
  {
    id: SEED_REVIEW_DESIGN_ID,
    reviewCode: 'RV-2026-002',
    title: '数字孪生底座系统设计评审',
    kindCode: 'DESIGN_REVIEW',
    stageCode: 'DESIGN',
    rubricId: '33333333-3333-4333-8333-333333333302',
    retryPolicy: { allowRetry: true, maxAttempts: 3, attemptScoreCaps: [100, 90, 85] },
    status: 'IN_PROGRESS',
    activityIds: [SEED_ACT2_DESIGN_ID],
  },
  {
    id: SEED_REVIEW_PRE_ACCEPT_ID,
    reviewCode: 'RV-2026-003',
    title: '数字孪生底座初验评审',
    kindCode: 'PRE_ACCEPT_REVIEW',
    stageCode: 'PRE_ACCEPTANCE',
    rubricId: '33333333-3333-4333-8333-333333333303',
    retryPolicy: { allowRetry: true, maxAttempts: null, attemptScoreCaps: [] },
    status: 'PLANNING',
    activityIds: [SEED_ACT3_PRE_ACCEPT_ID],
  },
];

/**
 * v6：种子评审任务。设计评审的两位专家各有一个任务（项目已开评，任务锁定）；
 * 立项评审不预置任务，留给演示「分派台」：数字孪生已通过，二号项目待分派。
 */
export const SEED_TASK_DESIGN_ZHANG_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01';
export const SEED_TASK_DESIGN_LI_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02';

export const SEED_TASKS: Array<{
  id: string;
  title: string;
  /** SEED_USERS 的下标。 */
  assigneeIndex: number;
  reviewId: string;
  projectIds: string[];
}> = [
  {
    id: SEED_TASK_DESIGN_ZHANG_ID,
    title: 'RV-2026-002 数字孪生底座系统设计评审',
    assigneeIndex: 2,
    reviewId: SEED_REVIEW_DESIGN_ID,
    projectIds: [SEED_PROJ1_ID],
  },
  {
    id: SEED_TASK_DESIGN_LI_ID,
    title: 'RV-2026-002 数字孪生底座系统设计评审',
    assigneeIndex: 3,
    reviewId: SEED_REVIEW_DESIGN_ID,
    projectIds: [SEED_PROJ1_ID],
  },
];

/** 设计评审上次确认分派的参数（每个项目 2 位专家、不设上限）。 */
export const SEED_DESIGN_DISPATCH_PARAMS = { expertsPerProject: 2, maxProjectsPerExpert: null };

export const SEED_EXEC1_INIT_ID = '88888888-8888-4888-8888-888888888801';
export const SEED_EXEC2_DESIGN_ID = '88888888-8888-4888-8888-888888888802';

export const SEED_SUB_ZHANG_ID = '99999999-9999-4999-8999-999999999901';

/**
 * v7：已出分的立项评审上两位专家的评分（张、王），出分时据此算出总体评分。
 * expertIndex 为 SEED_USERS 的下标。
 */
export const SEED_INIT_EXPERT_SCORES: Array<{
  submissionId: string;
  expertIndex: number;
  score: ExpertScoreDTO;
}> = [
  {
    submissionId: '99999999-9999-4999-8999-999999999911',
    expertIndex: 2,
    score: {
      items: [
        { itemId: 'init_val_01', score: 23, comment: '' },
        { itemId: 'init_val_02', score: 13.5, comment: '' },
        { itemId: 'init_tech_01', score: 32, comment: '' },
        { itemId: 'init_del_01', score: 22.5, comment: '' },
        { itemId: 'init_bonus_01', score: 3, comment: '可复用既有数据中台接口。' },
      ],
      overallComment: '立项目标明确，投入产出合理。',
    },
  },
  {
    submissionId: '99999999-9999-4999-8999-999999999912',
    expertIndex: 4,
    score: {
      items: [
        { itemId: 'init_val_01', score: 22, comment: '' },
        { itemId: 'init_val_02', score: 14, comment: '' },
        { itemId: 'init_tech_01', score: 31, comment: '' },
        { itemId: 'init_del_01', score: 22, comment: '' },
        { itemId: 'init_bonus_01', score: 2, comment: '' },
      ],
      overallComment: '同意立项。',
    },
  },
];

export const SEED_DESIGN_MATERIALS: MaterialRef[] = [
  {
    id: 'mat_design_doc',
    title: '数字孪生工厂底座系统设计说明书 v1.2',
    description: '线下面对面评审纸质材料编号 #TW-2026-08（现场分发）',
    versionTag: 'v1.2',
    isOnline: false,
  },
  {
    id: 'mat_stress_report',
    title: '内网压测基线对比报告（Confluence 只读链接）',
    description: '包含核心网关与孪生 engine P99 延迟实测记录',
    versionTag: '2026-Q4',
    isOnline: true,
    onlineUrl: 'https://intranet.foliover.local/docs/tw-stress-report',
    mimeType: 'text/html',
  },
];

/** 张专家已提交的设计评审评分（专家评分只含主观项）。 */
export const SEED_ZHANG_DESIGN_SCORE: ExpertScoreDTO = {
  items: [
    { itemId: 'arch_01', score: 27.5, comment: '总体分层合理，建议明确备节点切换 SLA。' },
    { itemId: 'data_01', score: 26, comment: '分支链表部分唯一索引与锁边界设计清晰。' },
    { itemId: 'sec_veto_01', passed: true, comment: '' },
    { itemId: 'del_score_01', score: 35, comment: '契约规范完整。' },
    { itemId: 'design_risk_text', comment: '建议补充高并发场景下的连接池监控告警阈值。' },
  ],
  overallComment: '整体架构扎实，同意进入下一阶段，需落实连接池告警。',
};

/** Well-known password of the demo accounts. Only acceptable outside production. */
export const SEED_DEMO_PASSWORD = 'Foliover@2026';

export interface SeedCredentialPolicy {
  password: string;
  mustChangePwd: boolean;
}

/**
 * Decides the initial password of seeded accounts and whether they must change it on first login.
 * - NODE_ENV=production (the Docker image) always forces a password change, so a deployment never
 *   keeps a publicly known admin password after first login.
 * - SEED_INITIAL_PASSWORD replaces the well-known demo password (min. 12 characters).
 * - SEED_FORCE_PASSWORD_CHANGE=true forces the change outside production too.
 */
export function resolveSeedCredentialPolicy(
  env: Record<string, string | undefined> = process.env,
): SeedCredentialPolicy {
  const custom = env.SEED_INITIAL_PASSWORD?.trim();
  if (custom !== undefined && custom !== '' && custom.length < 12) {
    throw new Error('SEED_INITIAL_PASSWORD must be at least 12 characters long');
  }
  const isProduction = env.NODE_ENV === 'production';
  return {
    password: custom || SEED_DEMO_PASSWORD,
    mustChangePwd: isProduction || env.SEED_FORCE_PASSWORD_CHANGE === 'true',
  };
}
