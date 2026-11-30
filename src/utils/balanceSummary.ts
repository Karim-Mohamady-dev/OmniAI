import type {
  AIModelConfig,
  LiveProviderBalanceInfo,
  UsageRecord,
} from '../types/index.ts';

export interface ComputedModelBalanceRow {
  model: AIModelConfig;
  accountGroupKey: string;
  isSharedAccount: boolean;
  usedTokens: number;
  usedRequests: number;
  usedUsd?: number;
  limitUsd?: number;
  remainingUsd?: number;
  limitTokens?: number;
  remainingTokens?: number;
  limitRequests?: number;
  remainingRequests?: number;
  remainingPercent?: number;
  source: 'provider-api' | 'rate-limit-headers' | 'local-budget' | 'usage-only';
  resetTokens?: string;
  resetRequests?: string;
  note?: string;
}

export interface AggregatedBalanceTotals {
  totalUsedTokens: number;
  totalUsedRequests: number;
  totalUsedUsd: number;
  hasAnyUsedUsd: boolean;
  totalRemainingUsd: number;
  hasAnyRemainingUsd: boolean;
  totalLimitUsd: number;
  totalRemainingTokens: number;
  hasAnyRemainingTokens: boolean;
  totalRemainingRequests: number;
  hasAnyRemainingRequests: boolean;
  modelsWithRemainingInfo: number;
  uniqueAccountsCount: number;
}

export function getAccountGroupKey(model: AIModelConfig): string {
  const base = (model.baseUrl || model.providerName || model.protocol).trim().toLowerCase();
  const keyIdentity = model.useServerEnvKey
    ? 'server_env'
    : model.credentialRefId || model.keyFingerprint || model.id;
  return `${base}::${keyIdentity}`;
}

