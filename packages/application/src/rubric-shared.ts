import { type HybridRubricSchemaDTO, upsertSopAnchor } from '../../rubric-core/src/index.ts';

export function defaultHybridDraftSchema(): HybridRubricSchemaDTO {
  return {
    schemaVersion: '2.0',
    scoreStep: 0.5,
    requireOverallComment: true,
    verdictRule: {
      evaluationMode: 'HYBRID',
      requireAllGateItemsPass: true,
      totalTargetScore: 100,
      passScore: 80,
      normalizeToTarget: false,
      customSummaryNote: '安全合规一票否决项须全票通过，且总分不低于 80 分。',
    },
    defaultRetryPolicy: {
      allowRetry: true,
      maxAttempts: 2,
      attemptScoreCaps: [100, 90],
    },
    dimensions: [
      {
        dimensionId: 'dim_tech',
        title: '一、技术方案与架构质量',
        maxScore: 60,
        items: [
          {
            itemId: 'item_arch',
            title: '系统架构合理性与扩展性',
            itemType: 'SCORE',
            categoryTag: 'ARCHITECTURE',
            sopAnchor: 'item_arch',
            aggregationRule: 'MEAN',
            maxScore: 60,
            requireCommentBelowRatio: 0.8,
          },
        ],
      },
      {
        dimensionId: 'dim_gate',
        title: '二、交付计划与安全红线',
        maxScore: 40,
        items: [
          {
            itemId: 'item_delivery',
            title: '里程碑计划与风险应对预案',
            itemType: 'SCORE',
            categoryTag: 'DELIVERY',
            sopAnchor: 'item_delivery',
            aggregationRule: 'MEAN',
            maxScore: 40,
            requireCommentBelowRatio: 0.8,
          },
          {
            itemId: 'item_sec_veto',
            title: '安全合规与敏感数据隔离红线检查',
            itemType: 'PASS_FAIL',
            categoryTag: 'SECURITY',
            sopAnchor: 'item_sec_veto',
            isGate: true,
            isVeto: true,
            requireCommentWhenFailed: true,
            aggregationRule: 'UNANIMOUS_PASS',
          },
        ],
      },
    ],
  };
}

export function defaultHybridSopMarkdown(): string {
  let sop = '';
  sop = upsertSopAnchor(
    sop,
    'item_arch',
    '### 系统架构合理性与扩展性（60分）\n- 评估核心链路设计、模块解耦及单点冗余能力。',
  );
  sop = upsertSopAnchor(
    sop,
    'item_delivery',
    '### 里程碑计划与风险应对预案（40分）\n- 评估排期合理性、验收标准及回滚预案。',
  );
  sop = upsertSopAnchor(
    sop,
    'item_sec_veto',
    '### 安全合规红线（一票否决）\n- 严禁硬编码密钥或越权接口；任意专家判不通过即本轮失败。',
  );
  return sop;
}
