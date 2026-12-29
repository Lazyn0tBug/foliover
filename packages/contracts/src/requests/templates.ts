/**
 * 请求体·模板与目录（routes-templates.ts，前端 templates.ts）：评审模型。
 * 只检查形状；最多次数与性质、分数上限个数等规则由 domain/review/review-models.ts 校验。
 */
import { z } from 'zod';
import { nullableText } from './fields.ts';

const NatureSchema = z.enum(['DECISIVE', 'ADVISORY'], { error: '无效的评审性质' });
const ReviewModeSchema = z.enum(['EXPERT_GROUP', 'FORMAL_MEETING'], { error: '无效的组织方式' });
const ConfirmBasisSchema = z.enum(['SIGNED_MATERIAL', 'SCORE_RESULT'], { error: '无效的确认依据' });
const intField = (label: string) =>
  z.number({ error: `${label}必须为数字` }).int({ error: `${label}必须为整数` });
const scoreCaps = z.array(z.number({ error: '分数上限必须为数字' }).nullable(), {
  error: '各次分数上限必须为数组',
});

const reviewModelFields = {
  name: z.string({ error: '评审模型名称必须为字符串' }),
  nature: NatureSchema,
  reviewMode: ReviewModeSchema,
  requiredExperts: intField('专家人数').nullable().optional(),
  maxRounds: intField('最多次数'),
  scoreCaps: scoreCaps.optional(),
  allowRevoke: z.boolean({ error: '能否撤回必须为是或否' }),
  confirmBasis: ConfirmBasisSchema,
  description: nullableText('说明'),
  isActive: z.boolean({ error: '启用必须为是或否' }).optional(),
  sortOrder: intField('次序').optional(),
};

export const templateRequests = {
  createReviewModel: z.object(reviewModelFields),
  /** 修改评审模型：只提交要改的项，编码不可改 */
  updateReviewModel: z.object(reviewModelFields).partial(),
} as const;
