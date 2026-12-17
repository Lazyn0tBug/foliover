import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'pathe';
import { Query, Req } from '../src/requests.ts';

describe('API request schemas', () => {
  it('trims login input and rejects an empty password', () => {
    expect(Req.login.parse({ username: '  admin ', password: 'x' })).toEqual({
      username: 'admin',
      password: 'x',
    });
    expect(Req.login.safeParse({ username: 'admin', password: '' }).success).toBe(false);
  });

  it('only accepts http(s) or mock:// model endpoints', () => {
    const base = { displayName: 'm', apiKey: 'k', modelName: 'gpt' };
    expect(Req.createModel.safeParse({ ...base, baseUrl: 'file:///etc/passwd' }).success).toBe(
      false,
    );
    expect(
      Req.createModel.safeParse({ ...base, baseUrl: 'https://api.example.com/v1' }).success,
    ).toBe(true);
  });

  it('turns null scores into undefined for the rubric engine', () => {
    const parsed = Req.submission.parse({
      items: [{ itemId: 'a', score: null, passed: null }],
    });
    expect(parsed.items[0]).toEqual({
      itemId: 'a',
      score: undefined,
      passed: undefined,
      comment: '',
    });
    expect(Req.submission.safeParse({ responses: { items: [] } }).success).toBe(false);
  });

  it('clamps paging and reads boolean query flags', () => {
    expect(Query.listUsers.parse({ page: '0', pageSize: '999' })).toMatchObject({
      page: 1,
      pageSize: 100,
    });
    expect(Query.includeInactive.parse({ includeInactive: 'true' }).includeInactive).toBe(true);
    expect(Query.includeInactive.safeParse({ includeInactive: 'yes' }).success).toBe(false);
  });

  // Req 由 src/requests/ 下各分区展开合并；重名的键会被后面的分区悄悄覆盖，新加的分区忘了合并也不会报错
  it('merges every request section into Req without duplicate keys', async () => {
    const dir = path.join(import.meta.dir, '../src/requests');
    const seen = new Map<string, string>();
    const duplicates: string[] = [];
    for (const file of fs
      .readdirSync(dir)
      .filter((name) => name.endsWith('.ts'))
      .sort()) {
      const mod = (await import(path.join(dir, file))) as Record<string, unknown>;
      for (const [exportName, value] of Object.entries(mod)) {
        if (!exportName.endsWith('Requests')) continue;
        for (const key of Object.keys(value as object)) {
          const earlier = seen.get(key);
          if (earlier) duplicates.push(`${key} (${earlier}, ${file})`);
          seen.set(key, file);
        }
      }
    }
    expect(duplicates).toEqual([]);
    expect([...seen.keys()].sort()).toEqual(Object.keys(Req).sort());
  });
});
