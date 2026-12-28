/**
 * 结果看板的 AI 增强分析（DASHBOARD_ANALYSIS）。
 * 分析只读底层数据、不改变任何业务状态；结果作为附加内容保存与展示，规则统计不受影响。
 * 本模块只放类型与纯函数：分析范围的规范键、结论出处的核对。
 */

/** 分析范围：整体视图按当前筛选，或单个项目。 */
export type DashboardAnalysisScope =
  | {
      type: 'OVERVIEW';
      projectSetId?: string | null;
      stageCode?: string | null;
      reviewId?: string | null;
    }
  | { type: 'PROJECT'; projectId: string };

export type DashboardAnalysisScopeType = DashboardAnalysisScope['type'];

/** 一条结论：必须写明出自哪些项目或评审（项目编号、评审编号）。 */
export interface DashboardAnalysisPoint {
  title: string;
  detail: string;
  refs: string[];
}

/** 分析结果的固定结构：总体摘要、发现的问题或风险、建议关注的项目。 */
export interface DashboardAnalysisOutput {
  summary: string;
  findings: DashboardAnalysisPoint[];
  watchItems: DashboardAnalysisPoint[];
}

export interface DashboardAnalysisRecord {
  id: string;
  scopeType: DashboardAnalysisScopeType;
  scopeKey: string;
  scope: DashboardAnalysisScope;
  /** 生成时底层数据的指纹；与当前指纹不同即表示数据已有变动。 */
  dataFingerprint: string;
  inputSnapshot: Record<string, unknown>;
  output: DashboardAnalysisOutput;
  modelName: string;
  traceRecordId: string | null;
  createdBy: string;
  createdAt: string;
}

/** 分析历史的条目：只有编号、模型与生成时间，不含输入快照与输出全文。 */
export type DashboardAnalysisHead = Pick<DashboardAnalysisRecord, 'id' | 'modelName' | 'createdAt'>;

/**
 * 分析智能体可调用的只读数据源（由用例层按范围与权限装配）。
 * 只含已出分轮次的明细；打分中的轮次只给人数；不含专家姓名、id 与部门。
 */
export interface DashboardAnalysisDataSource {
  getOverview(): Promise<unknown>;
  listProjects(): Promise<unknown>;
  getProjectDetail(projectCode: string): Promise<unknown>;
  getRoundSubmissions(roundId: string): Promise<unknown>;
}

/** 同一范围（同一组筛选或同一项目）的分析归在同一个键下。 */
export function dashboardAnalysisScopeKey(scope: DashboardAnalysisScope): string {
  if (scope.type === 'PROJECT') return `PROJECT:${scope.projectId}`;
  return [
    'OVERVIEW',
    scope.projectSetId || '-',
    scope.stageCode ? scope.stageCode.toUpperCase() : '-',
    scope.reviewId || '-',
  ].join(':');
}

/** 找出结论里引用了范围之外（或不存在）的项目/评审编号，以及没写出处的结论。 */
export function checkDashboardAnalysisRefs(
  output: DashboardAnalysisOutput,
  allowedRefs: Iterable<string>,
): string[] {
  const allowed = new Set(allowedRefs);
  const errors: string[] = [];
  const check = (label: string, points: DashboardAnalysisPoint[]) => {
    points.forEach((p, i) => {
      if (p.refs.length === 0) {
        errors.push(`${label}第 ${i + 1} 条没有写明出处（项目编号或评审编号）`);
        return;
      }
      const unknown = p.refs.filter((r) => !allowed.has(r));
      if (unknown.length > 0) {
        errors.push(`${label}第 ${i + 1} 条引用了不在本次分析范围内的编号：${unknown.join('、')}`);
      }
    });
  };
  check('问题或风险', output.findings);
  check('建议关注', output.watchItems);
  return errors;
}
