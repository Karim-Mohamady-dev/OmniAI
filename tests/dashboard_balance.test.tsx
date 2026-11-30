import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIModelConfig, UsageRecord } from '../src/types/index.ts';
import { computeModelsBalanceOverview, buildQuotaChartData } from '../src/utils/balanceSummary.ts';

const testState: { models: AIModelConfig[]; usage: UsageRecord[] } = {
  models: [],
  usage: [],
};

vi.mock('../src/storage/indexedDbStorage.ts', () => ({
  storageAdapter: {
    getModels: vi.fn(async () => [...testState.models]),
    saveModels: vi.fn(async (list: AIModelConfig[]) => {
      testState.models = list;
    }),
    getConversations: vi.fn(async () => []),
    saveConversation: vi.fn(async () => {}),
    deleteConversation: vi.fn(async () => {}),
    getFolders: vi.fn(async () => []),
    saveFolder: vi.fn(async () => {}),
    deleteFolder: vi.fn(async () => {}),
    getProjects: vi.fn(async () => []),
    saveProject: vi.fn(async () => {}),
    deleteProject: vi.fn(async () => {}),
    getSnapshots: vi.fn(async () => []),
    saveSnapshot: vi.fn(async () => {}),
    deleteSnapshot: vi.fn(async () => {}),
    getFallbackHistory: vi.fn(async () => []),
    addFallbackHistory: vi.fn(async () => {}),
    clearFallbackHistory: vi.fn(async () => {}),
    getUsageRecords: vi.fn(async () => [...testState.usage]),
    addUsageRecord: vi.fn(async () => {}),
    clearUsageRecords: vi.fn(async () => {}),
    getSettings: vi.fn(async () => null),
    saveSettings: vi.fn(async () => {}),
    getStorageStats: vi.fn(async () => ({
      usedBytes: 0,
      quotaBytes: 0,
      projectCount: 0,
      conversationCount: 0,
      snapshotCount: 0,
      schemaVersion: 3,
    })),
    exportBackup: vi.fn(async () => ({
      schemaVersion: 3,
      exportedAt: Date.now(),
      models: [],
      conversations: [],
      folders: [],
      projects: [],
      snapshots: [],
      usageRecords: [],
      settings: null,
    })),
    importBackup: vi.fn(async () => ({
      importedProjects: 0,
      importedConversations: 0,
      importedModels: 0,
    })),
    clearAll: vi.fn(async () => {}),
  },
}));

import { AppProvider } from '../src/contexts/AppContext.tsx';
import { ModelBalanceOverview } from '../src/components/ModelBalanceOverview.tsx';
import { ModelQuotaChart } from '../src/components/ModelQuotaChart.tsx';

