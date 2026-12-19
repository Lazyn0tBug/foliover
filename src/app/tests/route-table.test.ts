import { describe, expect, test } from 'bun:test';
import { can, canOpenRubrics, isScoreBlind } from '../permissions.ts';
import {
  FALLBACK_TITLE,
  ROUTES,
  isNavActive,
  matchPattern,
  navItemsFor,
  normalizePath,
  resolveRoute,
} from '../route-table.ts';

const biz = { platformRole: 'BIZ_ADMIN' as const, isExpert: false };
const sys = { platformRole: 'SYS_ADMIN' as const, isExpert: false };
const user = { platformRole: 'USER' as const, isExpert: false };
const expert = { platformRole: 'USER' as const, isExpert: true };

describe('matchPattern', () => {
  test('整段匹配并取出参数', () => {
    expect(matchPattern('/projects/:projectId', '/projects/p1')).toEqual({ projectId: 'p1' });
    expect(matchPattern('/executions/:execId/score', '/executions/e1/score')).toEqual({
      execId: 'e1',
    });
  });

  test('段数不同或固定段不同则不匹配', () => {
    expect(matchPattern('/projects/:projectId', '/projects')).toBeNull();
    expect(matchPattern('/projects/:projectId', '/projects/p1/extra')).toBeNull();
    expect(matchPattern('/executions/:execId/score', '/executions/e1/result')).toBeNull();
  });

  test('根路径', () => {
    expect(matchPattern('/', '/')).toEqual({});
    expect(matchPattern('/', '/projects')).toBeNull();
  });
});

describe('resolveRoute', () => {
  test('每个页面的网址都能对上', () => {
    const cases: Array<[string, string, Record<string, string>]> = [
      ['/', 'todos', {}],
      ['/projects', 'projects', {}],
      ['/projects/p1', 'projectDetail', { projectId: 'p1' }],
      ['/reviews', 'reviews', {}],
      ['/reviews/r1', 'reviewDetail', { reviewId: 'r1' }],
      ['/dashboard', 'resultsDashboard', {}],
      ['/dashboard/projects/p1', 'projectDashboard', { projectId: 'p1' }],
      ['/activities/a1', 'activity', { activityId: 'a1' }],
      ['/executions/e1/score', 'executionScore', { execId: 'e1' }],
      ['/executions/e1/manage', 'executionManage', { execId: 'e1' }],
      ['/executions/e1/result', 'executionResult', { execId: 'e1' }],
      ['/rubrics', 'rubrics', {}],
      ['/stages', 'stages', {}],
      ['/review-kinds', 'reviewKinds', {}],
      ['/experts', 'experts', {}],
      ['/admin', 'admin', {}],
    ];
    for (const [path, id, params] of cases) {
      const m = resolveRoute(path, biz);
      expect(m.id).toBe(id as never);
      expect(m.params).toEqual(params);
    }
  });

  test('路由表里的每一项都有测试覆盖到的网址', () => {
    expect(ROUTES.length).toBe(16);
  });

  test('只有业务管理员能进的页面，其他角色看到工作台', () => {
    for (const path of ['/reviews', '/reviews/r1', '/dashboard', '/stages', '/review-kinds']) {
      expect(resolveRoute(path, user)).toEqual({ id: 'todos', params: {}, title: FALLBACK_TITLE });
      expect(resolveRoute(path, sys).id).toBe('todos');
      expect(resolveRoute(path, biz).id).not.toBe('todos');
    }
  });

  test('专家库：系统管理员与业务管理员都能进（与服务端 EXPERT_POOL_MANAGE 一致）', () => {
    expect(resolveRoute('/experts', sys).id).toBe('experts');
    expect(resolveRoute('/experts', biz).id).toBe('experts');
    expect(resolveRoute('/experts', user).id).toBe('todos');
    expect(resolveRoute('/experts', expert).id).toBe('todos');
  });

  test('管理台：系统管理员与业务管理员能进，标题按角色不同', () => {
    expect(resolveRoute('/admin', sys).title).toBe('系统管理与运维');
    expect(resolveRoute('/admin', biz).title).toBe('全链路审计日志');
    expect(resolveRoute('/admin', user).id).toBe('todos');
  });

  test('评分模型：业务管理员与专家能进，普通非专家用户与系统管理员回到工作台', () => {
    expect(resolveRoute('/rubrics', biz).id).toBe('rubrics');
    expect(resolveRoute('/rubrics', expert).id).toBe('rubrics');
    expect(resolveRoute('/rubrics', user).id).toBe('todos');
    expect(resolveRoute('/rubrics', sys).id).toBe('todos');
  });

  test('不限角色的页面：项目、活动、评审执行、项目结果看板', () => {
    for (const path of [
      '/projects',
      '/projects/p1',
      '/activities/a1',
      '/executions/e1/score',
      '/executions/e1/result',
      '/dashboard/projects/p1',
    ]) {
      expect(resolveRoute(path, user).id).not.toBe('todos');
    }
  });

  test('未知网址显示工作台，标题为「工作台」；首页标题为「工作台与待办」', () => {
    expect(resolveRoute('/nope', biz)).toEqual({ id: 'todos', params: {}, title: FALLBACK_TITLE });
    expect(resolveRoute('/', user).title).toBe('工作台与待办');
  });
});

