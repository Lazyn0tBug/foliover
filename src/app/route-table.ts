import type { GateCapability, RoleFacts } from '../../packages/domain/src/common/permissions.ts';
import {
  can,
  canOpenRubrics,
  isReadOnlyViewer,
  isSystemOpsAccount,
  type CurrentUser,
} from './permissions.ts';

/**
 * 路由表：网址、页面标题、谁能进、侧栏入口都在这一处定义。
 *
 * 原来这些散在 App.tsx 的三处（按网址渲染页面、面包屑标题、侧栏菜单），新增一页要改三个地方，
 * 角色判断也各写一份。这里只放纯数据与纯函数（不引用页面组件与图标），可以单独测试；
 * 路由对应的页面组件在 pages.tsx，侧栏图标在 AppShell.tsx。
 */

export type RouteId =
  | 'todos'
  | 'projects'
  | 'projectDetail'
  | 'projectMaterials'
  | 'projectSetTasks'
  | 'projectDashboard'
  | 'resultsDashboard'
  | 'reviews'
  | 'reviewDetail'
  | 'checks'
  | 'checkDetail'
  | 'delivery'
  | 'capabilities'
  | 'achievements'
  | 'activity'
  | 'executionScore'
  | 'executionManage'
  | 'executionResult'
  | 'rubrics'
  | 'taskTemplates'
  | 'metaTaskTemplates'
  | 'reviewModels'
  | 'materialKinds'
  | 'materialSets'
  | 'experts'
  | 'people'
  | 'admin';

type UserForRoute = RoleFacts & Partial<Pick<CurrentUser, 'id'>>;

export interface RouteDef {
  id: RouteId;
  /** 网址模式，`:name` 是一段参数，整段匹配（不匹配更深的路径） */
  pattern: string;
  title: string | ((user: UserForRoute) => string);
  /** 不填表示登录即可进；不满足时显示工作台 */
  allow?: (user: UserForRoute) => boolean;
}

/** 有这项能力才能进 */
const needs = (capability: GateCapability) => (user: UserForRoute) => can(user, capability);

/** 管理台：系统管理员看到账号、模型与运维；业务管理员只看到审计日志 */
const canManageSystem = (user: UserForRoute) => can(user, 'ACCOUNT_MANAGE');

export const ROUTES: readonly RouteDef[] = [
  { id: 'todos', pattern: '/', title: '工作台与待办' },
  { id: 'projects', pattern: '/projects', title: '项目与阶段活动治理' },
  { id: 'projectDetail', pattern: '/projects/:projectId', title: '项目阶段分组看板' },
  { id: 'projectMaterials', pattern: '/projects/:projectId/materials', title: '项目材料' },
  { id: 'projectSetTasks', pattern: '/project-sets/:projectSetId/tasks', title: '项目集任务树' },
  { id: 'reviews', pattern: '/reviews', title: '评审', allow: needs('REVIEW_MANAGE') },
  {
    id: 'reviewDetail',
    pattern: '/reviews/:reviewId',
    title: '评审详情',
    allow: needs('REVIEW_MANAGE'),
  },
  { id: 'checks', pattern: '/checks', title: '检查与稽核' },
  { id: 'checkDetail', pattern: '/checks/:taskId', title: '检查详情' },
  { id: 'delivery', pattern: '/delivery', title: '交付管理' },
  { id: 'capabilities', pattern: '/capabilities', title: '能力目录' },
  { id: 'achievements', pattern: '/achievements', title: '成果目录' },
  {
    id: 'resultsDashboard',
    pattern: '/dashboard',
    title: '结果看板',
    allow: needs('DASHBOARD_VIEW'),
  },
  { id: 'projectDashboard', pattern: '/dashboard/projects/:projectId', title: '项目结果看板' },
  { id: 'activity', pattern: '/activities/:activityId', title: '活动筹备与分支时间线' },
  { id: 'executionScore', pattern: '/executions/:execId/score', title: '专家独立打分台' },
  {
    id: 'executionManage',
    pattern: '/executions/:execId/manage',
    title: '评审进度监管与汇总出分',
  },
  { id: 'executionResult', pattern: '/executions/:execId/result', title: '评审结果明细与导出' },
  // 评分模型页仅业务管理员与专家可进（与侧栏入口和后端 assertCanView 一致）
  { id: 'rubrics', pattern: '/rubrics', title: '评分模型', allow: canOpenRubrics },
  {
    id: 'taskTemplates',
    pattern: '/task-templates',
    title: '任务模板',
    allow: needs('TEMPLATE_MANAGE'),
  },
  {
    id: 'metaTaskTemplates',
    pattern: '/meta-task-templates',
    title: '办理步骤模板',
    allow: needs('TEMPLATE_MANAGE'),
  },
  {
    id: 'reviewModels',
    pattern: '/review-models',
    title: '评审模型',
    allow: needs('TEMPLATE_MANAGE'),
  },
  {
    id: 'materialKinds',
    pattern: '/material-kinds',
    title: '材料名录',
    allow: needs('TEMPLATE_MANAGE'),
  },
  {
    id: 'materialSets',
    pattern: '/material-sets',
    title: '材料集',
    allow: needs('TEMPLATE_MANAGE'),
  },
  { id: 'experts', pattern: '/experts', title: '专家库维护', allow: needs('EXPERT_POOL_MANAGE') },
  { id: 'people', pattern: '/people', title: '人员与角色', allow: needs('PERSON_MANAGE') },
  {
    id: 'admin',
    pattern: '/admin',
    title: (user) => (canManageSystem(user) ? '系统管理与运维' : '全链路审计日志'),
    allow: needs('AUDIT_VIEW'),
  },
];

