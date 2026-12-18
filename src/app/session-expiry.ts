/**
 * 登录页上的失效说明：服务端给的原因（如「登录会话已过期或已被注销」）去掉末尾的「请重新登录」，
 * 再统一补上下一步，避免说两遍。
 */
export function sessionExpiredNotice(serverMessage: string): string {
  const reason = serverMessage.replace(/[，,。]?\s*请重新登录[。.]?\s*$/, '').trim();
  return `${reason || '登录已失效'}。请重新登录，登录后回到刚才的页面。`;
}
