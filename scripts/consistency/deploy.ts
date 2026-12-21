/**
 * 一致性检查·部署端口：自研服务的监听端口在源码默认值、示例配置、镜像、编排四层同源同值，
 * 且编排里不出现写死的端口。
 */
import fs from 'node:fs';
import path from 'pathe';
import { ROOT } from './shared.ts';

// 27. 自研 API 服务的监听端口可配置且四层一致（根 docker-compose.yml、docker/Dockerfile、
//     packages/infrastructure/src/env.ts、.env.example）：
//     - 编排的 environment.PORT 与 ports 映射必须是 ${VAR:-默认值} 形式，出现纯数字即报错；
//     - ports 的容器端口一侧默认值必须与 environment.PORT 的默认值相同；
//     - Dockerfile 的 ENV PORT、EXPOSE、健康检查探活端口三处必须相同；
//     - 上述默认值与 env.ts 的 PORT 默认值、.env.example 的 PORT= 完全相同。
//     第三方镜像（postgres 等）容器内固定端口、测试编排（docker/compose.test.yml）为避开本机端口
//     而写死的端口都不在此列：测试环境要可预测，部署环境要可覆盖。
const COMPOSE = 'docker-compose.yml';
const DOCKERFILE = 'docker/Dockerfile';
const ENV_MODULE = 'packages/infrastructure/src/env.ts';
const ENV_EXAMPLE = '.env.example';
const SERVICE = 'api';

type PortValue = { literal: boolean; value: number | null };

