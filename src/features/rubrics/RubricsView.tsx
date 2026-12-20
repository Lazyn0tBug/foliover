import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { formatDateTime } from '../../lib/api.ts';
import {
  getRubric,
  getRubricBaseline,
  listRubrics,
  startRubricExcelImport,
  type RubricBaselineDetail,
  type RubricDetail,
  type RubricModel,
} from '../../api/rubrics.ts';
import type { RubricImportResult } from '../../api/reviews.ts';
import { can } from '../../app/permissions.ts';
import { useCurrentUser } from '../../app/session.tsx';
import { useLatestQuery } from '../../lib/latest-query.ts';
import { errorMessage } from '../../lib/errors.ts';
import { RubricWorkshop } from './workshop/RubricWorkshop.tsx';
import { ExcelImportModal } from './baseline/ExcelImportModal.tsx';
import { TEMPORARY_BADGE_CLASS } from './baseline/baseline.ts';
import { useResumedExcelImport } from './baseline/useResumedExcelImport.ts';
import { BaselineDiffModal } from './model/BaselineDiffModal.tsx';
import { CreateRubricModal } from './model/CreateRubricModal.tsx';
import { RubricModelDetail } from './model/RubricModelDetail.tsx';
import {
  baselineRows,
  importedModelMessage,
  newModelEntry,
  rubricPageImportTarget,
} from './model/rubric-model.ts';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { FilterBar } from '../../components/ui/filter-bar.tsx';
import { TablePagination } from '../../components/ui/table-pagination.tsx';

/**
 * 评分模型页：目录（每个评分模型的初始基线与各次评审的基线）、新建（手工或从 Excel 导入）、
 * 打开一个评分模型修改、确认与删除它的初始基线，以及任两份基线的对比。
 * 业务管理员可改；专家只看。绑定在评审上的评分模型在评审里编辑，这里只读。
 */