/** 没有匹配、或没有权限进的网址显示工作台，标题用这个 */
export const FALLBACK_TITLE = '工作台';

export interface RouteMatch {
  id: RouteId;
  params: Record<string, string>;
  title: string;
}

/** 按网址模式匹配一条路由；不匹配返回 null */
export function matchPattern(pattern: string, path: string): Record<string, string> | null {
  const want = pattern.split('/').filter(Boolean);
  const got = path.split('/').filter(Boolean);
  if (want.length !== got.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i++) {
    const w = want[i]!;
    const g = got[i]!;
    // 参数原样保留（不解码），与原来按正则取值一致；id 都是不含特殊字符的字符串
    if (w.startsWith(':')) params[w.slice(1)] = g;
    else if (w !== g) return null;
  }
  return params;
}

/** 网址对应的页面；没有匹配或没有权限时为工作台 */
export function resolveRoute(path: string, user: UserForRoute): RouteMatch {
  for (const def of ROUTES) {
    const params = matchPattern(def.pattern, path);
    if (!params) continue;
    if (def.allow && !def.allow(user)) break;
    return {
      id: def.id,
      params,
      title: typeof def.title === 'function' ? def.title(user) : def.title,
    };
  }
  return { id: 'todos', params: {}, title: FALLBACK_TITLE };
}

export type NavIconKey =
  | 'todos'
  | 'projects'
  | 'rubrics'
  | 'reviews'
  | 'checks'
  | 'delivery'
  | 'capabilities'
  | 'achievements'
  | 'dashboard'
  | 'taskTemplates'
  | 'metaTaskTemplates'
  | 'reviewModels'
  | 'materialKinds'
  | 'materialSets'
  | 'experts'
  | 'people'
  | 'admin';

export interface NavItem {
  path: string;
  label: string;
  icon: NavIconKey;
  /** 这些前缀下的页面也算在本入口下（高亮） */
  alsoActiveUnder?: readonly string[];
}

/** 侧栏入口，按能力给出（与上面路由的 allow 一致，进不去的页面不显示入口） */
export function navItemsFor(user: UserForRoute): NavItem[] {
  const items: NavItem[] = [
    { path: '/', label: '工作台与待办', icon: 'todos' },
    {
      path: '/projects',
      label: '项目与阶段治理',
      icon: 'projects',
      // 活动、评审执行与项目集的任务树从项目进入，算在项目入口下
      alsoActiveUnder: ['/activities/', '/executions/', '/project-sets/'],
    },
  ];
  if (canOpenRubrics(user)) {
    items.push({ path: '/rubrics', label: '评分模型', icon: 'rubrics' });
  }
  if (can(user, 'REVIEW_MANAGE')) {
    items.push({ path: '/reviews', label: '评审', icon: 'reviews' });
  }
  items.push({ path: '/checks', label: '检查', icon: 'checks' });
  items.push({ path: '/delivery', label: '交付', icon: 'delivery' });
  items.push({ path: '/capabilities', label: '能力', icon: 'capabilities' });
  items.push({ path: '/achievements', label: '成果', icon: 'achievements' });
  if (can(user, 'DASHBOARD_VIEW')) {
    items.push({ path: '/dashboard', label: '结果看板', icon: 'dashboard' });
  }
  if (can(user, 'TEMPLATE_MANAGE')) {
    items.push({ path: '/task-templates', label: '任务模板', icon: 'taskTemplates' });
    items.push({ path: '/meta-task-templates', label: '办理步骤模板', icon: 'metaTaskTemplates' });
    items.push({ path: '/review-models', label: '评审模型', icon: 'reviewModels' });
    items.push({ path: '/material-sets', label: '材料集', icon: 'materialSets' });
    items.push({ path: '/material-kinds', label: '材料名录', icon: 'materialKinds' });
  }
  if (can(user, 'PERSON_MANAGE')) {
    items.push({ path: '/people', label: '人员与角色', icon: 'people' });
  }
  if (can(user, 'EXPERT_POOL_MANAGE')) {
    items.push({ path: '/experts', label: '专家库维护', icon: 'experts' });
  }
  if (can(user, 'AUDIT_VIEW')) {
    items.push({
      path: '/admin',
      label: canManageSystem(user) ? '系统管理与运维' : '业务审计与权限',
      icon: 'admin',
    });
  }
  return items;
}

