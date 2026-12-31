import { z } from 'zod';
import { required, uuidId } from './fields.ts';

const OutcomeEntrySchema = z.object({
  category: required('成果类别不能为空').max(128, '成果类别过长'),
  agreedCount: z.number().int('约定数须为整数').min(0, '约定数不能为负'),
  completedCount: z.number().int('完成数须为整数').min(0, '完成数不能为负'),
  note: z.string().max(500).nullable().optional(),
});

export const checkRequests = {
  createEvaluationItem: z.object({
    code: required('评价项编码不能为空').max(64),
    name: required('评价项名称不能为空').max(128),
    options: z.array(z.string().trim().min(1)).min(1, '至少需要一个可选取值'),
    sortOrder: z.number().int().min(1).optional(),
    isActive: z.boolean().optional(),
  }),
  updateEvaluationItem: z.object({
    name: z.string().trim().min(1).max(128).optional(),
    options: z.array(z.string().trim().min(1)).min(1).optional(),
    sortOrder: z.number().int().min(1).optional(),
    isActive: z.boolean().optional(),
  }),
  openCheckRound: z.object({
    month: z.string().trim().max(7).nullable().optional(),
    bulletinNote: z.string().max(500).nullable().optional(),
  }),
  recordCheckResult: z.object({
    results: z.record(z.string(), z.string()).optional(),
    outcomeEntries: z.array(OutcomeEntrySchema).optional(),
    note: z.string().max(500).nullable().optional(),
    markUnsubmitted: z.boolean().optional(),
  }),
  confirmMonthlyRound: z.object({
    note: z.string().max(500).nullable().optional(),
    supersedesId: uuidId('原确认登记').nullable().optional(),
  }),
  confirmProjectCheck: z.object({
    result: z.string().trim().max(32).nullable().optional(),
    materialIds: z.array(uuidId('依据资料')).optional(),
    note: z.string().max(500).nullable().optional(),
    supersedesId: uuidId('原确认登记').nullable().optional(),
  }),
} as const;
