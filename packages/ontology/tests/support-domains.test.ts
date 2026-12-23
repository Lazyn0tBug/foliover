import { describe, expect, test } from 'bun:test';
import {
  addPerson,
  checkAction,
  checkPeopleInvariants,
  checkVersionsAppendOnly,
  confirmDispatch,
  documentBaselineAt,
  domains,
  findDerivationCycle,
  grantPermission,
  missingDueDocuments,
  ontology,
  saveBaseline,
} from '../src/index.ts';

describe('文档基线与齐缺', () => {
  const versions = [
    { kindCode: 'DESIGN', versionNo: 1, uploadedAt: '2026-10-01T00:00:00.000Z' },
    { kindCode: 'DESIGN', versionNo: 2, uploadedAt: '2026-11-15T00:00:00.000Z' },
    { kindCode: 'PROPOSAL', versionNo: 1, uploadedAt: '2026-09-01T00:00:00.000Z' },
  ];

  test('任意时刻的基线：每类取当时最新的版本', () => {
    const before = documentBaselineAt(versions, '2026-11-01T00:00:00.000Z');
    expect(before.get('DESIGN')?.versionNo).toBe(1);
    expect(documentBaselineAt(versions, '2026-12-01T00:00:00.000Z').get('DESIGN')?.versionNo).toBe(
      2,
    );
    expect(documentBaselineAt(versions, '2026-08-01T00:00:00.000Z').size).toBe(0);
  });

  test('只提示该环节应交而未交的文档', () => {
    const kinds = [
      { kindCode: 'PROPOSAL', dueStageCodes: ['INITIATION'] },
      { kindCode: 'DESIGN', dueStageCodes: ['INITIAL_ACCEPTANCE'] },
      { kindCode: 'TEST_REPORT', dueStageCodes: ['INITIAL_ACCEPTANCE', 'FINAL_ACCEPTANCE'] },
    ];
    const baseline = documentBaselineAt(versions, '2026-12-01T00:00:00.000Z');
    expect(missingDueDocuments(kinds, 'INITIAL_ACCEPTANCE', baseline)).toEqual(['TEST_REPORT']);
    expect(missingDueDocuments(kinds, 'INITIATION', baseline)).toEqual([]);
  });

  test('版本只增：版本号没有随上传递增即报出', () => {
    const ok = versions.map((v) => ({ ...v, ownerId: 'p1' }));
    expect(checkVersionsAppendOnly(ok)).toEqual([]);
    const bad = [
      ...ok,
      { kindCode: 'DESIGN', versionNo: 2, uploadedAt: '2026-12-10T00:00:00.000Z', ownerId: 'p1' },
    ];
    expect(checkVersionsAppendOnly(bad).map((x) => x.invariant)).toEqual(['versionsAppendOnly']);
  });
});

describe('人员与账号', () => {
  test('每个人员恰有一个账号，系统管理员不能有专家标记', () => {
    expect(
      checkPeopleInvariants({
        persons: [
          { id: 'u1', businessTags: ['EXPERT'] },
          { id: 'u2', businessTags: [] },
        ],
        accounts: [
          { personId: 'u1', permissions: ['BIZ_ADMIN'] },
          { personId: 'u2', permissions: ['SYS_ADMIN'] },
        ],
      }),
    ).toEqual([]);
    const found = checkPeopleInvariants({
      persons: [
        { id: 'u1', businessTags: ['EXPERT'] },
        { id: 'u3', businessTags: [] },
      ],
      accounts: [{ personId: 'u1', permissions: ['SYS_ADMIN'] }],
    }).map((x) => x.invariant);
    expect(found.sort()).toEqual(['personHasOneAccount', 'sysAdminNotExpert']);
  });

  test('新增人员要求登录名不重复；不把系统管理员权限授给专家', () => {
    expect(checkAction(addPerson, { loginNameTaken: true }).allowed).toBe(false);
    expect(
      checkAction(grantPermission, {
        actorIsSysAdmin: true,
        grantsSysAdminToExpert: true,
      }).blocked.map((b) => b.id),
    ).toEqual(['notExpert']);
  });
});

describe('评分模型基线、分派与能力', () => {
  test('冻结的基线或修订号不一致都不能保存', () => {
    const r = checkAction(saveBaseline, {
      frozen: true,
      revisionMatches: false,
      boundToActivityElsewhere: false,
    });
    expect(r.blocked.map((b) => b.id)).toEqual(['notFrozen', 'revisionMatches']);
  });

  test('分派：有项目没分到所需人数只提示，命中回避拦截', () => {
    const warn = checkAction(confirmDispatch, {
      everyProjectCovered: false,
      avoidanceClear: true,
      withinPerExpertLimit: true,
    });
    expect(warn.allowed).toBe(true);
    expect(warn.warnings.map((w) => w.id)).toEqual(['allCovered']);
    expect(
      checkAction(confirmDispatch, {
        everyProjectCovered: true,
        avoidanceClear: false,
        withinPerExpertLimit: true,
      }).allowed,
    ).toBe(false);
  });

  test('能力的派生关系成环时找出环', () => {
    const rel = (a: string, b: string) => ({
      fromCapabilityId: a,
      toCapabilityId: b,
      relationType: 'DERIVED_FROM',
    });
    expect(findDerivationCycle([rel('B', 'A'), rel('C', 'B')])).toBeNull();
    expect(findDerivationCycle([rel('B', 'A'), rel('A', 'C'), rel('C', 'B')])).toEqual([
      'B',
      'A',
      'C',
      'B',
    ]);
    expect(
      findDerivationCycle([
        { fromCapabilityId: 'A', toCapabilityId: 'B', relationType: 'REUSES' },
        rel('B', 'A'),
      ]),
    ).toBeNull();
  });
});

describe('领域划分', () => {
  test('每个对象恰好归入一个领域，没有待补齐的对象', () => {
    const listed = domains.flatMap((d) => d.objects);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual(ontology.objects.map((o) => o.name).sort());
    expect(ontology.objects.filter((o) => o.outsideSlice)).toEqual([]);
  });
});
