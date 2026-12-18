import fs from 'node:fs';

/**
 * 测试用的临时目录清理：删除失败时重试几次，仍删不掉只警告、不让测试失败。
 *
 * Windows 上刚关掉的 SQLite 库文件、日志或下载流可能还被系统短暂占着（杀毒软件、索引服务也会），
 * 这时 fs.rmSync 抛 EBUSY / EPERM / ENOTEMPTY，afterAll 失败会把整个测试文件记成失败，
 * 实际上被测代码并没有问题。Linux 和 macOS 上一般不会遇到。
 *
 * 只对这几种“文件被占用”的错误重试；其他错误照常抛出。
 * 重试用完仍失败时输出一条警告（带目录与错误码），而不是静默放弃：
 * 如果真有代码忘了关文件，警告能让人看到，临时目录也留在原处方便排查。
 */
const RETRYABLE_CODES = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY', 'EMFILE', 'ENFILE']);

export interface RemoveTempDirOptions {
  /** 最多尝试几次（含第一次），默认 10 */
  attempts?: number;
  /** 两次尝试之间等多久（毫秒），默认 100 */
  delayMs?: number;
  /** 以下两项只供测试替换 */
  rm?: (dir: string) => void;
  warn?: (message: string) => void;
}

export function removeTempDir(dir: string, options: RemoveTempDirOptions = {}): void {
  const attempts = Math.max(1, options.attempts ?? 10);
  const delayMs = options.delayMs ?? 100;
  const rm =
    options.rm ?? ((target: string) => fs.rmSync(target, { recursive: true, force: true }));
  const warn = options.warn ?? ((message: string) => console.warn(message));

  for (let attempt = 1; ; attempt += 1) {
    try {
      rm(dir);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (!code || !RETRYABLE_CODES.has(code)) throw err;
      if (attempt >= attempts) {
        warn(`[测试清理] 临时目录删不掉，已放弃（${code}，尝试 ${attempts} 次）：${dir}`);
        return;
      }
      if (delayMs > 0) Bun.sleepSync(delayMs);
    }
  }
}
