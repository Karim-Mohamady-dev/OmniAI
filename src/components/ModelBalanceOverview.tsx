import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search, SlidersHorizontal, Wallet } from 'lucide-react';
import { useApp } from '../contexts/AppContext.tsx';
import type { ModelQuotaConfig } from '../types/index.ts';
import { computeModelsBalanceOverview } from '../utils/balanceSummary.ts';

type BalanceFilter = 'all' | 'with_balance' | 'used';

function formatUsd(val: number): string {
  if (val > 0 && val < 0.01) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(2)}`;
}

export function ModelBalanceOverview() {
  const {
    models,
    usageRecords,
    liveBalances,
    refreshLiveBalances,
    updateModel,
    t,
  } = useApp();

  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<BalanceFilter>('all');
  const [search, setSearch] = useState('');
  const [showAllRows, setShowAllRows] = useState(false);
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [draftQuota, setDraftQuota] = useState<{
    limitUsd: string;
    limitTokens: string;
    limitRequests: string;
  }>({ limitUsd: '', limitTokens: '', limitRequests: '' });

  useEffect(() => {
    if (models.length > 0) {
      void refreshLiveBalances();
    }
  }, [models.length, refreshLiveBalances]);

  const { rows, totals } = useMemo(
    () => computeModelsBalanceOverview(models, usageRecords, liveBalances),
    [models, usageRecords, liveBalances]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter === 'with_balance') {
        const hasRem =
          row.remainingUsd !== undefined ||
          row.remainingTokens !== undefined ||
          row.remainingRequests !== undefined;
        if (!hasRem) return false;
      } else if (filter === 'used') {
        if (row.usedTokens === 0 && row.usedRequests === 0 && !(row.usedUsd && row.usedUsd > 0)) {
          return false;
        }
      }

      if (q) {
        const match =
          row.model.displayName.toLowerCase().includes(q) ||
          row.model.providerName.toLowerCase().includes(q) ||
          row.model.modelId.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [rows, filter, search]);

  const visibleRows = showAllRows ? filteredRows : filteredRows.slice(0, 12);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshLiveBalances();
    } finally {
      setRefreshing(false);
    }
  };

  const openBudgetEditor = (modelId: string, existing?: ModelQuotaConfig) => {
    setEditingModelId(modelId);
    setDraftQuota({
      limitUsd: existing?.limitUsd !== undefined ? String(existing.limitUsd) : '',
      limitTokens: existing?.limitTokens !== undefined ? String(existing.limitTokens) : '',
      limitRequests: existing?.limitRequests !== undefined ? String(existing.limitRequests) : '',
    });
  };

  const saveBudget = async (modelId: string) => {
    const parseNum = (v: string) => {
      const trimmed = v.trim();
      if (!trimmed) return undefined;
      const n = Number(trimmed);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    const quota: ModelQuotaConfig = {
      limitUsd: parseNum(draftQuota.limitUsd),
      limitTokens: parseNum(draftQuota.limitTokens),
      limitRequests: parseNum(draftQuota.limitRequests),
    };
    const hasAny =
      quota.limitUsd !== undefined ||
      quota.limitTokens !== undefined ||
      quota.limitRequests !== undefined;
    await updateModel(modelId, { quota: hasAny ? quota : undefined });
    setEditingModelId(null);
  };

  return (
    <section
      aria-label={t('balanceSectionTitle')}
      className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171717] overflow-hidden"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
            <Wallet className="h-4 w-4 text-neutral-500 dark:text-neutral-400" />
            <span>{t('balanceSectionTitle')}</span>
          </h2>
          <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            {t('balanceSectionSubtitle')}
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing || models.length === 0}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#2F2F2F] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-700 disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{t('refreshBalances')}</span>
        </button>
      </div>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x rtl:sm:divide-x-reverse divide-neutral-200 dark:divide-neutral-800 bg-[#F9F9F9] dark:bg-[#212121]/60 border-b border-neutral-200 dark:border-neutral-800">
        <div className="p-4">
          <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
            {t('totalUsedLabel')}
          </div>
          <p className="mt-1.5 text-xl font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
            {totals.totalUsedTokens.toLocaleString()} tokens
          </p>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
            {totals.totalUsedRequests.toLocaleString()} reqs
            {totals.hasAnyUsedUsd ? ` · ${formatUsd(totals.totalUsedUsd)} spent` : ''}
          </p>
        </div>

        <div className="p-4">
          <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
            {t('totalRemainingLabel')}
          </div>
          <p className="mt-1.5 text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {totals.hasAnyRemainingUsd
              ? formatUsd(totals.totalRemainingUsd)
              : totals.hasAnyRemainingRequests
                ? `${totals.totalRemainingRequests.toLocaleString()} reqs`
                : totals.hasAnyRemainingTokens
                  ? `${totals.totalRemainingTokens.toLocaleString()} tokens`
                  : '—'}
          </p>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
            {totals.hasAnyRemainingUsd && totals.totalLimitUsd > 0
              ? `of ${formatUsd(totals.totalLimitUsd)} limit`
              : ''}
            {totals.hasAnyRemainingUsd && totals.hasAnyRemainingRequests ? ' · ' : ''}
            {totals.hasAnyRemainingRequests
              ? `${totals.totalRemainingRequests.toLocaleString()} reqs left`
              : !totals.hasAnyRemainingUsd && !totals.hasAnyRemainingTokens
                ? t('notReportedByProvider')
                : !totals.hasAnyRemainingUsd && totals.hasAnyRemainingTokens
                  ? t('tpmSummaryHint')
                  : ''}
          </p>
        </div>

        <div className="p-4">
          <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
            {t('coverageLabel')}
          </div>
          <p className="mt-1.5 text-xl font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
            {totals.modelsWithRemainingInfo} / {models.length}
          </p>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
            {totals.uniqueAccountsCount} unique account key(s)
          </p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      {models.length > 0 && (
        <div className="px-5 py-3 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-neutral-100 dark:bg-[#2F2F2F] w-fit">
            {(
              [
                ['all', `All (${rows.length})`],
                [
                  'with_balance',
                  `With Balance (${rows.filter((r) => r.remainingUsd !== undefined || r.remainingRequests !== undefined || r.remainingTokens !== undefined).length})`,
                ],
                [
                  'used',
                  `Active Usage (${rows.filter((r) => r.usedTokens > 0 || r.usedRequests > 0 || (r.usedUsd ?? 0) > 0).length})`,
                ],
              ] as Array<[BalanceFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  filter === key
                    ? 'bg-white dark:bg-[#212121] text-neutral-900 dark:text-neutral-100 shadow-xs'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="h-3.5 w-3.5 text-neutral-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`${t('search')}...`}
              className="w-full ps-8 pe-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#212121] text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-neutral-400/40"
            />
          </div>
        </div>
      )}

      {/* Models Balance Table */}
      {filteredRows.length === 0 ? (
        <p className="p-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
          {models.length === 0 ? t('noModelsTitle') : 'No models match this filter.'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse text-xs">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400 bg-[#F9F9F9]/50 dark:bg-[#171717]">
                <th className="py-2.5 px-5 text-start font-medium">{t('modelColumn')}</th>
                <th className="py-2.5 px-4 text-start font-medium">{t('usedColumn')}</th>
                <th className="py-2.5 px-4 text-start font-medium">{t('remainingColumn')}</th>
                <th className="py-2.5 px-5 text-end font-medium"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
              {visibleRows.map((row) => {
                const isEditing = editingModelId === row.model.id;
                const hasBalanceMetric =
                  row.remainingUsd !== undefined ||
                  row.remainingRequests !== undefined ||
                  row.remainingTokens !== undefined;

                const barColor =
                  row.remainingPercent === undefined
                    ? 'bg-neutral-400'
                    : row.remainingPercent <= 15
                      ? 'bg-red-500'
                      : row.remainingPercent <= 40
                        ? 'bg-amber-500'
                        : 'bg-emerald-600';

                return (
                  <React.Fragment key={row.model.id}>
                    <tr className="hover:bg-neutral-50/80 dark:hover:bg-[#2F2F2F]/40">
                      <td className="py-3 px-5">
                        <div className="font-medium text-neutral-900 dark:text-neutral-100">
                          {row.model.displayName}
                        </div>
                        <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                          {row.model.providerName} ·{' '}
                          <span className="font-mono">{row.model.modelId}</span>
                          {row.isSharedAccount && row.source === 'provider-api' ? (
                            <>
                              {' '}
                              · <span>{t('sharedAccountNote')}</span>
                            </>
                          ) : null}
                        </div>
                      </td>

                      <td className="py-3 px-4 font-mono tabular-nums text-neutral-700 dark:text-neutral-300">
                        <div>
                          {row.usedTokens.toLocaleString()} tok · {row.usedRequests.toLocaleString()} req
                        </div>
                        {row.usedUsd !== undefined && (
                          <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                            {formatUsd(row.usedUsd)} used
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {hasBalanceMetric ? (
                          <div className="space-y-1.5 min-w-[160px]">
                            <div className="font-mono tabular-nums font-medium text-neutral-900 dark:text-neutral-100 flex flex-wrap items-center gap-x-2">
                              {row.remainingUsd !== undefined && (
                                <span
                                  className={
                                    row.remainingUsd <= 0
                                      ? 'text-red-600 dark:text-red-400'
                                      : 'text-emerald-700 dark:text-emerald-400'
                                  }
                                >
                                  {formatUsd(row.remainingUsd)}
                                  {row.limitUsd !== undefined ? ` / ${formatUsd(row.limitUsd)}` : ''}
                                </span>
                              )}
                              {row.remainingRequests !== undefined && (
                                <span>
                                  {row.remainingRequests.toLocaleString()}
                                  {row.limitRequests !== undefined
                                    ? ` / ${row.limitRequests.toLocaleString()}`
                                    : ''}{' '}
                                  reqs
                                </span>
                              )}
                              {row.remainingTokens !== undefined && (
                                <span>
                                  {row.remainingTokens.toLocaleString()}
                                  {row.limitTokens !== undefined
                                    ? ` / ${row.limitTokens.toLocaleString()}`
                                    : ''}{' '}
                                  tok
                                </span>
                              )}
                            </div>
                            {row.source === 'rate-limit-headers' && (
                              <div className="text-[11px] text-amber-700 dark:text-amber-400">
                                {t('tpmWindowLabel')}
                                {row.resetTokens ? ` · ${t('resetsInLabel')} ${row.resetTokens}` : ''}
                              </div>
                            )}
                            {row.remainingPercent !== undefined && (
                              <div className="h-1.5 w-36 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                                <div
                                  className={`h-full ${barColor} transition-all`}
                                  style={{ width: `${row.remainingPercent}%` }}
                                />
                              </div>
                            )}
                            {row.note && (
                              <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                                {row.note}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-neutral-400 dark:text-neutral-500">
                            {t('notReportedByProvider')}
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-5 text-end">
                        <button
                          type="button"
                          onClick={() =>
                            isEditing
                              ? setEditingModelId(null)
                              : openBudgetEditor(row.model.id, row.model.quota)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          <SlidersHorizontal className="h-3 w-3" />
                          <span>{t('setBudget')}</span>
                        </button>
                      </td>
                    </tr>

                    {isEditing && (
                      <tr className="bg-[#F9F9F9] dark:bg-[#212121]">
                        <td colSpan={4} className="px-5 py-3">
                          <div className="flex flex-wrap items-end gap-3">
                            <label className="space-y-1">
                              <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">
                                Limit USD ($)
                              </span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={draftQuota.limitUsd}
                                onChange={(e) =>
                                  setDraftQuota((p) => ({ ...p, limitUsd: e.target.value }))
                                }
                                placeholder="e.g. 5.00"
                                className="w-28 px-2 py-1 text-xs font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171717]"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">
                                Limit Tokens
                              </span>
                              <input
                                type="number"
                                step="1000"
                                min="0"
                                value={draftQuota.limitTokens}
                                onChange={(e) =>
                                  setDraftQuota((p) => ({ ...p, limitTokens: e.target.value }))
                                }
                                placeholder="e.g. 100000"
                                className="w-32 px-2 py-1 text-xs font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171717]"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">
                                Limit Requests
                              </span>
                              <input
                                type="number"
                                step="10"
                                min="0"
                                value={draftQuota.limitRequests}
                                onChange={(e) =>
                                  setDraftQuota((p) => ({ ...p, limitRequests: e.target.value }))
                                }
                                placeholder="e.g. 1000"
                                className="w-28 px-2 py-1 text-xs font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171717]"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => saveBudget(row.model.id)}
                              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 hover:opacity-90"
                            >
                              {t('save')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingModelId(null)}
                              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300"
                            >
                              {t('cancel')}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {filteredRows.length > 12 && (
        <div className="px-5 py-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs bg-[#F9F9F9] dark:bg-[#212121]/50">
          <span className="text-neutral-500 dark:text-neutral-400 tabular-nums">
            Showing {visibleRows.length} of {filteredRows.length} models
          </span>
          <button
            type="button"
            onClick={() => setShowAllRows((v) => !v)}
            className="font-medium text-neutral-700 dark:text-neutral-200 hover:underline"
          >
            {showAllRows ? 'Show Less' : `Show All (${filteredRows.length})`}
          </button>
        </div>
      )}
    </section>
  );
}
