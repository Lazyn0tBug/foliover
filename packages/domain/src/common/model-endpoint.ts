/**
 * 模型接口地址与已保存密钥的绑定规则（接口与前端表单共用）。
 *
 * 已保存的 API Key 只会发给保存它时的接口地址：管理员改了地址却不重填密钥时，
 * 若沿用旧密钥，填一个自己控制的地址再点「测试连通」就能拿到密钥原文，
 * 而系统设计上密钥只以遮蔽后的样子显示，连系统管理员也看不到原文。
 */

/** 内置离线模型的地址前缀：不需要真实密钥，也不发出任何网络请求。 */
export const MOCK_MODEL_URL_PREFIX = 'mock://';

export function isMockModelUrl(url: string): boolean {
  return url.trim().startsWith(MOCK_MODEL_URL_PREFIX);
}

/** 比较用的地址：去掉前后空白与结尾斜杠（调用模型时也是这样拼接口路径的）。 */
export function normalizeModelBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * 新地址与已保存的地址不同、且新地址不是内置离线模型时，必须重新填写 API Key。
 * 只比较规范化后的整串地址，大小写不同也算不同（宁可多要求一次密钥）。
 */
export function modelKeyMustBeReentered(savedUrl: string, nextUrl: string): boolean {
  if (isMockModelUrl(nextUrl)) return false;
  return normalizeModelBaseUrl(savedUrl) !== normalizeModelBaseUrl(nextUrl);
}

/** 不满足上面规则时给用户看的提示。 */
export const MODEL_KEY_REENTER_MESSAGE =
  '接口地址已更改，请重新填写 API Key（已保存的密钥只会发给原来的地址）';
