/**
 * 各分区共用的字段写法：文本、编号、截断、只查「是对象」交给领域层校验的结构，以及几处共用的枚举与结构。
 */
import { z } from 'zod';

export const trimmed = (label: string) => z.string({ error: `${label}必须为字符串` }).trim();

export const required = (label: string) => trimmed(label).min(1, { error: `${label}不能为空` });

export const optionalText = (label: string) =>
  z.string({ error: `${label}必须为字符串` }).optional();

export const nullableText = (label: string) =>
  z.string({ error: `${label}必须为字符串` }).nullish();

/** 系统里的编号都是 UUID（不限版本）；先在入口挡下格式不对的值，PostgreSQL 的 uuid 列才不会报错。 */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 必填编号。 */
export const uuidId = (label: string) =>
  z
    .string({ error: `${label}编号必须为字符串` })
    .trim()
    .regex(UUID_RE, { error: `${label}编号格式无效` });

/** 可不填的编号：保留 null 与空字符串原有含义（不填、清空），其余必须是 UUID。 */
export const optionalId = (label: string) => z.union([z.literal(''), uuidId(label)]).nullish();

export const idList = (label: string) => z.array(uuidId(label), { error: `${label}必须为数组` });

/** 截断到 max 个字符的文本（输入本身不得超过 20000 字符）。 */
export const clipped = (max: number) =>
  z
    .string({ error: '必须为字符串' })
    .max(20_000, { error: '文本过长' })
    .transform((s) => (s.length > max ? `${s.slice(0, max)}…` : s));

/** 元任务与材料清单的关系 */
export const MaterialRoleSchema = z
  .enum(['PUBLISH_LIST', 'SUBMIT_BY_LIST'], { error: '材料清单的取值不正确' })
  .nullish();

export const AccountKindSchema = z.enum(['PERSON', 'ADMIN'], { error: '无效的账号种类' });

export const PersonRoleSchema = z.enum(['LEADER', 'BIZ_ADMIN', 'EXPERT'], {
  error: '无效的人员角色',
});

export const UserStatusSchema = z.enum(['ACTIVE', 'DISABLED'], { error: '无效的账号状态' });

export const VisibilityScopeSchema = z.enum(['PUBLIC_INTERNAL', 'DEPT_ONLY', 'RESTRICTED'], {
  error: '无效的可见范围',
});

export const ActivityTypeSchema = z.enum(['REVIEW', 'MONTHLY_AUDIT', 'CHECKPOINT'], {
  error: '无效的活动类型',
});

export const TaskTypeSchema = z.enum(['REVIEW'], { error: '无效的任务类型' });

/** 由 domain 層逐項檢查的物件（材料、階段、評分體系等），入口只確認它是物件。 */
export const looseObject = (label: string) => z.looseObject({}, { error: `${label}必须为对象` });

/** 同上，但交給 domain 時標成它預期的型別；欄位內容仍由 domain 驗證器檢查。 */
// 运行时只查「是对象」，细节交给 domain 校验；类型上输入与输出都记为 T，
// 这样前端按 Body<K> 送 DTO（接口类型，没有索引签名）也能通过 tsc。
export const domainChecked = <T>(label: string) =>
  looseObject(label).transform((v) => v as unknown as T) as unknown as z.ZodType<T, T>;

/** 前端可能送 null 表示「未填」，domain DTO 只認 undefined，這裡統一轉換。 */
export const nullToUndefined = <T extends z.ZodType>(schema: T) =>
  schema.nullish().transform((v) => (v ?? undefined) as Exclude<z.output<T>, null> | undefined);

export const RetryPolicyInputSchema = z.looseObject(
  {
    allowRetry: z.boolean({ error: 'retryPolicy.allowRetry 必须为布尔值' }),
    maxAttempts: z.number().int().min(1).max(20).nullish(),
    attemptScoreCaps: z.array(z.number().positive()).optional(),
  },
  { error: 'retryPolicy 必须为对象' },
);

/** 一个评估项的专家评分（计分项填 score，通过项填 passed，意见项只有 comment） */
export const ItemScoreSchema = z.object({
  itemId: required('评估项 itemId'),
  score: nullToUndefined(z.number({ error: '得分必须为数字' }).finite()),
  passed: nullToUndefined(z.boolean({ error: '通过与否必须为真假值' })),
  comment: z.string({ error: '说明必须为字符串' }).optional().default(''),
});
