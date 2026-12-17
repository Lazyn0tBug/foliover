// 路径与文件系统的语义函数：一律经 pathe 处理，任何系统上都输出 `/` 分隔的路径。
// Windows 上 Node 的 fs 同样接受 `/`，所以这里算出的路径可以直接交给 fs。
// 目的：不再手写 `${dir}/${file}` 之类的拼接，也不再用「root 加分隔符」做字符串前缀比较，
// 这类写法在 Windows（反斜杠、盘符）上容易失效，且不易看出意图。
import fs from 'node:fs';
import path from 'pathe';

/**
 * target 是否位于 root 之内。
 * 用 relative 判断而不是字符串前缀：前缀比较会把 `/data/app-old` 误判为在 `/data/app` 之内，
 * 在 Windows 上也会因为分隔符或盘符写法不同而误判。跨盘符时 relative 返回绝对路径，判为不在内。
 */
export function isInside(
  root: string,
  target: string,
  options: { allowRoot?: boolean } = {},
): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(target));
  if (rel === '') return options.allowRoot === true;
  return rel !== '..' && !rel.startsWith('../') && !path.isAbsolute(rel);
}

/**
 * 把若干相对片段接到 root 之下；结果越出 root（含正好等于 root）时返回 null。
 * 片段可以带前导 `/`（例如请求路径），也可以含 Windows 反斜杠，都会先规范化。
 */
export function resolveInside(root: string, ...segments: string[]): string | null {
  const base = path.resolve(root);
  const target = path.resolve(path.join(base, ...segments));
  return isInside(base, target) ? target : null;
}

/** 同 resolveInside，越界时抛出调用方给定的错误。 */
export function resolveInsideOrThrow(
  root: string,
  segments: string[],
  onEscape: () => Error,
): string {
  const resolved = resolveInside(root, ...segments);
  if (resolved === null) throw onEscape();
  return resolved;
}

/** 目录不存在时创建（含父目录），返回该目录。 */
export function ensureDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 删除文件或目录；本来就不存在时什么也不做。 */
export function removeIfExists(target: string): void {
  fs.rmSync(target, { force: true, recursive: true });
}

/** 列出目录下指定扩展名的文件名，按文件名从新到旧排序（文件名以时间戳开头时即为时间顺序）。目录不存在时返回空数组。 */
export function listFilesNewestFirst(dir: string, ext: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(ext))
    .map((entry) => entry.name)
    .sort()
    .reverse();
}

/**
 * 只保留最新的 keep 个文件，删除其余的；返回被删除的文件名。
 * 用于备份目录这类「文件名带时间戳、只留最近 N 份」的场景。
 */
export function pruneOldFiles(dir: string, ext: string, keep: number): string[] {
  const stale = listFilesNewestFirst(dir, ext).slice(Math.max(0, keep));
  for (const name of stale) removeIfExists(path.join(dir, name));
  return stale;
}
