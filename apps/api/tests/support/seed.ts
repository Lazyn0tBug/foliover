/**
 * 接口测试用到的种子数据编号与演示密码。
 *
 * apps/ 下的代码（含测试）不引用 packages/db（一致性检查第 7 条），所以这里照抄种子里的值；
 * packages/db/tests/seed-test-ids.test.ts 核对它们与 packages/db/src/seed-data.ts 一致，种子改了会报错。
 */

/** 种子账号的演示密码（开发与测试环境不强制改密码）。 */
export const SEED_PASSWORD = 'Foliover@2026';

/** 种子账号：用户名 → 编号。 */
export const SEED_USER_IDS = {
  admin: '11111111-1111-4111-8111-111111111101',
  pmo: '11111111-1111-4111-8111-111111111102',
  zhang_arch: '11111111-1111-4111-8111-111111111103', // DEPT_ARCH / IND_FIN
  li_sec: '11111111-1111-4111-8111-111111111104', // DEPT_QA / IND_ENERGY
  wang_qa: '11111111-1111-4111-8111-111111111105', // DEPT_QA / IND_GOV
  zhao_mfg: '11111111-1111-4111-8111-111111111106', // DEPT_BIZ / IND_MFG
  chen_dev: '11111111-1111-4111-8111-111111111107',
  zhou_lead: '11111111-1111-4111-8111-111111111108',
} as const;

export type SeedUsername = keyof typeof SEED_USER_IDS;

/** 种子里的四位专家（zhang_arch、li_sec、wang_qa、zhao_mfg）：用户名 → 编号。 */
export const SEED_EXPERT_IDS = {
  zhang_arch: SEED_USER_IDS.zhang_arch,
  li_sec: SEED_USER_IDS.li_sec,
  wang_qa: SEED_USER_IDS.wang_qa,
  zhao_mfg: SEED_USER_IDS.zhao_mfg,
} as const;

/** 编号 → 用户名（按专家编号取登录令牌时用）。 */
export const SEED_USERNAME_BY_ID = new Map<string, SeedUsername>(
  (Object.entries(SEED_USER_IDS) as Array<[SeedUsername, string]>).map(([name, id]) => [id, name]),
);

export const SEED_MOCK_MODEL_ID = '22222222-2222-4222-8222-222222222201';

/** 种子评分模型。 */
export const SEED_RUBRIC_INIT_ID = '33333333-3333-4333-8333-333333333311'; // RUBRIC_INIT_SCORE
export const SEED_RUBRIC_DESIGN_ID = '33333333-3333-4333-8333-333333333312'; // RUBRIC_DESIGN_HYBRID
export const SEED_RUBRIC_GATE_ID = '33333333-3333-4333-8333-333333333313'; // RUBRIC_GATE_RELEASE

/** 种子评分模型的初始基线（均已确认，可被评审选用）。 */
export const SEED_BASELINE_INIT_ID = '33333333-3333-4333-8333-333333333321';
export const SEED_BASELINE_DESIGN_ID = '33333333-3333-4333-8333-333333333322';
export const SEED_BASELINE_GATE_ID = '33333333-3333-4333-8333-333333333323';

/**
 * 种子评审的评审基线（内容复制自初始基线）：立项、设计评审已开评，基线已冻结；
 * 初验评审筹备中，基线是临时基线、未确认，不能被其他评审选用。
 */
export const SEED_REVIEW_BASELINE_INIT_ID = '33333333-3333-4333-8333-333333333301';
export const SEED_REVIEW_BASELINE_DESIGN_ID = '33333333-3333-4333-8333-333333333302';
export const SEED_REVIEW_BASELINE_GATE_ID = '33333333-3333-4333-8333-333333333303';

export const SEED_PROJ1_ID = '44444444-4444-4444-8444-444444444401';
export const SEED_PROJ2_ID = '44444444-4444-4444-8444-444444444402';
export const SEED_PROJECT_SET1_ID = '66666666-6666-4666-8666-666666666601';

export const SEED_REVIEW_INIT_ID = '77777777-7777-4777-8777-777777777701';
export const SEED_REVIEW_DESIGN_ID = '77777777-7777-4777-8777-777777777702';
export const SEED_REVIEW_PRE_ACCEPT_ID = '77777777-7777-4777-8777-777777777703';

export const SEED_EXPERT_GROUP_ID = '88888888-8888-4888-8888-888888888801';

/** 格式正确、库里没有的编号（测 404 用）。 */
export const MISSING_ID = '99999999-9999-4999-8999-999999999999';
