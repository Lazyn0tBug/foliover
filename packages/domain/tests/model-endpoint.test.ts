import { describe, expect, test } from 'bun:test';
import {
  isMockModelUrl,
  modelKeyMustBeReentered,
  normalizeModelBaseUrl,
} from '../src/common/model-endpoint.ts';

describe('model endpoint key binding', () => {
  test('normalizes surrounding whitespace and trailing slashes only', () => {
    expect(normalizeModelBaseUrl('  https://llm.local/v1//  ')).toBe('https://llm.local/v1');
    expect(normalizeModelBaseUrl('https://llm.local/V1')).toBe('https://llm.local/V1');
  });

  test.each<[string, string, boolean]>([
    ['https://llm.local/v1', 'https://llm.local/v1', false],
    ['https://llm.local/v1', 'https://llm.local/v1/', false],
    ['https://llm.local/v1', ' https://llm.local/v1 ', false],
    ['https://llm.local/v1', 'https://evil.example/v1', true],
    ['https://llm.local/v1', 'https://llm.local/v2', true],
    ['https://llm.local/v1', 'https://LLM.local/v1', true],
    ['mock://offline', 'https://llm.local/v1', true],
    ['https://llm.local/v1', 'mock://offline', false],
    ['mock://a', 'mock://b', false],
  ])('saved %s -> next %s: key must be re-entered = %p', (saved, next, expected) => {
    expect(modelKeyMustBeReentered(saved, next)).toBe(expected);
  });

  test('recognizes the built-in offline model', () => {
    expect(isMockModelUrl(' mock://offline')).toBe(true);
    expect(isMockModelUrl('http://mock.local')).toBe(false);
  });
});
