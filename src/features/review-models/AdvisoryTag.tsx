/** 建议性评审的标记：结果只供参考，不决定项目的环节与结局。 */
export function AdvisoryTag({ className = '' }: { className?: string }) {
  return (
    <span
      title="建议性评审：结果只供参考，不决定项目的环节与结局"
      className={`inline-flex items-center px-1.5 py-0.5 rounded border border-sky-200 bg-sky-50 text-[11px] font-medium text-sky-700 ${className}`}
    >
      建议性
    </span>
  );
}