/** 解析 `${VAR:-3000}` / `${VAR}` / `3000` 三种写法，取端口默认值 */
function parsePortToken(token: string): PortValue | null {
  const text = token.trim().replace(/^['"]|['"]$/g, '');
  const interpolated = /^\$\{([A-Z][A-Z0-9_]*)(?::-(\d+))?\}$/.exec(text);
  if (interpolated) {
    return { literal: false, value: interpolated[2] ? Number(interpolated[2]) : null };
  }
  if (/^\d+$/.test(text)) return { literal: true, value: Number(text) };
  return null;
}

type ServicePorts = { envPortToken: string | null; mappings: string[] };

/** 按冒号拆端口映射，但 `${VAR:-default}` 里的冒号不拆 */
function splitMapping(text: string): string[] {
  const segments: string[] = [];
  let current = '';
  let depth = 0;
  for (const char of text) {
    if (char === '{' && current.endsWith('$')) depth += 1;
    else if (char === '}' && depth > 0) depth -= 1;
    if (char === ':' && depth === 0) {
      segments.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  segments.push(current);
  return segments;
}

/** 按缩进扫描根编排里指定服务的 environment.PORT 与 ports 列表 */
function scanServicePorts(text: string, service: string): ServicePorts {
  const result: ServicePorts = { envPortToken: null, mappings: [] };
  let inServices = false;
  let inService = false;
  let section: 'environment' | 'ports' | null = null;
  let sectionIndent = 0;

  for (const raw of text.split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;

    if (trimmed === 'services:') {
      inServices = true;
      continue;
    }
    if (inServices && indent === 0) {
      inServices = false;
      inService = false;
      section = null;
      continue;
    }
    if (!inServices) continue;

    if (indent === 2 && /^[\w-]+:\s*$/.test(trimmed)) {
      inService = trimmed.slice(0, -1) === service;
      section = null;
      continue;
    }
    if (!inService) continue;
    if (indent <= 2) {
      inService = false;
      section = null;
      continue;
    }

    if (indent === 4 && /^[a-z-]+:\s*$/.test(trimmed)) {
      const key = trimmed.slice(0, -1);
      section = key === 'environment' || key === 'ports' ? key : null;
      sectionIndent = indent;
      continue;
    }
    if (section === null) continue;
    if (indent <= sectionIndent) {
      section = null;
      continue;
    }

    if (section === 'environment') {
      const envMatch = /^PORT:\s*(.+)$/.exec(trimmed);
      if (envMatch) result.envPortToken = envMatch[1].trim();
    } else {
      const itemMatch = /^-\s*(.+)$/.exec(trimmed);
      if (itemMatch) result.mappings.push(itemMatch[1].trim());
    }
  }
  return result;
}

function firstGroup(text: string, pattern: RegExp): number | null {
  const match = pattern.exec(text);
  return match ? Number(match[1]) : null;
}

/** 部署端口：四层默认值一致，编排不写死端口 */
export function checkDeploymentPorts(failures: string[]): void {
  const composeText = fs.readFileSync(path.join(ROOT, COMPOSE), 'utf8');
  const dockerfileText = fs.readFileSync(path.join(ROOT, DOCKERFILE), 'utf8');
  const envModuleText = fs.readFileSync(path.join(ROOT, ENV_MODULE), 'utf8');
  const envExampleText = fs.readFileSync(path.join(ROOT, ENV_EXAMPLE), 'utf8');

  const found: Array<{ layer: string; value: number }> = [];
  const record = (layer: string, value: number | null): void => {
    if (value === null) return;
    found.push({ layer, value });
  };

  // 根编排：services.api 的 PORT 与 ports
  const compose = scanServicePorts(composeText, SERVICE);
  if (!compose.envPortToken && compose.mappings.length === 0) {
    failures.push(
      `${COMPOSE}: could not find services.${SERVICE} environment.PORT or ports; the deployment port check would otherwise pass silently`,
    );
    return;
  }
  if (compose.envPortToken) {
    const parsed = parsePortToken(compose.envPortToken);
    if (!parsed) {
      failures.push(
        `${COMPOSE}: services.${SERVICE} environment.PORT must be \${VAR:-default} or a number, found "${compose.envPortToken}"`,
      );
    } else if (parsed.literal) {
      failures.push(
        `${COMPOSE}: services.${SERVICE} environment.PORT is hard-coded to ${parsed.value}; use \${PORT:-${parsed.value}} so the port can be overridden`,
      );
    } else {
      record(COMPOSE, parsed.value);
    }
  }

  const envPortDefault = compose.envPortToken
    ? (parsePortToken(compose.envPortToken)?.value ?? null)
    : null;
  for (const mapping of compose.mappings) {
    const segments = splitMapping(mapping.replace(/^['"]|['"]$/g, ''));
    if (segments.length < 2) {
      failures.push(`${COMPOSE}: unparsable port mapping "${mapping}" in services.${SERVICE}`);
      continue;
    }
    segments.forEach((segment, index) => {
      const isContainerSide = index === segments.length - 1;
      // 第一段可能是绑定地址（127.0.0.1），不是端口
      if (index === 0 && !/^\d+$/.test(segment) && !segment.startsWith('${')) return;
      const parsed = parsePortToken(segment);
      if (!parsed) {
        failures.push(`${COMPOSE}: unparsable port segment "${segment}" in mapping "${mapping}"`);
        return;
      }
      if (parsed.literal) {
        failures.push(
          `${COMPOSE}: port mapping "${mapping}" in services.${SERVICE} hard-codes ${segment}; use \${VAR:-${segment}} so it can be overridden`,
        );
        return;
      }
      if (!isContainerSide || parsed.value === null) return;
      if (envPortDefault !== null && parsed.value !== envPortDefault) {
        failures.push(
          `${COMPOSE}: container port in "${mapping}" defaults to ${parsed.value}, but services.${SERVICE} environment.PORT defaults to ${envPortDefault}`,
        );
      }
      record(COMPOSE, parsed.value);
    });
  }

  // 镜像：ENV PORT、EXPOSE、健康检查探活端口
  const envPort = firstGroup(dockerfileText, /^\s+PORT=(\d+)\s*\\?\s*$/m);
  const exposePort = firstGroup(dockerfileText, /^EXPOSE\s+(\d+)/m);
  // 从最后一条 HEALTHCHECK 指令起截取，避免把它之前的 RUN 块带进来
  const healthIndex = dockerfileText.lastIndexOf('HEALTHCHECK');
  const healthText = healthIndex >= 0 ? dockerfileText.slice(healthIndex) : '';
  const healthPort =
    firstGroup(healthText, /127\.0\.0\.1:\$\{PORT:-(\d+)\}/) ??
    firstGroup(healthText, /127\.0\.0\.1:(\d+)/);

  if (envPort !== null) record(DOCKERFILE, envPort);
  if (exposePort !== null) record(DOCKERFILE, exposePort);
  if (healthPort !== null) record(DOCKERFILE, healthPort);
  if (healthPort === null) {
    failures.push(
      `${DOCKERFILE}: cannot determine the health-check port; keep it as http://127.0.0.1:\${PORT:-N}/api/v1/healthz`,
    );
  }
  const dockerfileValues = new Set(
    [envPort, exposePort, healthPort].filter((v): v is number => v !== null),
  );
  if (dockerfileValues.size > 1) {
    failures.push(
      `${DOCKERFILE}: ENV PORT (${envPort ?? 'missing'}), EXPOSE (${exposePort ?? 'missing'}) and health-check port (${healthPort ?? 'missing'}) must agree`,
    );
  }

  // 源码默认值与示例配置
  record(ENV_MODULE, firstGroup(envModuleText, /PORT:\s*int\('PORT',\s*(\d+)/));
  record(ENV_EXAMPLE, firstGroup(envExampleText, /^PORT=(\d+)\s*$/m));

  const distinct = new Set(found.map((entry) => entry.value));
  if (distinct.size > 1) {
    const detail = found.map((entry) => `${entry.layer}=${entry.value}`).join(', ');
    failures.push(
      `Deployment port defaults disagree across layers (${detail}); keep docker-compose.yml, docker/Dockerfile, ${ENV_MODULE} and ${ENV_EXAMPLE} on the same default`,
    );
  }
}
