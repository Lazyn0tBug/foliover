import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import { readEnv } from './env.ts';

const env = readEnv();

const logDir = env.LOG_DIR ?? path.resolve(process.cwd(), 'data', 'logs');
let destination: pino.DestinationStream | undefined;

try {
  fs.mkdirSync(logDir, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  const filePath = path.join(logDir, `foliover-${day}.log`);
  destination = pino.destination({ dest: filePath, sync: true });
} catch {
  destination = undefined;
}

export const logger = pino(
  {
    level: env.LOG_LEVEL,
    base: { service: 'foliover' },
    redact: {
      paths: [
        'password',
        'apiKey',
        'api_key',
        'token',
        'authorization',
        'req.headers.cookie',
        'req.headers.authorization',
      ],
      censor: '[REDACTED]',
    },
  },
  destination,
);
