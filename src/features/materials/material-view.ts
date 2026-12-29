/** 项目材料页的显示：文件大小、版本说明。 */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 「第 2 版，共 3 版」；只有一版时只写「第 1 版」 */
export function versionLabel(versionNo: number, count: number): string {
  return count > 1 ? `第 ${versionNo} 版，共 ${count} 版` : `第 ${versionNo} 版`;
}
