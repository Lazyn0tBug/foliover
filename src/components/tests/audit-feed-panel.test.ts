import { describe, expect, test } from 'bun:test';
import { AUDIT_TIER_META, mergeAuditEvents } from '../BusinessAuditFeedPanel.tsx';
import type { BusinessAuditEvent } from '../../api/views.ts';

function evt(id: number): BusinessAuditEvent {
  return {
    id,
    createdAt: '2026-12-30T10:00:00.000Z',
    action: 'PROJECT_UPDATED',
    ontologyAction: 'updateProject',
    objectType: 'Project',
    tier: 'OPERATION',
    category: 'PROJECT',
    headline: `事件 ${id}`,
    summary: null,
    actorLabel: '张敏',
    target: null,
    projectSetId: null,
    projectId: null,
    taskId: null,
  };
}

describe('BusinessAuditFeedPanel 辅助逻辑', () => {
  test('事件级别标签完整覆盖 MILESTONE / OPERATION / GOVERNANCE', () => {
    expect(AUDIT_TIER_META.MILESTONE.label).toBe('里程碑');
    expect(AUDIT_TIER_META.OPERATION.label).toBe('日常推进');
    expect(AUDIT_TIER_META.GOVERNANCE.label).toBe('治理变更');
  });

  test('mergeAuditEvents 按 id 去重并保持顺序', () => {
    const merged = mergeAuditEvents([evt(10), evt(9)], [evt(9), evt(8), evt(7)]);
    expect(merged.map((x) => x.id)).toEqual([10, 9, 8, 7]);
  });
});
