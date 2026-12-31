import { describe, expect, test } from 'bun:test';
import {
  can,
  canOpenRubrics,
  homePathFor,
  isReadOnlyViewer,
  isScoreBlind,
  isSystemOpsAccount,
} from '../permissions.ts';
import {
  FALLBACK_TITLE,
  ROUTES,
  configMenuItemsFor,
  isNavActive,
  matchPattern,
  navItemsFor,
  normalizePath,
  resolveRoute,
  spaceOfPath,
  subNavItemsFor,
  topSpacesFor,
} from '../route-table.ts';

const person = {
  accountKind: 'PERSON' as const,
  isLeader: false,
  isBizAdmin: false,
  isExpert: false,
};
const biz = { ...person, isBizAdmin: true };
const sys = { ...person, accountKind: 'ADMIN' as const };
const user = person;
const expert = { ...person, isExpert: true };
const leader = { ...person, isLeader: true };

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
      ['/projects/p1/materials', 'projectMaterials', { projectId: 'p1' }],
      ['/project-sets/s1/tasks', 'projectSetTasks', { projectSetId: 's1' }],
      ['/reviews', 'reviews', {}],
      ['/reviews/r1', 'reviewDetail', { reviewId: 'r1' }],
      ['/checks', 'checks', {}],
      ['/checks/t1', 'checkDetail', { taskId: 't1' }],
      ['/delivery', 'delivery', {}],
      ['/capabilities', 'capabilities', {}],
      ['/achievements', 'achievements', {}],
      ['/dashboard', 'resultsDashboard', {}],
      ['/dashboard/projects/p1', 'projectDashboard', { projectId: 'p1' }],
      ['/activities/a1', 'activity', { activityId: 'a1' }],
      ['/executions/e1/score', 'executionScore', { execId: 'e1' }],
      ['/executions/e1/manage', 'executionManage', { execId: 'e1' }],
      ['/executions/e1/result', 'executionResult', { execId: 'e1' }],
      ['/rubrics', 'rubrics', {}],
      ['/task-templates', 'taskTemplates', {}],
      ['/meta-task-templates', 'metaTaskTemplates', {}],
      ['/review-models', 'reviewModels', {}],
      ['/material-sets', 'materialSets', {}],
      ['/material-kinds', 'materialKinds', {}],
      ['/experts', 'experts', {}],
      ['/people', 'people', {}],
      ['/admin', 'admin', {}],
    ];
    for (const [path, id, params] of cases) {
      const m = resolveRoute(path, biz);
      expect(m.id).toBe(id as never);
      expect(m.params).toEqual(params);
    }
  });

  test('路由表里的每一项都有测试覆盖到的网址', () => {
    expect(ROUTES.length).toBe(27);
  });

  test('只有业务管理员能进的页面，其他角色看到工作台', () => {
    for (const path of [
      '/reviews',
      '/reviews/r1',
      '/dashboard',
      '/task-templates',
      '/meta-task-templates',
      '/review-models',
      '/material-sets',
      '/material-kinds',
    ]) {
      expect(resolveRoute(path, user)).toEqual({ id: 'todos', params: {}, title: FALLBACK_TITLE });
      expect(resolveRoute(path, sys).id).toBe('todos');
      expect(resolveRoute(path, biz).id).not.toBe('todos');
    }
  });

  test('专家库与人员库：只有业务管理员能进（与服务端 EXPERT_POOL_MANAGE、PERSON_MANAGE 一致）', () => {
    expect(resolveRoute('/experts', sys).id).toBe('todos');
    expect(resolveRoute('/experts', biz).id).toBe('experts');
    expect(resolveRoute('/people', biz).id).toBe('people');
    expect(resolveRoute('/people', sys).id).toBe('todos');
    expect(resolveRoute('/people', leader).id).toBe('todos');
    expect(resolveRoute('/experts', user).id).toBe('todos');
    expect(resolveRoute('/experts', expert).id).toBe('todos');
  });

  test('管理台：系统管理员与业务管理员能进，标题按角色不同', () => {
    expect(resolveRoute('/admin', sys).title).toBe('系统管理与运维');
    expect(resolveRoute('/admin', biz).title).toBe('全链路审计日志');
    expect(resolveRoute('/admin', user).id).toBe('todos');
    expect(resolveRoute('/admin', leader).id).toBe('todos');
  });

  test('领导：能看结果看板，不能进维护类页面', () => {
    expect(resolveRoute('/dashboard', leader).id).toBe('resultsDashboard');
    for (const path of ['/reviews', '/task-templates', '/experts', '/rubrics']) {
      expect(resolveRoute(path, leader).id).toBe('todos');
    }
  });

  test('评分模型：业务管理员与专家能进，普通非专家用户与系统管理员回到工作台', () => {
    expect(resolveRoute('/rubrics', biz).id).toBe('rubrics');
    expect(resolveRoute('/rubrics', expert).id).toBe('rubrics');
    expect(resolveRoute('/rubrics', user).id).toBe('todos');
    expect(resolveRoute('/rubrics', sys).id).toBe('todos');
  });

  test('不限角色的页面：项目、项目材料、活动、评审执行、项目结果看板', () => {
    for (const path of [
      '/projects',
      '/projects/p1',
      '/projects/p1/materials',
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

  test('普通用户有工作台、项目、检查、交付与能力成果', () => {
    expect(paths(user)).toEqual([
      '/',
      '/projects',
      '/checks',
      '/delivery',
      '/capabilities',
      '/achievements',
    ]);
  });

  test('专家多一个评分模型', () => {
    expect(paths(expert)).toEqual([
      '/',
      '/projects',
      '/rubrics',
      '/checks',
      '/delivery',
      '/capabilities',
      '/achievements',
    ]);
  });

  test('业务管理员的完整菜单', () => {
    expect(paths(biz)).toEqual([
      '/',
      '/projects',
      '/rubrics',
      '/reviews',
      '/checks',
      '/delivery',
      '/capabilities',
      '/achievements',
      '/dashboard',
      '/task-templates',
      '/meta-task-templates',
      '/review-models',
      '/material-sets',
      '/material-kinds',
      '/people',
      '/experts',
      '/admin',
    ]);
  });

  test('领导：工作台、项目、检查、交付、能力成果与结果看板', () => {
    expect(paths(leader)).toEqual([
      '/',
      '/projects',
      '/checks',
      '/delivery',
      '/capabilities',
      '/achievements',
      '/dashboard',
    ]);
  });

  test('系统管理员：工作台、项目、检查、交付、能力成果、系统管理', () => {
    expect(navItemsFor(sys).map((i) => i.label)).toEqual([
      '工作台与待办',
      '项目与阶段治理',
      '检查',
      '交付',
      '能力',
      '成果',
      '系统管理与运维',
    ]);
  });

  test('侧栏给出的入口，路由都放行（入口与 allow 不会各说各话）', () => {
    for (const u of [user, expert, leader, biz, sys]) {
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
    expect(isNavActive(reviews, '/task-templates')).toBe(false);
  });
});

describe('permissions', () => {
  test('页面用到的能力：按角色给出', () => {
    expect(can(biz, 'PROJECT_MANAGE')).toBe(true);
    expect(can(sys, 'PROJECT_MANAGE')).toBe(false);
    expect(can(sys, 'ACCOUNT_MANAGE')).toBe(true);
    expect(can(biz, 'ACCOUNT_MANAGE')).toBe(false);
    expect(can(biz, 'PERSON_MANAGE')).toBe(true);
    expect(can(sys, 'PERSON_MANAGE')).toBe(false);
    expect(can(sys, 'EXPERT_POOL_MANAGE')).toBe(false);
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

describe('topSpacesFor / configMenuItemsFor / subNavItemsFor / spaceOfPath', () => {
  test('spaceOfPath 按路径归属五大空间', () => {
    expect(spaceOfPath('/')).toBe('home');
    expect(spaceOfPath('/projects')).toBe('rd');
    expect(spaceOfPath('/projects/p1')).toBe('rd');
    expect(spaceOfPath('/project-sets/s1/tasks')).toBe('rd');
    expect(spaceOfPath('/reviews')).toBe('rd');
    expect(spaceOfPath('/checks')).toBe('rd');
    expect(spaceOfPath('/delivery')).toBe('rd');
    expect(spaceOfPath('/dashboard')).toBe('decision');
    expect(spaceOfPath('/dashboard/projects/p1')).toBe('decision');
    expect(spaceOfPath('/capabilities')).toBe('assets');
    expect(spaceOfPath('/achievements')).toBe('assets');
    expect(spaceOfPath('/task-templates')).toBe('config');
    expect(spaceOfPath('/admin')).toBe('config');
  });

  test('topSpacesFor 按角色收敛顶栏空间', () => {
    expect(topSpacesFor(biz).map((s) => s.id)).toEqual(['home', 'rd', 'decision', 'assets']);
    expect(topSpacesFor(leader).map((s) => s.id)).toEqual(['decision', 'rd', 'assets']);
    expect(topSpacesFor(user).map((s) => s.id)).toEqual(['home', 'rd', 'assets']);
    expect(topSpacesFor(expert).map((s) => s.id)).toEqual(['home', 'rd', 'assets']);
    expect(topSpacesFor(sys).map((s) => s.id)).toEqual(['config']);
  });

  test('configMenuItemsFor 按能力收敛配置菜单', () => {
    expect(configMenuItemsFor(biz).map((i) => i.path)).toEqual([
      '/task-templates',
      '/meta-task-templates',
      '/review-models',
      '/rubrics',
      '/material-sets',
      '/material-kinds',
      '/people',
      '/experts',
      '/admin',
    ]);
    expect(configMenuItemsFor(expert).map((i) => i.path)).toEqual(['/rubrics']);
    expect(configMenuItemsFor(sys).map((i) => i.path)).toEqual(['/admin']);
    expect(configMenuItemsFor(user)).toEqual([]);
    expect(configMenuItemsFor(leader)).toEqual([]);
  });

  test('subNavItemsFor 仅在研发管理与能力库给出轻量切换条', () => {
    expect(subNavItemsFor('rd', biz).map((i) => i.path)).toEqual([
      '/projects',
      '/reviews',
      '/checks',
      '/delivery',
    ]);
    expect(subNavItemsFor('rd', user).map((i) => i.path)).toEqual([
      '/projects',
      '/checks',
      '/delivery',
    ]);
    expect(subNavItemsFor('rd', leader).map((i) => i.path)).toEqual([
      '/projects',
      '/checks',
      '/delivery',
    ]);
    expect(subNavItemsFor('rd', sys)).toEqual([]);
    expect(subNavItemsFor('assets', biz).map((i) => i.path)).toEqual([
      '/capabilities',
      '/achievements',
    ]);
    expect(subNavItemsFor('home', biz)).toEqual([]);
    expect(subNavItemsFor('decision', leader)).toEqual([]);
  });

  test('默认首页与角色辅助判断', () => {
    expect(homePathFor(biz)).toBe('/');
    expect(homePathFor(user)).toBe('/');
    expect(homePathFor(leader)).toBe('/dashboard');
    expect(homePathFor(sys)).toBe('/admin');
    expect(isReadOnlyViewer(leader)).toBe(true);
    expect(isReadOnlyViewer(biz)).toBe(false);
    expect(isSystemOpsAccount(sys)).toBe(true);
    expect(isSystemOpsAccount(biz)).toBe(false);
  });

  test('顶栏空间与配置入口均被路由放行', () => {
    for (const u of [user, expert, leader, biz, sys]) {
      for (const sp of topSpacesFor(u)) {
        expect(resolveRoute(sp.path, u).title).not.toBe(FALLBACK_TITLE);
      }
      for (const cfg of configMenuItemsFor(u)) {
        expect(resolveRoute(cfg.path, u).title).not.toBe(FALLBACK_TITLE);
      }
      for (const sub of [...subNavItemsFor('rd', u), ...subNavItemsFor('assets', u)]) {
        expect(resolveRoute(sub.path, u).title).not.toBe(FALLBACK_TITLE);
      }
    }
  });
});
