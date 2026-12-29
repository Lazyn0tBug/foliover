import { DomainError } from './errors.ts';

function fail(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message);
}

/** 文字列表：去掉空白项与重复项，限制项数与每项长度。 */
export function textList(
  value: unknown,
  label: string,
  maxItems: number,
  maxLen: number,
): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail(`${label}必须为列表`);
  const out: string[] = [];
  for (const v of value) {
    const s = String(v ?? '').trim();
    if (!s) continue;
    if (s.length > maxLen) fail(`${label}的每一项不超过 ${maxLen} 字`);
    if (!out.includes(s)) out.push(s);
  }
  if (out.length > maxItems) fail(`${label}最多 ${maxItems} 项`);
  return out;
}
