import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'pathe';
import {
  checkAction,
  checkReviewSliceInvariants,
  isReviewItemEnded,
  listCodeRefs,
  ontology,
  startScoring,
  validateOntology,
  type Ontology,
  type ReviewSliceSnapshot,
  type StartScoringContext,
} from '../src/index.ts';
import { renderOntologyHtml } from '../src/render.ts';

const ROOT = path.resolve(import.meta.dir, '../../..');

describe('本体模型的完整性', () => {
  test('名称唯一，关系、引用、状态与动作都落在已定义的对象上', () => {
    expect(validateOntology(ontology)).toEqual([]);
  });

  test('模型写明的实现位置都存在，且导出了对应的名字', () => {
    for (const { owner, ref } of listCodeRefs(ontology)) {
      const file = path.join(ROOT, ref.file);
      expect(fs.existsSync(file), `${owner}：找不到 ${ref.file}`).toBe(true);
      const source = fs.readFileSync(file, 'utf8');
      const exported = new RegExp(
        `export\\s+(?:async\\s+)?(?:function|const)\\s+${ref.exportName}\\b`,
      );
      expect(exported.test(source), `${owner}：${ref.file} 没有导出 ${ref.exportName}`).toBe(true);
    }
  });

  test('对象、逻辑与动作引用的本体文档小节都存在', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs/00_ontology.md'), 'utf8');
    const refs = [
      ...ontology.objects.map((o) => o.docRef),
      ...ontology.logic.map((l) => l.docRef),
      ...ontology.actions.map((a) => a.docRef),
    ];
    for (const docRef of refs) {
      const section = /§(\d+\.\d+)/.exec(docRef)?.[1];
      expect(section, `文档位置写法不对：${docRef}`).toBeDefined();
      expect(doc.includes(`\n### ${section} `), `DOC-00 没有第 ${section} 节`).toBe(true);
    }
  });

  test('发现模型自身的错误：引用不存在的对象、状态转换越界、状态属性与枚举不一致', () => {
    const broken: Ontology = {
      objects: [
        {
          name: 'A',
          label: '甲',
          description: '',
          docRef: 'DOC-00 §3.6',
          implStatus: 'PLANNED',
          properties: {
            b: {
              label: '乙',
              type: { kind: 'ref', object: 'B' },
              required: true,
              maintainedBy: 'SYSTEM',
            },
            status: {
              label: '状态',
              type: { kind: 'enum', values: ['X', 'Y'] },
              required: true,
              maintainedBy: 'SYSTEM',
            },
          },
          states: [
            {
              name: 's',
              label: '状态',
              property: 'status',
              states: [{ code: 'X', label: 'x' }],
              initial: 'X',
              transitions: [{ from: 'X', to: 'Z', by: '越界' }],
            },
          ],
        },
      ],
      relations: [
        {
          name: 'r',
          label: '关系',
          from: 'A',
          to: 'C',
          cardinality: 'MANY_TO_ONE',
          required: true,
        },
      ],
      logic: [],
      actions: [],
    };
    const problems = validateOntology(broken).join('\n');
    expect(problems).toContain('A.b 引用了不存在的对象 B');
    expect(problems).toContain('落在状态之外的转换 X → Z');
    expect(problems).toContain('A.status 的取值与状态「状态」不一致');
    expect(problems).toContain('关系 r 的一端 C 不是已定义的对象');
  });
});

describe('开评动作的前置条件', () => {
  const ready: StartScoringContext = {
    execution: { lifecycleStatus: 'PREPARING', isRevoked: false, objectiveComplete: true },
    baseline: { confirmed: true, savedAfterConfirm: false, formulaErrorCount: 0 },
    session: { expertsPerProject: 3, noticeSent: true },
    experts: [
      { personId: 'e1', isExpert: true, avoidanceHit: false },
      { personId: 'e2', isExpert: true, avoidanceHit: false },
      { personId: 'e3', isExpert: true, avoidanceHit: false },
    ],
    missingDueDocuments: [],
    earlierActivitiesNotDone: [],
  };

  test('条件都满足时可以开评，也没有提示', () => {
    expect(checkAction(startScoring, ready)).toEqual({ allowed: true, blocked: [], warnings: [] });
  });

  test('文档未齐、通知未发、前序评审未结束只提示，不拦截', () => {
    const result = checkAction(startScoring, {
      ...ready,
      session: { expertsPerProject: 3, noticeSent: false },
      missingDueDocuments: ['系统设计说明书'],
      earlierActivitiesNotDone: ['立项业务评审'],
    });
    expect(result.allowed).toBe(true);
    expect(result.warnings.map((w) => w.id)).toEqual([
      'dueDocumentsPresent',
      'noticeSent',
      'earlierReviewsDone',
    ]);
  });

  test('专家人数不到本场要求、命中回避、确认后又保存，都拦截', () => {
    const result = checkAction(startScoring, {
      ...ready,
      baseline: { confirmed: true, savedAfterConfirm: true, formulaErrorCount: 0 },
      experts: [
        { personId: 'e1', isExpert: true, avoidanceHit: false },
        { personId: 'e2', isExpert: true, avoidanceHit: true },
      ],
    });
    expect(result.allowed).toBe(false);
    expect(result.blocked.map((b) => b.id)).toEqual([
      'baselineConfirmed',
      'enoughExperts',
      'avoidanceClear',
    ]);
  });

  test('没有评审基线时，确认与公式两条都拦截', () => {
    const result = checkAction(startScoring, { ...ready, baseline: null });
    expect(result.blocked.map((b) => b.id)).toEqual(['baselineConfirmed', 'formulasValid']);
  });
});

