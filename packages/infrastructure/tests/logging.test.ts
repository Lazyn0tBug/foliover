import { describe, expect, spyOn, test } from 'bun:test';
import { Writable } from 'node:stream';
import pino from 'pino';
import { DomainError } from '../../domain/src/common/errors.ts';
import {
  createEventLogger,
  createLogThrottle,
  LOG_EVENT_NAME,
  loggerOptions,
  onLogEvent,
  type LogRecord,
} from '../src/logger.ts';
import { parseJsonColumn, readJsonbColumn } from '../src/repositories/json-column.ts';

/** 用与正式日志相同的配置写到内存，取回每一行 JSON。 */
function memoryLogger() {
  const lines: Record<string, any>[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      for (const line of String(chunk).split('\n')) if (line.trim()) lines.push(JSON.parse(line));
      cb();
    },
  });
  const base = pino({ ...loggerOptions, level: 'debug' }, stream);
  return { log: createEventLogger(base), lines };
}

describe('结构化日志', () => {
  test('每条都有 event、ISO 时间与公共字段；child 绑定的字段会带上', () => {
    const { log, lines } = memoryLogger();
    log.child({ traceId: 'trace-1234' }).info('http.request', { status: 200, durationMs: 3 });
    expect(lines).toHaveLength(1);
    const [line] = lines;
    expect(line.event).toBe('http.request');
    expect(line.msg).toBe('http.request');
    expect(line.service).toBe('foliover');
    expect(line.traceId).toBe('trace-1234');
    expect(line.status).toBe(200);
    expect(line.level).toBe(30);
    expect(typeof line.time).toBe('string');
    expect(Number.isNaN(Date.parse(line.time))).toBe(false);
  });

  test('顶层与下一层的敏感字段都被遮蔽', () => {
    const { log, lines } = memoryLogger();
    log.warn('auth.login_failed', {
      password: 'p1',
      body: { password: 'p2', newPassword: 'p3', name: 'ok' },
      headers: { authorization: 'Bearer x', cookie: 'foliover_session=y' },
      model: { apiKey: 'sk-1' },
    });
    const [line] = lines;
    expect(line.password).toBe('[REDACTED]');
    expect(line.body.password).toBe('[REDACTED]');
    expect(line.body.newPassword).toBe('[REDACTED]');
    expect(line.body.name).toBe('ok');
    expect(line.headers.authorization).toBe('[REDACTED]');
    expect(line.headers.cookie).toBe('[REDACTED]');
    expect(line.model.apiKey).toBe('[REDACTED]');
  });

  test('异常带类型、消息、堆栈；业务错误带错误码', () => {
    const { log, lines } = memoryLogger();
    log.error('http.unhandled_error', { err: new TypeError('boom') });
    log.warn('http.stream_failed', { err: new DomainError('NOT_FOUND', '评审不存在') });
    expect(lines[0].level).toBe(50);
    expect(lines[0].err.type).toBe('TypeError');
    expect(lines[0].err.message).toBe('boom');
    expect(lines[0].err.stack).toContain('boom');
    expect(lines[1].err.code).toBe('NOT_FOUND');
    expect(lines[1].err.httpStatus).toBe(404);
  });

  test('事件名规则：小写、以点分层、至少两段', () => {
    for (const ok of ['http.request', 'auth.login_failed', 'process.uncaught_exception', 'a.b.c']) {
      expect(LOG_EVENT_NAME.test(ok)).toBe(true);
    }
    for (const bad of ['request', 'Http.request', 'http.', 'http request', 'http-request.x']) {
      expect(LOG_EVENT_NAME.test(bad)).toBe(false);
    }
  });

  test('onLogEvent 能收到事件，取消订阅后不再收到', () => {
    const { log } = memoryLogger();
    const got: LogRecord[] = [];
    const off = onLogEvent((r) => got.push(r));
    log.warn('test.first', { a: 1 });
    off();
    log.warn('test.second');
    expect(got).toEqual([{ level: 'warn', event: 'test.first', fields: { a: 1 } }]);
  });
});

describe('限流', () => {
  test('同一个 key 在窗口内只放行一次，并报告被压下的次数；不同 key 互不影响', () => {
    let now = 1_000_000;
    const clock = spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const throttle = createLogThrottle(60_000);
      expect(throttle('a')).toEqual({ emit: true, suppressed: 0 });
      expect(throttle('a').emit).toBe(false);
      expect(throttle('a').emit).toBe(false);
      expect(throttle('b').emit).toBe(true);
      now += 60_000;
      expect(throttle('a')).toEqual({ emit: true, suppressed: 2 });
      expect(throttle('a').emit).toBe(false);
    } finally {
      clock.mockRestore();
    }
  });
});

describe('JSON 列读取', () => {
  test('空值返回默认值，对象原样返回，合法字符串正常解析', () => {
    expect(parseJsonColumn('x_json', null, { a: 0 })).toEqual({ a: 0 });
    expect(parseJsonColumn('x_json', undefined, [])).toEqual([]);
    expect(parseJsonColumn('x_json', '   ', 'fb')).toBe('fb');
    expect(parseJsonColumn('x_json', { a: 1 }, {})).toEqual({ a: 1 });
    expect(parseJsonColumn('x_json', ' {"a":2} ', {})).toEqual({ a: 2 });
  });

  test('PG 的 jsonb 已由驱动解析：顶层字符串原样返回，不再解析、不报损坏', () => {
    const got: LogRecord[] = [];
    const off = onLogEvent((r) => got.push(r));
    try {
      expect(readJsonbColumn<string>('2026-12-17', '')).toBe('2026-12-17');
      expect(readJsonbColumn<string>('2026-12-17T03:00:00.000Z', '')).toBe(
        '2026-12-17T03:00:00.000Z',
      );
      expect(readJsonbColumn<string>('', 'fb')).toBe('');
      expect(readJsonbColumn({ a: 1 }, {})).toEqual({ a: 1 });
      expect(readJsonbColumn(0, 5)).toBe(0);
      expect(readJsonbColumn(false, true)).toBe(false);
      expect(readJsonbColumn(null, { a: 0 })).toEqual({ a: 0 });
      expect(readJsonbColumn(undefined, [])).toEqual([]);
    } finally {
      off();
    }
    expect(got.filter((r) => r.event === 'data.json_corrupt')).toHaveLength(0);
  });

  test('坏数据返回默认值并记 warn data.json_corrupt（列名与长度，不含原文）；同一列一分钟只记一条', () => {
    const got: LogRecord[] = [];
    const off = onLogEvent((r) => got.push(r));
    try {
      expect(parseJsonColumn('broken_json', '{"secret":', { ok: true })).toEqual({ ok: true });
      expect(parseJsonColumn('broken_json', '{oops', { ok: true })).toEqual({ ok: true });
    } finally {
      off();
    }
    const corrupt = got.filter((r) => r.event === 'data.json_corrupt');
    expect(corrupt).toHaveLength(1);
    expect(corrupt[0].level).toBe('warn');
    expect(corrupt[0].fields.column).toBe('broken_json');
    expect(corrupt[0].fields.length).toBe(10);
    expect(JSON.stringify(corrupt[0].fields)).not.toContain('secret');
  });
});
