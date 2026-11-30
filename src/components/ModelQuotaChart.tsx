import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, PieChart as PieChartIcon } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '../contexts/AppContext.tsx';
import {
  buildQuotaChartData,
  computeModelsBalanceOverview,
  type QuotaChartDatum,
  type QuotaRingDatum,
} from '../utils/balanceSummary.ts';

type ChartViewMode = 'split' | 'bars' | 'ring';
type QuotaFilterMode = 'all' | 'quota' | 'usage';
type RingMetricMode = 'quota' | 'usage';

const PAGE_SIZE = 8;

function formatCompactNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

function formatUsd(val: number): string {
  if (val > 0 && val < 0.01) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(2)}`;
}

function getRemainingBarColor(percent: number): string {
  if (percent <= 15) return '#DC2626';
  if (percent <= 40) return '#D97706';
  return '#16A34A';
}

interface CustomBarTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: QuotaChartDatum }>;
  tokensUnit: string;
  requestsUnit: string;
  usedLabel: string;
  remainingLabel: string;
  tpmLabel: string;
  resetsLabel: string;
}

function CustomQuotaBarTooltip({
  active,
  payload,
  tokensUnit,
  requestsUnit,
  usedLabel,
  remainingLabel,
  tpmLabel,
  resetsLabel,
}: CustomBarTooltipProps) {
  const item = active ? payload?.[0]?.payload : undefined;
  if (!item) return null;

  return (
    <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#1E1E1E] px-3 py-2.5 shadow-md text-xs text-neutral-800 dark:text-neutral-100 max-w-[260px]">
      <div className="font-semibold truncate">{item.name}</div>
      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
        {item.providerName} · <span className="font-mono">{item.modelId}</span>
      </div>

      <div className="mt-2 pt-2 border-t border-neutral-100 dark:border-neutral-800 space-y-1 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="text-neutral-500 dark:text-neutral-400">{usedLabel}:</span>
          <span>
            {item.usedTokens.toLocaleString()} {tokensUnit} · {item.usedRequests} {requestsUnit}
          </span>
        </div>

        {item.hasExplicitQuota ? (
          <div className="flex items-center justify-between gap-4">
            <span className="text-neutral-500 dark:text-neutral-400">{remainingLabel}:</span>
            <span
              className="font-semibold"
              style={{ color: getRemainingBarColor(item.remainingPercent) }}
            >
              {item.remainingPercent}%
              {item.remainingTokens !== undefined
                ? ` (${formatCompactNum(item.remainingTokens)} ${tokensUnit})`
                : item.remainingUsd !== undefined
                  ? ` (${formatUsd(item.remainingUsd)})`
                  : item.remainingRequests !== undefined
                    ? ` (${item.remainingRequests} ${requestsUnit})`
                    : ''}
            </span>
          </div>
        ) : (
          <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
            {item.usedUsd !== undefined ? formatUsd(item.usedUsd) : 'No quota limit set'}
          </div>
        )}

        {item.source === 'rate-limit-headers' && (
          <div className="text-[11px] text-amber-600 dark:text-amber-400">
            {tpmLabel}
            {item.resetTokens ? ` · ${resetsLabel} ${item.resetTokens}` : ''}
          </div>
        )}
      </div>
    </div>
  );
}

interface CustomRingTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: QuotaRingDatum }>;
  tokensUnit: string;
}

function CustomRingTooltip({ active, payload, tokensUnit }: CustomRingTooltipProps) {
  const item = active ? payload?.[0]?.payload : undefined;
  if (!item) return null;

  return (
    <div className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#1E1E1E] px-3 py-2 shadow-md text-xs text-neutral-800 dark:text-neutral-100">
      <div className="font-semibold">{item.name}</div>
      <div className="mt-1 font-mono tabular-nums text-neutral-600 dark:text-neutral-300">
        {item.tokens > 0
          ? `${item.tokens.toLocaleString()} ${tokensUnit}`
          : `${item.value}%`}
        {item.remainingPercent !== undefined ? ` · ${item.remainingPercent}% left` : ''}
      </div>
    </div>
  );
}

export function ModelQuotaChart({ onNavigateModels }: { onNavigateModels?: () => void }) {
  const { models, usageRecords, liveBalances, settings, t } = useApp();

  const [viewMode, setViewMode] = useState<ChartViewMode>('split');
  const [filterMode, setFilterMode] = useState<QuotaFilterMode>('all');
  const [ringMetric, setRingMetric] = useState<RingMetricMode>('quota');
  const [page, setPage] = useState(0);

  const isDark =
    settings.theme === 'dark' ||
    (typeof document !== 'undefined' && document.documentElement.classList.contains('dark'));
  const gridStroke = isDark ? '#262626' : '#E5E7EB';
  const axisStroke = isDark ? '#A3A3A3' : '#525252';
  const trackFill = isDark ? '#262626' : '#F3F4F6';

  const { rows } = useMemo(
    () => computeModelsBalanceOverview(models, usageRecords, liveBalances),
    [models, usageRecords, liveBalances]
  );

  const chartData = useMemo(() => buildQuotaChartData(rows), [rows]);

  const filteredBars = useMemo(() => {
    if (filterMode === 'quota') {
      return chartData.barItems.filter((item) => item.hasExplicitQuota);
    }
    if (filterMode === 'usage') {
      return chartData.barItems.filter((item) => item.usedTokens > 0 || item.usedRequests > 0);
    }
    return chartData.barItems;
  }, [chartData.barItems, filterMode]);

  const totalPages = Math.max(1, Math.ceil(filteredBars.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pagedBars = filteredBars.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  // Determine active ring dataset based on toggle and availability
  const hasQuotaRing = chartData.ringSummaryItems.length > 0;
  const hasUsageRing = chartData.usageShareItems.length > 0;
  const activeRingKind: RingMetricMode =
    ringMetric === 'usage' && hasUsageRing
      ? 'usage'
      : hasQuotaRing
        ? 'quota'
        : hasUsageRing
          ? 'usage'
          : 'quota';

  const ringDataset =
    activeRingKind === 'usage' ? chartData.usageShareItems : chartData.ringSummaryItems;

  const ringCenterValue =
    activeRingKind === 'usage'
      ? formatCompactNum(chartData.totalTrackedTokens)
      : chartData.avgRemainingPercent !== null
        ? `${chartData.avgRemainingPercent}%`
        : '—';

  const ringCenterSubtitle =
    activeRingKind === 'usage' ? t('tokensUnit') : t('quotaRingCenterLabel');

  const barChartHeight = Math.max(220, pagedBars.length * 40 + 36);

  return (
    <section
      aria-label={t('quotaChartTitle')}
      className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171717] overflow-hidden"
    >
      {/* Header & View Controls */}
      <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
            <PieChartIcon className="h-4 w-4 text-neutral-500 dark:text-neutral-400" />
            <span>{t('quotaChartTitle')}</span>
          </h2>
          <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            {t('quotaChartSubtitle')}
          </p>
        </div>

        {models.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Filter segmented control */}
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-neutral-100 dark:bg-[#2F2F2F]">
              {(
                [
                  ['all', `${t('quotaFilterAll')} (${chartData.barItems.length})`],
                  ['quota', `${t('quotaFilterWithQuota')} (${chartData.quotaModelCount})`],
                  [
                    'usage',
                    `${t('quotaFilterActiveUsage')} (${chartData.barItems.filter((i) => i.usedTokens > 0 || i.usedRequests > 0).length})`,
                  ],
                ] as Array<[QuotaFilterMode, string]>
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setFilterMode(mode);
                    setPage(0);
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    filterMode === mode
                      ? 'bg-white dark:bg-[#212121] text-neutral-900 dark:text-neutral-100 shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Chart view switcher */}
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-neutral-100 dark:bg-[#2F2F2F]">
              {(
                [
                  ['split', t('viewSplit')],
                  ['bars', t('viewProgressBars')],
                  ['ring', t('viewRingChart')],
                ] as Array<[ChartViewMode, string]>
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setViewMode(mode)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    viewMode === mode
                      ? 'bg-white dark:bg-[#212121] text-neutral-900 dark:text-neutral-100 shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Empty state when no models exist */}
      {models.length === 0 ? (
        <div className="p-8 text-center space-y-3">
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            {t('noModelsTitle')}
          </p>
          {onNavigateModels && (
            <button
              type="button"
              onClick={onNavigateModels}
              className="inline-flex items-center px-4 py-2 text-xs font-medium rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 hover:opacity-90 whitespace-nowrap"
            >
              {t('configureModelsCta')}
            </button>
          )}
        </div>
      ) : (
        <div
          className={`grid grid-cols-1 ${
            viewMode === 'split'
              ? 'lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x rtl:lg:divide-x-reverse divide-neutral-200 dark:divide-neutral-800'
              : ''
          }`}
        >
          {/* Progress Bars Panel */}
          {viewMode !== 'ring' && (
            <div className={viewMode === 'split' ? 'lg:col-span-7 p-5' : 'p-5'}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                  {t('progressBarsTitle')}
                </h3>
                <div className="flex items-center gap-3 text-[11px] text-neutral-500 dark:text-neutral-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-[#16A34A]" aria-hidden="true" />
                    <span>{t('remainingSliceLabel')}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-[#D97706]" aria-hidden="true" />
                    <span>{t('usedSliceLabel')}</span>
                  </span>
                </div>
              </div>

              {pagedBars.length === 0 ? (
                <div className="h-48 flex items-center justify-center text-xs text-neutral-500 dark:text-neutral-400 text-center px-4">
                  {t('noQuotaDataHint')}
                </div>
              ) : (
                <>
                  <div style={{ width: '100%', height: barChartHeight }}>
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
                      <BarChart
                        data={pagedBars}
                        layout="vertical"
                        margin={{ top: 4, right: 18, left: 4, bottom: 4 }}
                        barSize={16}
                      >
                        <CartesianGrid
                          stroke={gridStroke}
                          strokeDasharray="3 3"
                          horizontal={false}
                        />
                        <XAxis
                          type="number"
                          domain={[0, 100]}
                          tickFormatter={(v) => `${v}%`}
                          tick={{ fill: axisStroke, fontSize: 11 }}
                          axisLine={{ stroke: gridStroke }}
                          tickLine={false}
                        />
                        <YAxis
                          type="category"
                          dataKey="shortName"
                          width={148}
                          tick={{ fill: axisStroke, fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          cursor={{ fill: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)' }}
                          content={
                            <CustomQuotaBarTooltip
                              tokensUnit={t('tokensUnit')}
                              requestsUnit={t('requestsUnit')}
                              usedLabel={t('usedSliceLabel')}
                              remainingLabel={t('remainingSliceLabel')}
                              tpmLabel={t('tpmWindowLabel')}
                              resetsLabel={t('resetsInLabel')}
                            />
                          }
                        />
                        <Bar
                          dataKey="usedPercent"
                          stackId="quota"
                          radius={[4, 0, 0, 4]}
                          isAnimationActive={false}
                        >
                          {pagedBars.map((entry) => (
                            <Cell
                              key={`used-${entry.id}`}
                              fill={entry.hasExplicitQuota ? '#D97706' : '#3B82F6'}
                            />
                          ))}
                        </Bar>
                        <Bar
                          dataKey="remainingPercent"
                          stackId="quota"
                          radius={[0, 4, 4, 0]}
                          background={{ fill: trackFill, radius: 4 }}
                          isAnimationActive={false}
                        >
                          {pagedBars.map((entry) => (
                            <Cell
                              key={`rem-${entry.id}`}
                              fill={
                                entry.hasExplicitQuota
                                  ? getRemainingBarColor(entry.remainingPercent)
                                  : 'transparent'
                              }
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  {filteredBars.length > PAGE_SIZE && (
                    <div className="mt-3 pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
                      <span>
                        {t('showingRangeLabel')} {safePage * PAGE_SIZE + 1}–
                        {Math.min((safePage + 1) * PAGE_SIZE, filteredBars.length)} {t('ofLabel')}{' '}
                        {filteredBars.length}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPage((p) => Math.max(0, p - 1))}
                          disabled={safePage === 0}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-40 whitespace-nowrap"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                          <span>{t('prevPageLabel')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                          disabled={safePage >= totalPages - 1}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-40 whitespace-nowrap"
                        >
                          <span>{t('nextPageLabel')}</span>
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Ring Chart Panel */}
          {viewMode !== 'bars' && (
            <div className={viewMode === 'split' ? 'lg:col-span-5 p-5 flex flex-col' : 'p-5 flex flex-col'}>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                  {activeRingKind === 'usage' ? t('usageShareTitle') : t('totalRemainingLabel')}
                </h3>
                {hasQuotaRing && hasUsageRing && (
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-neutral-100 dark:bg-[#2F2F2F]">
                    <button
                      type="button"
                      onClick={() => setRingMetric('quota')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                        activeRingKind === 'quota'
                          ? 'bg-white dark:bg-[#212121] text-neutral-900 dark:text-neutral-100 shadow-xs'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      {t('remainingSliceLabel')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRingMetric('usage')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                        activeRingKind === 'usage'
                          ? 'bg-white dark:bg-[#212121] text-neutral-900 dark:text-neutral-100 shadow-xs'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      {t('usedSliceLabel')}
                    </button>
                  </div>
                )}
              </div>

              {ringDataset.length === 0 ? (
                <div className="flex-1 min-h-[220px] flex items-center justify-center text-xs text-neutral-500 dark:text-neutral-400 text-center px-4">
                  {t('noQuotaDataHint')}
                </div>
              ) : (
                <div className="flex-1 flex flex-col justify-between gap-4">
                  <div className="relative h-52 w-full">
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={192}>
                      <PieChart>
                        <Pie
                          data={ringDataset}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius="62%"
                          outerRadius="86%"
                          paddingAngle={2}
                          stroke="none"
                          isAnimationActive={false}
                        >
                          {ringDataset.map((entry) => (
                            <Cell key={entry.id} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip content={<CustomRingTooltip tokensUnit={t('tokensUnit')} />} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                      <span className="text-xl font-bold font-mono tabular-nums text-neutral-900 dark:text-neutral-100">
                        {ringCenterValue}
                      </span>
                      <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        {ringCenterSubtitle}
                      </span>
                    </div>
                  </div>

                  {/* Clean Unboxed Legend */}
                  <div className="border-t border-neutral-100 dark:border-neutral-800 pt-3 space-y-1.5">
                    {ringDataset.map((slice) => (
                      <div
                        key={slice.id}
                        className="flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2.5 w-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: slice.color }}
                            aria-hidden="true"
                          />
                          <span className="truncate text-neutral-700 dark:text-neutral-300">
                            {slice.name}
                          </span>
                        </div>
                        <span className="font-mono tabular-nums text-neutral-900 dark:text-neutral-100 shrink-0">
                          {slice.tokens > 0
                            ? `${slice.tokens.toLocaleString()} ${t('tokensUnit')}`
                            : `${slice.value}%`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
