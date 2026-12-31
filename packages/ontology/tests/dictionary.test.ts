import { describe, expect, test } from 'bun:test';
import { allStateLabels, ontology, propertyLabelsOf, stateLabelsOf } from '../src/index.ts';

describe('ontology dictionary single-source helpers', () => {
  test('stateLabelsOf extracts state code->label map from ontology objects', () => {
    const itemStates = stateLabelsOf(ontology, 'ReviewItem');
    expect(Object.keys(itemStates).length).toBeGreaterThan(0);
    expect(itemStates.PENDING).toBeDefined();
    expect(itemStates.PASSED).toBeDefined();
    expect(itemStates.CLOSED).toBeDefined();

    expect(stateLabelsOf(ontology, 'NonExistentObject')).toEqual({});
  });

  test('propertyLabelsOf extracts property labels for an ontology object', () => {
    const projectProps = propertyLabelsOf(ontology, 'Project');
    expect(Object.keys(projectProps).length).toBeGreaterThan(0);
    expect(propertyLabelsOf(ontology, 'NonExistentObject')).toEqual({});
  });

  test('allStateLabels covers all objects with state machines', () => {
    const all = allStateLabels(ontology);
    expect(Object.keys(all).length).toBeGreaterThan(3);
    expect(all.ReviewItem).toEqual(stateLabelsOf(ontology, 'ReviewItem'));
  });
});