describe('评审项是否结束', () => {
  const base = {
    lastCompletedAt: '2026-12-20T10:00:00.000Z',
    requiredMaterialKinds: ['意见汇总', '签字件'],
    materials: [
      { kindCode: '意见汇总', uploadedAt: '2026-12-21T09:00:00.000Z' },
      { kindCode: '签字件', uploadedAt: '2026-12-21T10:00:00.000Z' },
    ],
  };

  test('通过或未通过不可再评，且所需材料都在最后一轮出分后上传，才算结束', () => {
    expect(isReviewItemEnded({ ...base, result: 'PASSED' })).toBe(true);
    expect(isReviewItemEnded({ ...base, result: 'FAILED_FINAL' })).toBe(true);
  });

  test('未通过可再评、进行中都不算结束', () => {
    expect(isReviewItemEnded({ ...base, result: 'FAILED_RETRYABLE' })).toBe(false);
    expect(isReviewItemEnded({ ...base, result: 'IN_PROGRESS' })).toBe(false);
  });

  test('签字件是上一轮的版本，或缺一类材料，都不算结束', () => {
    expect(
      isReviewItemEnded({
        ...base,
        result: 'PASSED',
        materials: [
          { kindCode: '意见汇总', uploadedAt: '2026-12-21T09:00:00.000Z' },
          { kindCode: '签字件', uploadedAt: '2026-12-19T10:00:00.000Z' },
        ],
      }),
    ).toBe(false);
    expect(
      isReviewItemEnded({ ...base, result: 'PASSED', materials: base.materials.slice(0, 1) }),
    ).toBe(false);
  });
});

describe('评审三层的不变量', () => {
  const valid: ReviewSliceSnapshot = {
    projects: [
      { id: 'p1', projectSetId: 'set25a' },
      { id: 'p2', projectSetId: 'set25a' },
      { id: 'p9', projectSetId: 'set25b' },
    ],
    activities: [
      {
        id: 'act-init',
        projectSetId: 'set25a',
        kindCode: 'INITIAL_ACCEPTANCE',
        allowRevoke: false,
      },
      { id: 'act-setup', projectSetId: 'set25a', kindCode: 'SETUP_TECH', allowRevoke: true },
    ],
    sessions: [
      { id: 's1', reviewActivityId: 'act-init' },
      { id: 's2', reviewActivityId: 'act-init' },
      { id: 's3', reviewActivityId: 'act-setup' },
    ],
    items: [
      { id: 'i1', reviewActivityId: 'act-init', projectId: 'p1' },
      { id: 'i2', reviewActivityId: 'act-init', projectId: 'p2' },
      { id: 'i3', reviewActivityId: 'act-setup', projectId: 'p1' },
    ],
    executions: [
      { id: 'e1', reviewItemId: 'i1', sessionId: 's1', parentExecutionId: null, isRevoked: false },
      { id: 'e2', reviewItemId: 'i1', sessionId: 's2', parentExecutionId: 'e1', isRevoked: false },
      { id: 'e3a', reviewItemId: 'i3', sessionId: 's3', parentExecutionId: null, isRevoked: true },
      { id: 'e3b', reviewItemId: 'i3', sessionId: 's3', parentExecutionId: null, isRevoked: false },
    ],
  };

  test('一个评审活动分两场评审会、立项评审撤回后再评，都成立', () => {
    expect(checkReviewSliceInvariants(valid)).toEqual([]);
  });

  test('逐条发现违反之处', () => {
    const broken: ReviewSliceSnapshot = {
      ...valid,
      activities: [
        ...valid.activities,
        {
          id: 'act-dup',
          projectSetId: 'set25a',
          kindCode: 'INITIAL_ACCEPTANCE',
          allowRevoke: false,
        },
      ],
      items: [
        ...valid.items,
        { id: 'i-cross', reviewActivityId: 'act-init', projectId: 'p9' },
        { id: 'i-dup', reviewActivityId: 'act-init', projectId: 'p2' },
      ],
      executions: [
        ...valid.executions,
        {
          id: 'e-revoked',
          reviewItemId: 'i2',
          sessionId: 's1',
          parentExecutionId: null,
          isRevoked: true,
        },
        {
          id: 'e-wrong-session',
          reviewItemId: 'i2',
          sessionId: 's3',
          parentExecutionId: null,
          isRevoked: false,
        },
        {
          id: 'e-twin',
          reviewItemId: 'i2',
          sessionId: 's2',
          parentExecutionId: null,
          isRevoked: false,
        },
      ],
    };
    const found = new Set(checkReviewSliceInvariants(broken).map((x) => x.invariant));
    expect([...found].sort()).toEqual([
      'activityUniquePerSetAndKind',
      'executionSessionInSameActivity',
      'itemProjectInActivitySet',
      'itemUniquePerActivityAndProject',
      'oneActiveChildPerParent',
      'revokeOnlyWhenAllowed',
    ]);
  });
});

describe('可读页面', () => {
  test('列出切片对象、开评的拦截与提示，并标实施状态', () => {
    const html = renderOntologyHtml(ontology);
    for (const text of [
      '评审活动',
      '评审会',
      '评审项',
      '执行节点',
      '开评（发起专家评审）',
      '拦截（不满足不能执行）',
      '提示（不拦截，界面上标出）',
      '待实施',
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('<script');
  });
});