export function RubricsView() {
  const user = useCurrentUser();
  const canManage = can(user, 'RUBRIC_MANAGE');
  const [filterKeyword, setFilterKeyword] = useState('');
  const [viewing, setViewing] = useState<RubricBaselineDetail | null>(null);
  const [openModel, setOpenModel] = useState<RubricModel | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [banner, setBanner] = useState<Feedback | null>(null);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 3;

  // 关键字回车或点「查询」才加载；连续查询只认最后一次
  const list = useLatestQuery(
    async (signal) => {
      const data = await listRubrics({ pageSize: 50, keyword: filterKeyword.trim() }, { signal });
      return data.items;
    },
    [],
    { initial: [] as RubricModel[], errorText: '加载评分模型目录失败' },
  );
  const { data: models, loading, reload: loadRubrics } = list;
  const pagedModels = models.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  /** 打开一个刚新建或导入的评分模型（目录可能还没有它） */
  const openCreated = (detail: RubricDetail, text: string) => {
    setOpenModel(newModelEntry(detail));
    setBanner({ type: 'ok', text });
    void loadRubrics();
  };

  const onImported = async (res: RubricImportResult) => {
    try {
      openCreated(await getRubric(res.rubricId), importedModelMessage(res));
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '读取导入的评分模型失败') });
      void loadRubrics();
    }
  };
  // 上次在评分模型页的 Excel 导入（离开页面也会在服务端做完）：接着显示进度，或补一次结果
  const resumedImport = useResumedExcelImport(rubricPageImportTarget(user.id), onImported);

  const openViewer = async (baselineId: string) => {
    try {
      setViewing(await getRubricBaseline(baselineId));
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '读取评分模型基线失败') });
    }
  };

  if (viewing) {
    return (
      <RubricWorkshop
        initialRubric={viewing}
        editable={false}
        closeLabel="返回"
        readOnlyHint="只读：评审基线在所属评审里修改，开评后冻结。"
        onClose={() => {
          setViewing(null);
          void loadRubrics();
        }}
      />
    );
  }

  if (openModel) {
    // 目录刷新后用目录里的最新一项（名称、绑定与评审基线可能变了）
    const current = models.find((m) => m.id === openModel.id) ?? openModel;
    return (
      <RubricModelDetail
        model={current}
        canManage={canManage}
        onBack={() => {
          setOpenModel(null);
          setBanner(null);
          void loadRubrics();
        }}
        onChanged={() => void loadRubrics()}
        onDeleted={() => {
          setOpenModel(null);
          setBanner({ type: 'ok', text: `已删除评分模型「${current.name}」。` });
          void loadRubrics();
        }}
        onViewBaseline={(id) => void openViewer(id)}
      />
    );
  }

  const baselineOptions = models.flatMap((m) =>
    baselineRows(m).map((r) => ({
      id: r.baselineId,
      label: `${m.name}（${m.code}）${r.label}${r.review ? ` · ${r.review}` : ''}`,
    })),
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="评分模型"
        description="每个评分模型有一份初始基线，可新建、修改与确认；评审选用时复制为评审基线，开评后冻结。"
      />

      <FeedbackNotice feedback={banner} />
      <FeedbackNotice feedback={resumedImport.notice} />
      {resumedImport.stage && (
        <div
          role="status"
          className="flex items-center gap-2 p-2.5 rounded border"
          style={{
            borderColor: 'var(--color-border)',
            backgroundColor: 'var(--color-surface-alt)',
          }}
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--color-primary)' }} />
          <span style={{ color: 'var(--color-text-secondary)' }}>
            上次的 Excel 导入仍在进行：{resumedImport.stage}
          </span>
        </div>
      )}

      <FilterBar
        search={{
          value: filterKeyword,
          onChange: setFilterKeyword,
          placeholder: '搜索模型名称或编码...',
        }}
        items={[]}
        count={models.length > 0 ? `共 ${models.length} 个模型` : null}
      >
        {canManage && (
          <>
            <button
              type="button"
              disabled={baselineOptions.length < 2}
              onClick={() => setDiffOpen(true)}
              className="px-3 py-1.5 rounded-md border text-xs font-medium transition-colors disabled:opacity-40"
              style={{ borderColor: 'var(--color-border)', color: 'var(--color-text-secondary)' }}
            >
              基线对比
            </button>
            <button
              type="button"
              disabled={resumedImport.stage !== null}
              onClick={() => setImportOpen(true)}
              className="px-3 py-1.5 rounded-md border text-xs font-medium transition-colors disabled:opacity-40"
              style={{ borderColor: 'var(--color-border)', color: 'var(--color-text-secondary)' }}
            >
              从 Excel 导入
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="px-3 py-1.5 rounded-md text-xs font-medium text-white transition-colors"
              style={{ backgroundColor: 'var(--color-primary)' }}
            >
              新建评分模型
            </button>
          </>
        )}
      </FilterBar>

      <section className="space-y-3">
        {loading ? (
          <div className="card p-8 flex flex-col items-center gap-2">
            <div className="skeleton w-16 h-4 rounded"></div>
            <div className="skeleton w-24 h-4 rounded"></div>
            <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
              正在加载评分模型目录...
            </div>
          </div>
        ) : list.error ? (
          <div className="card p-8 text-center text-xs" style={{ color: 'var(--destructive)' }}>
            {list.error}
          </div>
        ) : models.length === 0 ? (
          <div className="card empty-state">
            <div className="empty-state-title">暂无符合条件的评分模型。</div>
          </div>
        ) : (
          <>
            {pagedModels.map((m) => {
              const rows = baselineRows(m);
              const initial = rows.find((r) => r.kind === 'INITIAL');
              const reviewBaselines = rows.filter((r) => r.kind === 'REVIEW');
              return (
                <div key={m.id} className="card overflow-hidden">
                  <div
                    className="px-5 py-3.5 flex items-center justify-between"
                    style={{
                      borderColor: 'var(--color-border)',
                      backgroundColor: 'var(--color-surface-alt)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                        {m.name}
                      </div>
                      <div
                        className="font-mono text-[11px] mt-0.5"
                        style={{ color: 'var(--color-text-tertiary)' }}
                      >
                        {m.code}
                      </div>
                    </div>
                    {initial && (
                      <span
                        className="text-[11px] font-medium"
                        style={{
                          color: initial.confirmed
                            ? 'var(--color-success)'
                            : 'var(--color-warning)',
                        }}
                      >
                        {initial.status.label}
                      </span>
                    )}
                  </div>
                  <div className="p-4 space-y-2">
                    {initial && (
                      <div className="flex items-center justify-between gap-3 py-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="text-xs font-medium"
                            style={{ color: 'var(--color-text-secondary)' }}
                          >
                            初始基线
                          </span>
                          <span
                            className="text-[11px]"
                            style={{ color: 'var(--color-text-tertiary)' }}
                          >
                            修订 {initial.revision}
                          </span>
                          {initial.confirmed && (
                            <span
                              className="text-[11px] font-medium"
                              style={{ color: 'var(--color-success)' }}
                            >
                              已确认
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setBanner(null);
                            setOpenModel(m);
                          }}
                          className="px-2.5 py-1 rounded text-xs font-medium transition-colors"
                          style={{
                            backgroundColor:
                              canManage && !m.boundReview ? 'var(--color-primary)' : undefined,
                            color:
                              canManage && !m.boundReview ? 'white' : 'var(--color-text-secondary)',
                            border:
                              canManage && !m.boundReview
                                ? undefined
                                : '1px solid var(--color-border)',
                          }}
                        >
                          {canManage && !m.boundReview ? '打开与修改' : '打开'}
                        </button>
                      </div>
                    )}
                    {reviewBaselines.length > 0 && (
                      <div
                        className="space-y-1.5 pt-2"
                        style={{ borderTop: '1px solid var(--color-border)' }}
                      >
                        {reviewBaselines.map((r) => (
                          <div
                            key={r.baselineId}
                            className="flex items-center justify-between gap-3 py-1.5"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="text-xs"
                                style={{ color: 'var(--color-text-secondary)' }}
                              >
                                评审基线
                              </span>
                              <span
                                className="text-xs truncate"
                                style={{ color: 'var(--color-text)' }}
                              >
                                {r.review}
                              </span>
                              <span
                                className={`text-[11px] ${r.temporary ? TEMPORARY_BADGE_CLASS : ''}`}
                                style={r.temporary ? undefined : { color: 'var(--color-success)' }}
                              >
                                {r.status.label}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {r.time && (
                                <span
                                  className="text-[11px] font-mono tabular-nums"
                                  style={{ color: 'var(--color-text-tertiary)' }}
                                >
                                  {formatDateTime(r.time)}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => void openViewer(r.baselineId)}
                                className="px-2.5 py-1 rounded text-xs font-medium transition-colors"
                                style={{
                                  border: '1px solid var(--color-border)',
                                  color: 'var(--color-text-secondary)',
                                }}
                              >
                                查看与试算
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {initial && reviewBaselines.length === 0 && (
                      <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                        还没有评审选用这个评分模型。
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {models.length > PAGE_SIZE && (
              <TablePagination
                page={page}
                pageSize={PAGE_SIZE}
                total={models.length}
                onPageChange={setPage}
              />
            )}
          </>
        )}
      </section>

      {diffOpen && (
        <BaselineDiffModal options={baselineOptions} onClose={() => setDiffOpen(false)} />
      )}
      {createOpen && (
        <CreateRubricModal
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => {
            setCreateOpen(false);
            openCreated(created, `已新建评分模型「${created.name}」，请在编辑台里加维度与评估项。`);
          }}
        />
      )}
      {importOpen && (
        <ExcelImportModal
          start={startRubricExcelImport}
          description="导入完成后成为一个新的评分模型与它的初始基线（未确认），不涉及任何评审。"
          submitLabel="导入为新的评分模型"
          onClose={() => setImportOpen(false)}
          onCompiled={(res) => {
            setImportOpen(false);
            void onImported(res);
          }}
        />
      )}
    </div>
  );
}
