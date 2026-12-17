/**
 * 请求体·登录与改密码（接口 routes-auth-admin.ts，前端 src/api/account.ts）。
 */
import { z } from 'zod';
import { required } from './fields.ts';

export const authRequests = {
  login: z.object({
    username: required('账号'),
    password: z.string({ error: '请输入账号和密码' }).min(1, { error: '请输入账号和密码' }),
  }),
  changePassword: z.object({
    oldPassword: z.string({ error: '请输入原密码' }),
    newPassword: z
      .string({ error: '新密码长度至少 8 位' })
      .min(8, { error: '新密码长度至少 8 位' }),
  }),
} as const;
