/**
 * 一致性检查·开发端口与监听地址：前端与 API 的端口、监听地址只有一个来源（scripts/ports.ts），
 * 代码、示例配置与文档都不得再写死端口或主机字面量。
 *
 * 判据不是「有没有硬编码」，而是「这个值会不会随环境变」：
 * - 随环境变（端口、监听地址、代理目标）必须来自 scripts/ports.ts 或环境变量；
 * - 不随环境变的不变量（容器健康检查探自己、compose 里的服务名与数据库端口）保持字面量，本检查不碰。
 */
import fs from 'node:fs';
import path from 'pathe';
import { ROOT } from './shared.ts';

const PORTS_MODULE = 'scripts/ports.ts';
const VITE_CONFIG = 'vite.config.ts';
const DEV_SCRIPT = 'scripts/dev.ts';
const API_ENTRY = 'apps/api/src/index.ts';
const ENV_MODULE = 'packages/infrastructure/src/env.ts';
const ENV_EXAMPLE = '.env.example';
const DOC_FILES = ['README.md', 'tutorial.md', 'docs/02_arch.md', 'docs/06_impl_plan.md'];

function readText(file: string): string {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

function readNumber(text: string, name: string): number | null {
  const match = new RegExp(`export const ${name} = (\\d+)`).exec(text);
  return match ? Number(match[1]) : null;
}

function readString(text: string, name: string): string | null {
  const match = new RegExp(`export const ${name} = '([^']*)'`).exec(text);
  return match ? match[1] : null;
}

/** 取 env.ts 里某个变量的默认值（int(...) 的兜底数或 .default('...') 的字符串） */
function readEnvDefault(text: string, key: string): string | null {
  const intMatch = new RegExp(`${key}:\\s*int\\('${key}',\\s*(\\d+)`).exec(text);
  if (intMatch) return intMatch[1];
  const strMatch = new RegExp(`${key}:[\\s\\S]{0,400}?\\.default\\('([^']*)'\\)`).exec(text);
  return strMatch ? strMatch[1] : null;
}

/**
 * 第 28 条：开发端口与监听地址同源。
 *
 * 1. scripts/ports.ts 给出端口与地址的默认值；
 * 2. vite.config.ts、scripts/dev.ts 不得内联端口或主机字面量，一律引用该模块；
 * 3. apps/api/src/index.ts 的监听地址必须来自环境变量，不得写死；
 * 4. .env.example 里记录的默认值与当前默认值一致；
 * 5. 文档里提到的端口、地址与 URL 里的端口必须是当前默认值。
 */
export function checkDevPorts(failures: string[]): void {
  const portsText = readText(PORTS_MODULE);
  const webPort = readNumber(portsText, 'DEFAULT_WEB_PORT');
  const apiPort = readNumber(portsText, 'DEFAULT_API_PORT');
  const webHost = readString(portsText, 'DEFAULT_WEB_HOST');
  const apiHost = readString(portsText, 'DEFAULT_API_HOST');
  if (webPort === null || apiPort === null || !webHost || !apiHost) {
    failures.push(
      `${PORTS_MODULE}: must export DEFAULT_WEB_PORT, DEFAULT_API_PORT, DEFAULT_WEB_HOST and DEFAULT_API_HOST`,
    );
    return;
  }

  const envText = readText(ENV_MODULE);
  const portDefault = readEnvDefault(envText, 'PORT');
  const serverHostDefault = readEnvDefault(envText, 'SERVER_HOST');
  if (!portDefault || !serverHostDefault) {
    failures.push(`${ENV_MODULE}: cannot read the PORT / SERVER_HOST defaults`);
    return;
  }

  /** 环境变量名 → 当前默认值 */
  const defaults = new Map<string, string>([
    ['WEB_PORT', String(webPort)],
    ['API_PORT', String(apiPort)],
    ['WEB_HOST', webHost],
    ['API_HOST', apiHost],
    ['PORT', portDefault],
    ['SERVER_HOST', serverHostDefault],
  ]);

  // 2. 代码里不得内联端口/主机字面量
  const inlineLiteral =
    /(WEB_PORT|API_PORT|WEB_HOST|API_HOST)\s*\?\?\s*(['"]?)(?:\d{2,5}|[0-9.]+)\2/g;
  for (const file of [VITE_CONFIG, DEV_SCRIPT]) {
    const content = readText(file);
    for (const match of content.matchAll(inlineLiteral)) {
      const line = content.slice(0, match.index).split('\n').length;
      failures.push(
        `${file}:${line}: "${match[0]}" inlines a port/host literal; import the default from ${PORTS_MODULE}`,
      );
    }
  }

  // 3. 服务端的监听地址必须来自环境变量
  if (/hostname:\s*['"]/.test(readText(API_ENTRY))) {
    failures.push(
      `${API_ENTRY}: the listen address is hard-coded; read it from the environment (SERVER_HOST)`,
    );
  }

  // 4. .env.example 记录的默认值必须与当前默认值一致
  const envExampleText = readText(ENV_EXAMPLE);
  for (const [envKey, expected] of defaults) {
    const match = new RegExp(`^[ \\t]*#?[ \\t]*${envKey}[ \\t]*=[ \\t]*(\\S+)[ \\t]*$`, 'm').exec(
      envExampleText,
    );
    if (!match) {
      failures.push(
        `${ENV_EXAMPLE}: ${envKey} is not documented; record its default so the value stays discoverable`,
      );
      continue;
    }
    if (match[1] !== expected) {
      failures.push(
        `${ENV_EXAMPLE}: ${envKey}=${match[1]} disagrees with the current default (${expected})`,
      );
    }
  }

  // 5. 文档里的端口与地址
  for (const docFile of DOC_FILES) {
    if (!fs.existsSync(path.join(ROOT, docFile))) continue;
    const text = readText(docFile);
    for (const line of text.split('\n')) {
      // 数据库连接串里的端口由数据库自己决定，不是本检查管的默认值
      if (/postgres|DATABASE_URL|TEST_PG_URL|pg_dump/i.test(line)) continue;

      // 变量名后 24 个字符内若跟着数字，该数字必须就是它的默认值。
      // 数字不能是点分地址（127.0.0.1）的一部分——那是主机地址，不是端口。
      for (const match of line.matchAll(
        /(?<![\w])(WEB_PORT|API_PORT|WEB_HOST|API_HOST|SERVER_HOST|PORT)\b[^0-9A-Za-z\n]{0,24}?(?<![\d.])(\d{2,5})(?![\d.])/g,
      )) {
        const expected = defaults.get(match[1]);
        if (expected === undefined) continue;
        if (match[2] !== expected) {
          failures.push(
            `${docFile}: ${match[1]} is documented as ${match[2]} but the default is ${expected}`,
          );
        }
      }

      for (const match of line.matchAll(/(?:localhost|127\.0\.0\.1):(\d{2,5})/g)) {
        const value = match[1];
        const allowed = new Set([...defaults.values()].filter((entry) => /^\d+$/.test(entry)));
        if (!allowed.has(value)) {
          failures.push(
            `${docFile}: "${match[0]}" uses port ${value}, which is not one of the current port defaults (${[...allowed].join(', ')})`,
          );
        }
      }
    }
  }
}
