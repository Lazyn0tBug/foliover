import { describe, expect, it } from 'bun:test';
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
});
