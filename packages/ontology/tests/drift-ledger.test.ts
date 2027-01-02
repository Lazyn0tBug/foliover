import { describe, expect, test } from 'bun:test';
import {
  ONTOLOGY_DRIFT_LEDGER,
  ontology,
  validateDriftLedger,
  type Ontology,
  type OntologyDriftEntry,
} from '../src/index.ts';

describe('本体受控差异清单（ONTOLOGY_DRIFT_LEDGER）', () => {
  test('现行本体模型与受控差异清单完全一致', () => {
    expect(validateDriftLedger(ontology, ONTOLOGY_DRIFT_LEDGER)).toEqual([]);
  });

  test('所有已实施的逻辑与动作都声明了 implementedBy', () => {
    const missingLogic = ontology.logic
      .filter((l) => l.implStatus === 'IMPLEMENTED' && !l.implementedBy)
      .map((l) => l.name);
    const missingActions = ontology.actions
      .filter(
        (a) => a.implStatus === 'IMPLEMENTED' && (!a.implementedBy || !a.implementedBy.length),
      )
      .map((a) => a.name);
    expect(missingLogic).toEqual([]);
    expect(missingActions).toEqual([]);
  });

  test('能检测遗漏登记、已收口未移除、状态不一致与重复登记', () => {
    const mini: Ontology = {
      objects: [
        {
          name: 'DoneObj',
          label: '已收口',
          description: '',
          docRef: 'DOC-02 §4.1',
          implStatus: 'IMPLEMENTED',
          properties: {},
        },
        {
          name: 'PartialObj',
          label: '演进中',
          description: '',
          docRef: 'DOC-02 §4.1',
          implStatus: 'PARTIAL',
          properties: {},
        },
        {
          name: 'PlannedObj',
          label: '规划中',
          description: '',
          docRef: 'DOC-02 §4.1',
          implStatus: 'PLANNED',
          properties: {},
        },
      ],
      relations: [],
      logic: [],
      actions: [],
    };

    const badLedger: OntologyDriftEntry[] = [
      { kind: 'OBJECT', name: 'DoneObj', expectedStatus: 'PARTIAL', reason: 'stale' },
      { kind: 'OBJECT', name: 'PartialObj', expectedStatus: 'PLANNED', reason: '   ' },
      { kind: 'OBJECT', name: 'PartialObj', expectedStatus: 'PARTIAL', reason: 'duplicate' },
      { kind: 'OBJECT', name: 'GhostObj', expectedStatus: 'PLANNED', reason: 'unknown' },
    ];

    const issues = validateDriftLedger(mini, badLedger).join('\n');
    expect(issues).toContain('OBJECT:DoneObj is already IMPLEMENTED');
    expect(issues).toContain('OBJECT:PartialObj must provide a non-empty reason');
    expect(issues).toContain('OBJECT:PartialObj expects PLANNED, but ontology has PARTIAL');
    expect(issues).toContain('duplicate entry for OBJECT:PartialObj');
    expect(issues).toContain('unknown ontology item OBJECT:GhostObj');
    expect(issues).toContain('OBJECT:PlannedObj is PLANNED but not registered');
  });
});