describe('Dashboard Model Balance & Usage Overview', () => {
  beforeEach(() => {
    const now = Date.now();
    testState.models = [
      {
        id: 'or-1',
        displayName: 'OpenRouter Qwen 1',
        providerName: 'OpenRouter',
        modelId: 'qwen/qwen3-14b',
        baseUrl: 'https://openrouter.ai/api/v1',
        credentialRefId: 'cred_shared_or',
        protocol: 'openai-compatible',
        priority: 1,
        enabled: true,
        status: 'connected',
        createdAt: now,
      },
      {
        id: 'or-2',
        displayName: 'OpenRouter LFM 1',
        providerName: 'OpenRouter',
        modelId: 'liquid/lfm-3-1.7b:free',
        baseUrl: 'https://openrouter.ai/api/v1',
        credentialRefId: 'cred_shared_or',
        protocol: 'openai-compatible',
        priority: 2,
        enabled: true,
        status: 'connected',
        createdAt: now,
      },
      {
        id: 'gem-1',
        displayName: 'Gemini 3.5 Flash Lite',
        providerName: 'Google Gemini',
        modelId: 'gemini-3.5-flash-lite',
        credentialRefId: 'cred_gem',
        protocol: 'google-gemini',
        priority: 3,
        enabled: true,
        status: 'connected',
        quota: {
          limitTokens: 10000,
        },
        createdAt: now,
      },
    ];

    testState.usage = [
      {
        id: 'u1',
        timestamp: now,
        modelConfigId: 'gem-1',
        modelId: 'gemini-3.5-flash-lite',
        displayName: 'Gemini 3.5 Flash Lite',
        providerName: 'Google Gemini',
        context: 'chat',
        inputTokens: 1500,
        outputTokens: 500,
        totalTokens: 2000,
        tokenSource: 'provider-reported',
        costStatus: 'unavailable',
      },
      {
        id: 'u2',
        timestamp: now,
        modelConfigId: 'or-1',
        modelId: 'qwen/qwen3-14b',
        displayName: 'OpenRouter Qwen 1',
        providerName: 'OpenRouter',
        context: 'studio',
        totalTokens: 500,
        tokenSource: 'provider-reported',
        estimatedCostUsd: 0.001,
        costStatus: 'calculated',
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/ai/balances')) {
          return {
            ok: true,
            json: async () => ({
              fetchedAt: Date.now(),
              balances: {
                'or-1': {
                  source: 'provider-api',
                  fetchedAt: Date.now(),
                  currency: 'USD',
                  limitUsd: 50,
                  usedUsd: 0.05,
                  remainingUsd: 49.95,
                  limitRequests: 50,
                  usedRequests: 2,
                  remainingRequests: 48,
                },
                'or-2': {
                  source: 'provider-api',
                  fetchedAt: Date.now(),
                  currency: 'USD',
                  limitUsd: 50,
                  usedUsd: 0.05,
                  remainingUsd: 49.95,
                  limitRequests: 50,
                  usedRequests: 2,
                  remainingRequests: 48,
                },
              },
            }),
          } as Response;
        }
        return {
          ok: true,
          json: async () => ({
            serverGeminiConfigured: false,
            configured: false,
            connected: false,
            models: [],
          }),
        } as Response;
      })
    );
  });

  it('deduplicates shared account balances and calculates used vs remaining accurately', () => {
    const { rows, totals } = computeModelsBalanceOverview(
      testState.models,
      testState.usage,
      {
        'or-1': {
          source: 'provider-api',
          fetchedAt: Date.now(),
          limitUsd: 50,
          usedUsd: 0.05,
          remainingUsd: 49.95,
          limitRequests: 50,
          usedRequests: 2,
          remainingRequests: 48,
        },
        'or-2': {
          source: 'provider-api',
          fetchedAt: Date.now(),
          limitUsd: 50,
          usedUsd: 0.05,
          remainingUsd: 49.95,
          limitRequests: 50,
          usedRequests: 2,
          remainingRequests: 48,
        },
      }
    );

    // Total used across local workspace records
    expect(totals.totalUsedTokens).toBe(2500);
    // Shared OpenRouter account key must be counted once ($49.95), NOT $99.90
    expect(totals.totalRemainingUsd).toBeCloseTo(49.95, 4);
    expect(totals.totalRemainingRequests).toBe(48);
    expect(totals.uniqueAccountsCount).toBe(2);

    // Gemini local budget: 10,000 limit - 2,000 used = 8,000 remaining
    const gemRow = rows.find((r) => r.model.id === 'gem-1')!;
    expect(gemRow.usedTokens).toBe(2000);
    expect(gemRow.remainingTokens).toBe(8000);
    expect(gemRow.remainingPercent).toBe(80);
  });

  it('renders Models Balance & Usage overview and saves custom inline budget limits', async () => {
    render(
      <AppProvider>
        <ModelBalanceOverview />
      </AppProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Models Balance & Usage')).toBeTruthy();
      expect(screen.getByText('2,500 tokens')).toBeTruthy();
    });

    await waitFor(() => {
      expect(screen.getByText('$49.95')).toBeTruthy();
      expect(screen.getByText(/8,000\s*\/\s*10,000/)).toBeTruthy();
    });

    // Open inline budget editor on Gemini and update token limit
    const setLimitButtons = screen.getAllByRole('button', { name: /Set Limit/i });
    fireEvent.click(setLimitButtons[2]);

    const tokenInput = screen.getByPlaceholderText('e.g. 100000') as HTMLInputElement;
    fireEvent.change(tokenInput, { target: { value: '20000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.getByText(/18,000\s*\/\s*20,000/)).toBeTruthy();
    });
  });

  it('extracts TPM reset headers and preserves workspace token usage for rate-limit-headers models', async () => {
    const { extractRateLimitFromHeaders } = await import('../server/adapters/balanceFetcher.ts');
    const headers = new Headers({
      'x-ratelimit-limit-tokens': '8000',
      'x-ratelimit-remaining-tokens': '7986',
      'x-ratelimit-reset-tokens': '105ms',
      'x-ratelimit-limit-requests': '30',
      'x-ratelimit-remaining-requests': '29',
      'x-ratelimit-reset-requests': '2s',
    });
    const parsed = extractRateLimitFromHeaders(headers);
    expect(parsed?.limitTokens).toBe(8000);
    expect(parsed?.remainingTokens).toBe(7986);
    expect(parsed?.resetTokens).toBe('105ms');
    expect(parsed?.resetRequests).toBe('2s');

    const { rows } = computeModelsBalanceOverview(
      [testState.models[2]],
      testState.usage,
      {
        'gem-1': parsed!,
      }
    );
    // Cumulative local session usage (2000) is preserved instead of being overwritten by 14-token probe diff
    expect(rows[0].usedTokens).toBe(2000);
    expect(rows[0].remainingTokens).toBe(7986);
    expect(rows[0].resetTokens).toBe('105ms');
  });

  it('builds accurate Recharts bar and ring series and renders ModelQuotaChart switchers', async () => {
    const { rows } = computeModelsBalanceOverview(
      testState.models,
      testState.usage,
      {
        'or-1': {
          source: 'provider-api',
          fetchedAt: Date.now(),
          limitUsd: 50,
          usedUsd: 0.05,
          remainingUsd: 49.95,
          limitRequests: 50,
          usedRequests: 2,
          remainingRequests: 48,
        },
      }
    );

    const chart = buildQuotaChartData(rows);
    expect(chart.barItems).toHaveLength(3);
    expect(chart.quotaModelCount).toBe(2);
    expect(chart.avgRemainingPercent).toBe(90); // (100% OpenRouter + 80% Gemini) / 2
    expect(chart.ringSummaryItems.map((i) => i.tokens)).toEqual([8000, 2000]);
    expect(chart.usageShareItems.map((i) => i.tokens)).toEqual([2000, 500]);

    render(
      <AppProvider>
        <ModelQuotaChart />
      </AppProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Token Quota & Usage Visualization')).toBeTruthy();
      expect(screen.getByText('Model Quota Progress')).toBeTruthy();
      expect(screen.getByText('80%')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Progress Bars' }));
    expect(screen.queryByText('Avg Remaining')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Ring Chart' }));
    expect(screen.queryByText('Model Quota Progress')).toBeNull();
    expect(screen.getByText('Remaining Quota')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Both Views' }));
    expect(screen.getByText('Model Quota Progress')).toBeTruthy();
    expect(screen.getByText('Remaining Quota')).toBeTruthy();
  });
});
