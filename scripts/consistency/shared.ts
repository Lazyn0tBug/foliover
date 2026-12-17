/**
 * 一致性检查各分区共用：项目根目录、列出 .ts/.tsx 源文件、转成相对路径。
 */
import fs from 'node:fs';
import path from 'pathe';

export const ROOT = process.cwd();

export function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      out.push(...walkTsFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

export function rel(p: string): string {
  return path.relative(ROOT, p);
}