/** 当前网址是否落在这个侧栏入口下 */
export function isNavActive(item: NavItem, path: string): boolean {
  if (item.path === '/') return path === '/';
  if (path === item.path || path.startsWith(`${item.path}/`)) return true;
  return (item.alsoActiveUnder ?? []).some((prefix) => path.startsWith(prefix));
}

/** 统一网址写法：补上开头的斜杠 */
export function normalizePath(path: string): string {
  return path.startsWith('/') ? path : `/${path}`;
}

/** 顶栏五大业务空间（无侧栏沉浸式壳） */
export type TopSpaceId = 'home' | 'rd' | 'decision' | 'assets' | 'config';

export interface TopSpace {
  id: TopSpaceId;
  label: string;
  path: string;
  asset?: boolean;
}

export interface SubNavLink {
  path: string;
  label: string;
  group?: string;
}

/** 按路径归属顶栏空间 */
export function spaceOfPath(path: string): TopSpaceId {
  const p = normalizePath(path);
  if (p === '/') return 'home';
  if (p === '/dashboard' || p.startsWith('/dashboard/')) return 'decision';
  if (p === '/capabilities' || p === '/achievements') return 'assets';
  if (
    p === '/rubrics' ||
    p === '/task-templates' ||
    p === '/meta-task-templates' ||
    p === '/review-models' ||
    p === '/material-kinds' ||
    p === '/material-sets' ||
    p === '/experts' ||
    p === '/people' ||
    p === '/admin'
  ) {
    return 'config';
  }
  return 'rd';
}

/** 顶栏主空间胶囊（按角色收敛，系统管理员仅见系统运维） */
export function topSpacesFor(user: UserForRoute): TopSpace[] {
  if (isSystemOpsAccount(user)) {
    return [{ id: 'config', label: '系统运维', path: '/admin' }];
  }
  const readOnly = isReadOnlyViewer(user);
  const spaces: TopSpace[] = [];
  if (!readOnly) {
    spaces.push({ id: 'home', label: '主页', path: '/' });
  }
  if (readOnly) {
    spaces.push({ id: 'decision', label: '决策中心', path: '/dashboard' });
  }
  spaces.push({ id: 'rd', label: '研发管理', path: '/projects' });
  if (!readOnly && can(user, 'DASHBOARD_VIEW')) {
    spaces.push({ id: 'decision', label: '决策中心', path: '/dashboard' });
  }
  spaces.push({ id: 'assets', label: '能力库', path: '/capabilities', asset: true });
  return spaces;
}

/** 顶栏右上角「⚙ 配置」下拉菜单项（收纳低频模板、人员与系统管理） */
export function configMenuItemsFor(user: UserForRoute): SubNavLink[] {
  const items: SubNavLink[] = [];
  if (can(user, 'TEMPLATE_MANAGE')) {
    items.push(
      { path: '/task-templates', label: '任务模板', group: '模板与目录' },
      { path: '/meta-task-templates', label: '办理步骤模板', group: '模板与目录' },
      { path: '/review-models', label: '评审模型', group: '模板与目录' },
      { path: '/rubrics', label: '评分模型', group: '模板与目录' },
      { path: '/material-sets', label: '材料集', group: '模板与目录' },
      { path: '/material-kinds', label: '材料名录', group: '模板与目录' },
    );
  } else if (canOpenRubrics(user)) {
    items.push({ path: '/rubrics', label: '评分模型目录', group: '参考标准' });
  }
  if (can(user, 'PERSON_MANAGE')) {
    items.push({ path: '/people', label: '人员与角色', group: '人员' });
  }
  if (can(user, 'EXPERT_POOL_MANAGE')) {
    items.push({ path: '/experts', label: '专家组', group: '人员' });
  }
  if (can(user, 'AUDIT_VIEW')) {
    items.push({
      path: '/admin',
      label: canManageSystem(user) ? '系统管理与运维' : '全链路审计日志',
      group: '系统',
    });
  }
  return items;
}

/** 子空间顶部轻量切换条（研发管理 / 能力库） */
export function subNavItemsFor(space: TopSpaceId, user: UserForRoute): SubNavLink[] {
  if (isSystemOpsAccount(user)) return [];
  if (space === 'rd') {
    const items: SubNavLink[] = [{ path: '/projects', label: '项目集与项目' }];
    if (can(user, 'REVIEW_MANAGE')) items.push({ path: '/reviews', label: '评审' });
    items.push({ path: '/checks', label: '检查' });
    items.push({ path: '/delivery', label: '交付' });
    return items;
  }
  if (space === 'assets') {
    return [
      { path: '/capabilities', label: '能力目录' },
      { path: '/achievements', label: '成果目录' },
    ];
  }
  return [];
}
