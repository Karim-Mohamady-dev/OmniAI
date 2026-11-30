import { validateExternalModelUrl } from '../middleware/security.ts';
import type { LiveProviderBalanceInfo, ServerModelConfig } from '../types.ts';

function parseHeaderInt(val: string | null): number | undefined {
  if (!val) return undefined;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function extractRateLimitFromHeaders(headers: Headers): LiveProviderBalanceInfo | undefined {
  const limitReq = parseHeaderInt(headers.get('x-ratelimit-limit-requests'));
  const remReq = parseHeaderInt(headers.get('x-ratelimit-remaining-requests'));
  const limitTok = parseHeaderInt(headers.get('x-ratelimit-limit-tokens'));
  const remTok = parseHeaderInt(headers.get('x-ratelimit-remaining-tokens'));
  const resetTokens = headers.get('x-ratelimit-reset-tokens')?.trim() || undefined;
  const resetRequests = headers.get('x-ratelimit-reset-requests')?.trim() || undefined;

  if (
    limitReq === undefined &&
    remReq === undefined &&
    limitTok === undefined &&
    remTok === undefined
  ) {
    return undefined;
  }

  return {
    source: 'rate-limit-headers',
    fetchedAt: Date.now(),
    limitRequests: limitReq,
    remainingRequests: remReq,
    usedRequests:
      limitReq !== undefined && remReq !== undefined ? Math.max(0, limitReq - remReq) : undefined,
    limitTokens: limitTok,
    remainingTokens: remTok,
    usedTokens:
      limitTok !== undefined && remTok !== undefined ? Math.max(0, limitTok - remTok) : undefined,
    ...(resetTokens ? { resetTokens } : {}),
    ...(resetRequests ? { resetRequests } : {}),
  };
}

async function fetchJsonWithTimeout(url: string, apiKey: string, timeoutMs = 8000): Promise<unknown> {
  const urlCheck = validateExternalModelUrl(url);
  if (!urlCheck.valid) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function querySingleAccountBalance(
  model: ServerModelConfig
): Promise<LiveProviderBalanceInfo | null> {
  const key = model.apiKey?.trim();
  if (!key) return null;

  const baseLower = (model.baseUrl || '').toLowerCase();
  const provLower = (model.providerName || '').toLowerCase();
  const now = Date.now();

  // 1. OpenRouter (/api/v1/auth/key)
  if (baseLower.includes('openrouter.ai') || provLower.includes('openrouter')) {
    const payload = (await fetchJsonWithTimeout(
      'https://openrouter.ai/api/v1/auth/key',
      key
    )) as {
      data?: {
        limit?: number | null;
        limit_remaining?: number | null;
        usage?: number | null;
        is_free_tier?: boolean;
        free_model_daily_requests?: {
          used?: number;
          limit?: number;
          remaining?: number;
        };
      };
    } | null;

    if (payload?.data) {
      const d = payload.data;
      const limitUsd = typeof d.limit === 'number' ? d.limit : undefined;
      const remainingUsd = typeof d.limit_remaining === 'number' ? d.limit_remaining : undefined;
      const usedUsd = typeof d.usage === 'number' ? d.usage : undefined;
      const freeReqs = d.free_model_daily_requests;
      return {
        source: 'provider-api',
        fetchedAt: now,
        currency: 'USD',
        limitUsd,
        usedUsd,
        remainingUsd,
        limitRequests: typeof freeReqs?.limit === 'number' ? freeReqs.limit : undefined,
        usedRequests: typeof freeReqs?.used === 'number' ? freeReqs.used : undefined,
        remainingRequests: typeof freeReqs?.remaining === 'number' ? freeReqs.remaining : undefined,
        note: d.is_free_tier ? 'Free tier account' : undefined,
      };
    }
    return null;
  }

  // 2. DeepSeek (/user/balance)
  if (baseLower.includes('api.deepseek.com') || provLower === 'deepseek') {
    const payload = (await fetchJsonWithTimeout(
      'https://api.deepseek.com/user/balance',
      key
    )) as {
      balance_infos?: Array<{
        currency?: string;
        total_balance?: string;
      }>;
    } | null;

    const info = payload?.balance_infos?.[0];
    if (info && info.total_balance !== undefined) {
      const remainingUsd = Number(info.total_balance);
      if (Number.isFinite(remainingUsd)) {
        return {
          source: 'provider-api',
          fetchedAt: now,
          currency: info.currency || 'USD',
          remainingUsd,
        };
      }
    }
    return null;
  }

  // 3. Kilo Code (/api/profile/balance)
  if (baseLower.includes('api.kilo.ai') || provLower.includes('kilo')) {
    const payload = (await fetchJsonWithTimeout(
      'https://api.kilo.ai/api/profile/balance',
      key
    )) as { balance?: number; isDepleted?: boolean } | null;

    if (payload && typeof payload.balance === 'number') {
      return {
        source: 'provider-api',
        fetchedAt: now,
        currency: 'USD',
        remainingUsd: payload.balance,
        note: payload.isDepleted ? 'Depleted balance (free models still work)' : undefined,
      };
    }
    return null;
  }

  // 4. SiliconFlow (/v1/user/info)
  if (baseLower.includes('api.siliconflow.cn') || provLower.includes('siliconflow')) {
    const payload = (await fetchJsonWithTimeout(
      'https://api.siliconflow.cn/v1/user/info',
      key
    )) as {
      data?: { totalBalance?: string | number; balance?: string | number };
    } | null;

    const rawBal = payload?.data?.totalBalance ?? payload?.data?.balance;
    if (rawBal !== undefined) {
      const remainingUsd = Number(rawBal);
      if (Number.isFinite(remainingUsd)) {
        return {
          source: 'provider-api',
          fetchedAt: now,
          currency: 'USD',
          remainingUsd,
        };
      }
    }
    return null;
  }

  return null;
}

/**
 * Fetches live account balances from supported AI providers, deduplicating HTTP
 * lookups across models that share the same provider endpoint and API key.
 */
export async function fetchBalancesForModels(
  models: ServerModelConfig[]
): Promise<Record<string, LiveProviderBalanceInfo>> {
  const results: Record<string, LiveProviderBalanceInfo> = {};
  const inflightByAccount = new Map<string, Promise<LiveProviderBalanceInfo | null>>();

  await Promise.all(
    models.map(async (model) => {
      if (!model.apiKey?.trim()) return;
      const acctKey = `${(model.baseUrl || model.providerName).toLowerCase()}::${model.credentialRefId || model.apiKey.trim()}`;
      let pending = inflightByAccount.get(acctKey);
      if (!pending) {
        pending = querySingleAccountBalance(model);
        inflightByAccount.set(acctKey, pending);
      }
      const info = await pending;
      if (info) {
        results[model.id] = info;
      }
    })
  );

  return results;
}