export function computeModelsBalanceOverview(
  models: AIModelConfig[],
  usageRecords: UsageRecord[],
  liveBalances: Record<string, LiveProviderBalanceInfo> = {}
): {
  rows: ComputedModelBalanceRow[];
  totals: AggregatedBalanceTotals;
} {
  // Group usage records per model ID
  const usageByModelId = new Map<
    string,
    { tokens: number; requests: number; costUsd: number; hasCost: boolean }
  >();

  for (const r of usageRecords) {
    const tokens = r.totalTokens ?? (r.inputTokens ?? 0) + (r.outputTokens ?? 0);
    const cur = usageByModelId.get(r.modelConfigId) || {
      tokens: 0,
      requests: 0,
      costUsd: 0,
      hasCost: false,
    };
    cur.tokens += tokens;
    cur.requests += 1;
    if (typeof r.estimatedCostUsd === 'number') {
      cur.costUsd += r.estimatedCostUsd;
      cur.hasCost = true;
    }
    usageByModelId.set(r.modelConfigId, cur);
  }

  // Count how many models share the same account key
  const accountMemberCount = new Map<string, number>();
  for (const m of models) {
    const gk = getAccountGroupKey(m);
    accountMemberCount.set(gk, (accountMemberCount.get(gk) || 0) + 1);
  }

  const sorted = [...models].sort((a, b) => a.priority - b.priority);
  const rows: ComputedModelBalanceRow[] = [];

  for (const m of sorted) {
    const accountGroupKey = getAccountGroupKey(m);
    const isSharedAccount = (accountMemberCount.get(accountGroupKey) || 1) > 1;
    const local = usageByModelId.get(m.id);
    const live = liveBalances[m.id];

    const usedTokens =
      live?.source === 'rate-limit-headers'
        ? (local?.tokens ?? live?.usedTokens ?? 0)
        : (live?.usedTokens ?? local?.tokens ?? 0);
    const recordedCalls = Math.max(
      local?.requests ?? 0,
      (m.successCount ?? 0) + (m.failureCount ?? 0)
    );
    const usedRequests =
      live?.source === 'rate-limit-headers'
        ? (recordedCalls || live?.usedRequests || 0)
        : (live?.usedRequests ?? recordedCalls);

    const usedUsd =
      live?.usedUsd !== undefined
        ? live.usedUsd
        : local?.hasCost
          ? local.costUsd
          : undefined;

    // Combine live provider limits/remaining with user-configured budget fallback
    const limitUsd = live?.limitUsd ?? m.quota?.limitUsd;
    let remainingUsd = live?.remainingUsd;
    if (remainingUsd === undefined && limitUsd !== undefined) {
      remainingUsd = Math.max(0, limitUsd - (usedUsd ?? 0));
    }

    const limitTokens = live?.limitTokens ?? m.quota?.limitTokens;
    let remainingTokens = live?.remainingTokens;
    if (remainingTokens === undefined && limitTokens !== undefined) {
      remainingTokens = Math.max(0, limitTokens - usedTokens);
    }

    const limitRequests = live?.limitRequests ?? m.quota?.limitRequests;
    let remainingRequests = live?.remainingRequests;
    if (remainingRequests === undefined && limitRequests !== undefined) {
      remainingRequests = Math.max(0, limitRequests - usedRequests);
    }

    const hasBudget =
      m.quota?.limitUsd !== undefined ||
      m.quota?.limitTokens !== undefined ||
      m.quota?.limitRequests !== undefined;

    const source: ComputedModelBalanceRow['source'] = live
      ? live.source
      : hasBudget
        ? 'local-budget'
        : 'usage-only';

    let remainingPercent: number | undefined;
    if (limitUsd !== undefined && limitUsd > 0 && remainingUsd !== undefined) {
      remainingPercent = Math.min(100, Math.max(0, Math.round((remainingUsd / limitUsd) * 100)));
    } else if (limitRequests !== undefined && limitRequests > 0 && remainingRequests !== undefined) {
      remainingPercent = Math.min(
        100,
        Math.max(0, Math.round((remainingRequests / limitRequests) * 100))
      );
    } else if (limitTokens !== undefined && limitTokens > 0 && remainingTokens !== undefined) {
      remainingPercent = Math.min(
        100,
        Math.max(0, Math.round((remainingTokens / limitTokens) * 100))
      );
    }

    rows.push({
      model: m,
      accountGroupKey,
      isSharedAccount,
      usedTokens,
      usedRequests,
      usedUsd,
      limitUsd,
      remainingUsd,
      limitTokens,
      remainingTokens,
      limitRequests,
      remainingRequests,
      remainingPercent,
      source,
      resetTokens: live?.resetTokens,
      resetRequests: live?.resetRequests,
      note: live?.note,
    });
  }

  // Deduplicate account-level provider balances when computing grand totals so shared keys aren't multiplied
  let totalUsedTokens = 0;
  let totalUsedRequests = 0;
  let totalUsedUsd = 0;
  let hasAnyUsedUsd = false;
  let totalRemainingUsd = 0;
  let hasAnyRemainingUsd = false;
  let totalLimitUsd = 0;
  let totalRemainingTokens = 0;
  let hasAnyRemainingTokens = false;
  let totalRemainingRequests = 0;
  let hasAnyRemainingRequests = false;
  let modelsWithRemainingInfo = 0;

  const countedUsdAccounts = new Set<string>();
  const countedReqAccounts = new Set<string>();
  const countedTokAccounts = new Set<string>();
  const countedProviderUsdAccounts = new Set<string>();

  for (const row of rows) {
    // Local usage counts per model
    const local = usageByModelId.get(row.model.id);
    totalUsedTokens += local?.tokens ?? 0;
    totalUsedRequests += Math.max(
      local?.requests ?? 0,
      (row.model.successCount ?? 0) + (row.model.failureCount ?? 0)
    );

    if (row.source === 'provider-api' && row.usedUsd !== undefined) {
      if (!countedProviderUsdAccounts.has(row.accountGroupKey)) {
        countedProviderUsdAccounts.add(row.accountGroupKey);
        totalUsedUsd += row.usedUsd;
        hasAnyUsedUsd = true;
      }
    } else if (local?.hasCost) {
      totalUsedUsd += local.costUsd;
      hasAnyUsedUsd = true;
    }

    if (
      row.remainingUsd !== undefined ||
      row.remainingTokens !== undefined ||
      row.remainingRequests !== undefined
    ) {
      modelsWithRemainingInfo += 1;
    }

    if (row.remainingUsd !== undefined) {
      const dedupeKey =
        row.source === 'provider-api' ? row.accountGroupKey : row.model.id;
      if (!countedUsdAccounts.has(dedupeKey)) {
        countedUsdAccounts.add(dedupeKey);
        totalRemainingUsd += row.remainingUsd;
        totalLimitUsd += row.limitUsd ?? row.remainingUsd;
        hasAnyRemainingUsd = true;
      }
    }

    if (row.remainingTokens !== undefined) {
      const dedupeKey =
        row.source === 'rate-limit-headers' ? row.accountGroupKey : row.model.id;
      if (!countedTokAccounts.has(dedupeKey)) {
        countedTokAccounts.add(dedupeKey);
        totalRemainingTokens += row.remainingTokens;
        hasAnyRemainingTokens = true;
      }
    }

    if (row.remainingRequests !== undefined) {
      const dedupeKey =
        row.source === 'provider-api' || row.source === 'rate-limit-headers'
          ? row.accountGroupKey
          : row.model.id;
      if (!countedReqAccounts.has(dedupeKey)) {
        countedReqAccounts.add(dedupeKey);
        totalRemainingRequests += row.remainingRequests;
        hasAnyRemainingRequests = true;
      }
    }
  }

  return {
    rows,
    totals: {
      totalUsedTokens,
      totalUsedRequests,
      totalUsedUsd,
      hasAnyUsedUsd,
      totalRemainingUsd,
      hasAnyRemainingUsd,
      totalLimitUsd,
      totalRemainingTokens,
      hasAnyRemainingTokens,
      totalRemainingRequests,
      hasAnyRemainingRequests,
      modelsWithRemainingInfo,
      uniqueAccountsCount: accountMemberCount.size,
    },
  };
}

