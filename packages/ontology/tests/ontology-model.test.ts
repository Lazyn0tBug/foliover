import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'pathe';
import {
  checkAction,
  domains,
  listCodeRefs,
  ontology,
  startScoring,
  validateOntology,
  type Ontology,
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
        `^export\\s+(?:async\\s+)?(?:function\\*?|const|let|class|type|interface|enum)\\s+${ref.exportName}\\b|^export\\s*\\{[^}]*\\b${ref.exportName}\\b(?!\\s+as\\b)`,
        'm',
      );
      expect(exported.test(source), `${owner}：${ref.file} 没有导出 ${ref.exportName}`).toBe(true);
    }
  });

  test('对象、逻辑与动作引用的本体设计小节都存在', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs/02_ontology_design.md'), 'utf8');
    const refs = [
      ...ontology.objects.map((o) => o.docRef),
      ...ontology.logic.map((l) => l.docRef),
      ...ontology.actions.map((a) => a.docRef),
    ];
    for (const docRef of refs) {
      const section = /^DOC-02 §(\d+\.\d+)/.exec(docRef)?.[1];
      expect(section, `文档位置写法不对：${docRef}`).toBeDefined();
      expect(doc.includes(`\n### ${section} `), `DOC-02 没有第 ${section} 节`).toBe(true);
    }
  });

  test('每个对象恰好归入一个领域', () => {
    const listed = domains.flatMap((d) => d.objects);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual(ontology.objects.map((o) => o.name).sort());
  });

  test('细化的对象指向已有对象；任务项是具体对象（一般任务直接用它），没有抽象对象', () => {
    const abstract = ontology.objects.filter((o) => o.abstract).map((o) => o.name);
    expect(abstract).toEqual([]);
    const specialized = Object.fromEntries(
      ontology.objects.flatMap((o) => (o.specializes ? [[o.name, o.specializes]] : [])),
    );
    expect(specialized).toMatchObject({
      Review: 'Task',
      Check: 'Task',
      AffairTask: 'Task',
      ReviewItem: 'TaskItem',
      CheckItem: 'TaskItem',
      ReviewSession: 'Arrangement',
    });
  });

  test('发现模型自身的错误：引用不存在的对象、状态转换越界、状态属性与枚举不一致', () => {
    const broken: Ontology = {
      objects: [
        {
          name: 'A',
          label: '甲',
          description: '',
          docRef: 'DOC-02 §4.1',
          implStatus: 'PLANNED',
          specializes: 'Z',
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
              maintainedBy: ['BIZ_ADMIN', 'PROJECT_MEMBER'],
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
    expect(problems).toContain('细化的 Z 不是已定义的对象');
    expect(problems).toContain('落在状态之外的转换 X → Z');
    expect(problems).toContain('A.status 的取值与状态「状态」不一致');
    expect(problems).toContain('关系 r 的一端 C 不是已定义的对象');
  });
});

describe('开评的前提条件', () => {
  const ready: StartScoringContext = {
    round: { lifecycle: 'PREPARING', isRevoked: false },
    baseline: { confirmed: true, savedAfterConfirm: false, formulaErrorCount: 0 },
    reviewMode: 'EXPERT_GROUP',
    reviewModelReady: true,
    scheduled: true,
    experts: [
      {
        personId: 'e1',
        isExpert: true,
        avoidanceHit: false,
        isOrganizer: false,
        isProjectMember: false,
      },
      {
        personId: 'e2',
        isExpert: true,
        avoidanceHit: false,
        isOrganizer: false,
        isProjectMember: false,
      },
      {
        personId: 'e3',
        isExpert: true,
        avoidanceHit: false,
        isOrganizer: false,
        isProjectMember: false,
      },
    ],
    objectiveComplete: true,
    itemClosed: false,
    missingMaterials: [],
    noticeSent: true,
    pendingChecks: [],
  };

  test('条件都满足时可以开评，也没有提示', () => {
    expect(checkAction(startScoring, ready)).toEqual({ allowed: true, blocked: [], warnings: [] });
  });

  test('材料不齐、通知未发、测试未完成只提示，不拦截', () => {
    const result = checkAction(startScoring, {
      ...ready,
      missingMaterials: ['系统设计说明书'],
      noticeSent: false,
      pendingChecks: ['初验测试'],
    });
    expect(result.allowed).toBe(true);
    expect(result.warnings.map((w) => w.id)).toEqual([
      'materialsPresent',
      'noticeSent',
      'checksDone',
    ]);
  });

  test('没有选用评审模型、专家组评审命中回避、确认后又保存、次数用尽，都拦截', () => {
    const result = checkAction(startScoring, {
      ...ready,
      baseline: { confirmed: true, savedAfterConfirm: true, formulaErrorCount: 0 },
      reviewModelReady: false,
      experts: [
        {
          personId: 'e1',
          isExpert: true,
          avoidanceHit: false,
          isOrganizer: false,
          isProjectMember: false,
        },
        {
          personId: 'e2',
          isExpert: true,
          avoidanceHit: true,
          isOrganizer: false,
          isProjectMember: false,
        },
      ],
      itemClosed: true,
    });
    expect(result.allowed).toBe(false);
    expect(result.blocked.map((b) => b.id)).toEqual([
      'baselineConfirmed',
      'reviewModelReady',
      'avoidanceClear',
      'itemOpen',
    ]);
  });

  test('专家人数是日常安排：至少一位专家即可', () => {
    const one = checkAction(startScoring, { ...ready, experts: ready.experts.slice(0, 1) });
    expect(one.allowed).toBe(true);
    const none = checkAction(startScoring, { ...ready, experts: [] });
    expect(none.blocked.map((b) => b.id)).toContain('enoughExperts');
  });

  test('正式评审会不校验回避', () => {
    const result = checkAction(startScoring, {
      ...ready,
      reviewMode: 'FORMAL_MEETING',
      experts: ready.experts.map((e) => ({
        ...e,
        avoidanceHit: true,
        isOrganizer: false,
        isProjectMember: false,
      })),
    });
    expect(result.allowed).toBe(true);
  });

  test('组织评审的业务管理员或参评项目的项目人员担任专家时拦截，正式评审会也一样', () => {
    const result = checkAction(startScoring, {
      ...ready,
      reviewMode: 'FORMAL_MEETING',
      experts: ready.experts.map((e, i) => ({ ...e, isProjectMember: i === 0 })),
    });
    expect(result.blocked.map((b) => b.id)).toEqual(['noRoleConflict']);
  });

  test('没有评审基线时，确认与公式两条都拦截', () => {
    const result = checkAction(startScoring, { ...ready, baseline: null });
    expect(result.blocked.map((b) => b.id)).toEqual(['baselineConfirmed', 'formulasValid']);
  });
});

describe('可读页面', () => {
  test('按领域列出对象，列出动作的拦截与提示，并标实施状态', () => {
    const html = renderOntologyHtml(ontology, 'foliover 本体模型', domains);
    expect(html).toContain('<h2 id="g0">研发管理</h2>');
    expect(html).toContain('<code>ReviewRound</code>');
    expect(html).toContain('拦截（不满足不能执行）');
    expect(html).toContain('提示（不拦截，界面上标出）');
    expect(html).toContain('项目人员、业务管理员');
    expect(html).toContain('数值');
    expect(html).toContain('部分实施');
  });
});