describe('navItemsFor', () => {
  const paths = (u: Parameters<typeof navItemsFor>[0]) => navItemsFor(u).map((i) => i.path);

  test('普通用户只有工作台与项目', () => {
    expect(paths(user)).toEqual(['/', '/projects']);
  });

  test('专家多一个评分模型', () => {
    expect(paths(expert)).toEqual(['/', '/projects', '/rubrics']);
  });

  test('业务管理员的完整菜单', () => {
    expect(paths(biz)).toEqual([
      '/',
      '/projects',
      '/rubrics',
      '/reviews',
      '/dashboard',
      '/stages',
      '/review-kinds',
      '/experts',
      '/admin',
    ]);
  });

  test('系统管理员：工作台、项目、专家库、系统管理', () => {
    expect(navItemsFor(sys).map((i) => i.label)).toEqual([
      '工作台与待办',
      '项目与阶段治理',
      '专家库维护',
      '系统管理与运维',
    ]);
  });

  test('侧栏给出的入口，路由都放行（入口与 allow 不会各说各话）', () => {
    for (const u of [user, expert, biz, sys]) {
      for (const item of navItemsFor(u)) {
        expect(resolveRoute(item.path, u).title).not.toBe(FALLBACK_TITLE);
      }
    }
  });
});

describe('isNavActive', () => {
  const [todos, projects] = navItemsFor(biz);
  const reviews = navItemsFor(biz).find((i) => i.path === '/reviews')!;

  test('工作台只在首页高亮', () => {
    expect(isNavActive(todos!, '/')).toBe(true);
    expect(isNavActive(todos!, '/projects')).toBe(false);
  });

  test('项目入口覆盖项目、活动与评审执行页面', () => {
    expect(isNavActive(projects!, '/projects')).toBe(true);
    expect(isNavActive(projects!, '/projects/p1')).toBe(true);
    expect(isNavActive(projects!, '/activities/a1')).toBe(true);
    expect(isNavActive(projects!, '/executions/e1/result')).toBe(true);
  });

  test('按整段判断前缀：评审入口不会在评审种类页高亮', () => {
    expect(isNavActive(reviews, '/reviews/r1')).toBe(true);
    expect(isNavActive(reviews, '/review-kinds')).toBe(false);
  });
});

describe('permissions', () => {
  test('页面用到的能力：按角色给出', () => {
    expect(can(biz, 'PROJECT_MANAGE')).toBe(true);
    expect(can(sys, 'PROJECT_MANAGE')).toBe(false);
    expect(can(sys, 'USER_MANAGE')).toBe(true);
    expect(can(biz, 'USER_MANAGE')).toBe(false);
    expect(can(sys, 'EXPERT_POOL_MANAGE')).toBe(true);
    expect(can(user, 'AUDIT_VIEW')).toBe(false);
  });

  test('只有系统管理员受分数盲视隔离', () => {
    expect(isScoreBlind(sys)).toBe(true);
    expect(isScoreBlind(biz)).toBe(false);
    expect(isScoreBlind(user)).toBe(false);
  });

  test('canOpenRubrics：业务管理员或专家', () => {
    expect(canOpenRubrics(biz)).toBe(true);
    expect(canOpenRubrics(expert)).toBe(true);
    expect(canOpenRubrics(user)).toBe(false);
    expect(canOpenRubrics(sys)).toBe(false);
  });
});

test('normalizePath 补开头斜杠', () => {
  expect(normalizePath('projects')).toBe('/projects');
  expect(normalizePath('/projects')).toBe('/projects');
});
