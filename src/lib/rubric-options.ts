import { apiFetch } from './api.ts';

/** v7.3：评分模型目录里的一个版本 */
export interface RubricVersionOption {
  id: string;
  code: string;
  name: string;
  version: number;
  completed: boolean;
}

interface RubricModelPage {
  items: Array<{
    code: string;
    name: string;
    versions: Array<{ id: string; version: number; completed: boolean }>;
  }>;
  total: number;
}

/** 读出全部评分模型版本（按模型分页读取，新版本在前） */
export async function loadRubricVersions(): Promise<RubricVersionOption[]> {
  const out: RubricVersionOption[] = [];
  for (let page = 1; page <= 20; page += 1) {
    const data = await apiFetch<RubricModelPage>(`/rubrics?page=${page}&pageSize=50`);
    for (const m of data.items) {
      for (const v of m.versions) {
        out.push({
          id: v.id,
          code: m.code,
          name: m.name,
          version: v.version,
          completed: v.completed,
        });
      }
    }
    if (page * 50 >= data.total) break;
  }
  return out;
}

/** 可选用的版本：只有完成的版本 */
export async function loadSelectableRubricVersions(): Promise<RubricVersionOption[]> {
  return (await loadRubricVersions()).filter((v) => v.completed);
}

export function rubricVersionLabel(v: { name: string; version: number }): string {
  return `${v.name} v${v.version}`;
}