export interface QuotaChartDatum {
  id: string;
  name: string;
  shortName: string;
  providerName: string;
  modelId: string;
  source: ComputedModelBalanceRow['source'];
  usedTokens: number;
  usedRequests: number;
  usedUsd?: number;
  limitTokens?: number;
  remainingTokens?: number;
  limitUsd?: number;
  remainingUsd?: number;
  limitRequests?: number;
  remainingRequests?: number;
  remainingPercent: number;
  usedPercent: number;
  hasExplicitQuota: boolean;
  resetTokens?: string;
}

export interface QuotaRingDatum {
  id: string;
  name: string;
  value: number;
  tokens: number;
  remainingPercent?: number;
  color: string;
  kind: 'remaining' | 'used' | 'model-share';
}

function truncateChartLabel(label: string, maxLen = 22): string {
  const clean = label.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export function buildQuotaChartData(rows: ComputedModelBalanceRow[]): {
  barItems: QuotaChartDatum[];
  ringSummaryItems: QuotaRingDatum[];
  usageShareItems: QuotaRingDatum[];
  avgRemainingPercent: number | null;
  quotaModelCount: number;
  totalTrackedTokens: number;
} {
  const maxUsedTokens = Math.max(
    1,
    ...rows.map((r) => r.usedTokens || 0)
  );

  const barItems: QuotaChartDatum[] = rows.map((row) => {
    const hasExplicitQuota = row.remainingPercent !== undefined;
    let remainingPercent = 0;
    let usedPercent = 0;

    if (hasExplicitQuota && row.remainingPercent !== undefined) {
      remainingPercent = Math.min(100, Math.max(0, row.remainingPercent));
      usedPercent = Math.max(0, 100 - remainingPercent);
    } else if (row.usedTokens > 0) {
      // Express relative usage out of peer peak so active unbounded models remain visible on progress scale
      usedPercent = Math.min(100, Math.max(4, Math.round((row.usedTokens / maxUsedTokens) * 100)));
      remainingPercent = 0;
    }

    return {
      id: row.model.id,
      name: row.model.displayName,
      shortName: truncateChartLabel(row.model.displayName, 22),
      providerName: row.model.providerName,
      modelId: row.model.modelId,
      source: row.source,
      usedTokens: row.usedTokens,
      usedRequests: row.usedRequests,
      usedUsd: row.usedUsd,
      limitTokens: row.limitTokens,
      remainingTokens: row.remainingTokens,
      limitUsd: row.limitUsd,
      remainingUsd: row.remainingUsd,
      limitRequests: row.limitRequests,
      remainingRequests: row.remainingRequests,
      remainingPercent,
      usedPercent,
      hasExplicitQuota,
      resetTokens: row.resetTokens,
    };
  });

  // Prioritize models that have explicit quota or recorded usage first
  barItems.sort((a, b) => {
    const scoreA = (a.hasExplicitQuota ? 2 : 0) + (a.usedTokens > 0 || a.usedRequests > 0 ? 1 : 0);
    const scoreB = (b.hasExplicitQuota ? 2 : 0) + (b.usedTokens > 0 || b.usedRequests > 0 ? 1 : 0);
    if (scoreA !== scoreB) return scoreB - scoreA;
    if (b.usedTokens !== a.usedTokens) return b.usedTokens - a.usedTokens;
    return a.remainingPercent - b.remainingPercent;
  });

  const quotaRows = barItems.filter((item) => item.hasExplicitQuota);
  const avgRemainingPercent =
    quotaRows.length > 0
      ? Math.round(
          quotaRows.reduce((acc, item) => acc + item.remainingPercent, 0) / quotaRows.length
        )
      : null;

  // Token-backed quota totals (deduplicate shared rate-limit-header accounts so ring isn't inflated)
  const seenQuotaTokenAccounts = new Set<string>();
  let totalQuotaRemainingTok = 0;
  let totalQuotaUsedTok = 0;
  for (const row of rows) {
    if (row.limitTokens !== undefined && row.remainingTokens !== undefined) {
      const key = row.source === 'rate-limit-headers' ? row.accountGroupKey : row.model.id;
      if (!seenQuotaTokenAccounts.has(key)) {
        seenQuotaTokenAccounts.add(key);
        totalQuotaRemainingTok += Math.max(0, row.remainingTokens);
        const usedWithinLimit = Math.max(0, row.limitTokens - row.remainingTokens);
        totalQuotaUsedTok += usedWithinLimit;
      }
    }
  }

  const ringSummaryItems: QuotaRingDatum[] = [];
  if (totalQuotaRemainingTok + totalQuotaUsedTok > 0) {
    if (totalQuotaRemainingTok > 0) {
      ringSummaryItems.push({
        id: 'remaining-tokens',
        name: 'Remaining Quota',
        value: totalQuotaRemainingTok,
        tokens: totalQuotaRemainingTok,
        color: '#16A34A',
        kind: 'remaining',
      });
    }
    if (totalQuotaUsedTok > 0) {
      ringSummaryItems.push({
        id: 'used-tokens',
        name: 'Consumed Quota',
        value: totalQuotaUsedTok,
        tokens: totalQuotaUsedTok,
        color: '#D97706',
        kind: 'used',
      });
    }
  } else if (avgRemainingPercent !== null) {
    ringSummaryItems.push(
      {
        id: 'avg-remaining',
        name: 'Remaining %',
        value: avgRemainingPercent,
        tokens: 0,
        color: '#16A34A',
        kind: 'remaining',
      },
      {
        id: 'avg-used',
        name: 'Used %',
        value: Math.max(0, 100 - avgRemainingPercent),
        tokens: 0,
        color: '#D97706',
        kind: 'used',
      }
    );
  }

  const RING_PALETTE = [
    '#16A34A',
    '#2563EB',
    '#D97706',
    '#0D9488',
    '#7C3AED',
    '#DC2626',
    '#475569',
  ];

  const activeUsageRows = barItems.filter((item) => item.usedTokens > 0);
  const totalTrackedTokens = activeUsageRows.reduce((acc, item) => acc + item.usedTokens, 0);
  const topUsage = activeUsageRows.slice(0, 6);
  const overflowUsageTokens = activeUsageRows
    .slice(6)
    .reduce((acc, item) => acc + item.usedTokens, 0);

  const usageShareItems: QuotaRingDatum[] = topUsage.map((item, idx) => ({
    id: item.id,
    name: item.name,
    value: item.usedTokens,
    tokens: item.usedTokens,
    remainingPercent: item.hasExplicitQuota ? item.remainingPercent : undefined,
    color: RING_PALETTE[idx % RING_PALETTE.length],
    kind: 'model-share',
  }));

  if (overflowUsageTokens > 0) {
    usageShareItems.push({
      id: 'other-models',
      name: `Other (${activeUsageRows.length - 6})`,
      value: overflowUsageTokens,
      tokens: overflowUsageTokens,
      color: '#64748B',
      kind: 'model-share',
    });
  }

  return {
    barItems,
    ringSummaryItems,
    usageShareItems,
    avgRemainingPercent,
    quotaModelCount: quotaRows.length,
    totalTrackedTokens,
  };
}

