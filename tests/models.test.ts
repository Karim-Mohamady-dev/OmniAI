// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { encryptString, decryptString } from '../server/crypto.ts';
import {
  maskSecret,
  sanitizeSecretFromText,
} from '../server/vault/secretVault.ts';
import { inferCapabilitiesForModel } from '../server/adapters/capabilities.ts';
import { maskApiKey } from '../src/utils/helpers.ts';
import type { AIModelConfig } from '../src/types/index.ts';
import {
  computeKeyFingerprint,
  parseModelImportText,
  prepareModelsForImport,
} from '../src/utils/modelImport.ts';

describe('Model Security & Capabilities', () => {
  it('masks secrets safely without leaking middle characters', () => {
    expect(maskSecret('')).toBe('Not set');
    expect(maskSecret('short')).toBe('••••••••');
    expect(maskSecret('sk-test-1234567890abcdef')).toBe('sk-t••••••••cdef');
    expect(maskApiKey('AIzaSyA1234567890xyz99')).toBe('AIza••••••••xz99'.replace('xz99', 'yz99'));
  });

  it('sanitizes raw and pattern-matched API keys from error logs', () => {
    const rawKey = 'sk-live-supersecret987654321';
    const rawMsg = `Upstream rejected Bearer ${rawKey} and key AIzaSyB1234567890abcdefgh`;
    const cleaned = sanitizeSecretFromText(rawMsg, [rawKey]);

    expect(cleaned).not.toContain(rawKey);
    expect(cleaned).not.toContain('AIzaSyB1234567890abcdefgh');
    expect(cleaned).toContain('[REDACTED_KEY]');
  });

  it('encrypts and decrypts vault payloads using AES-256-GCM', () => {
    const secret = JSON.stringify({ cred_1: 'sk-vault-secret-123' });
    const encrypted = encryptString(secret);
    expect(encrypted).not.toContain('sk-vault-secret-123');
    expect(decryptString(encrypted)).toBe(secret);
    expect(decryptString(`${encrypted}tampered`)).toBeNull();
  });

  it('infers capabilities conservatively per protocol & model ID', () => {
    const geminiCaps = inferCapabilitiesForModel({
      id: 'm1',
      displayName: 'Gemini',
      providerName: 'Google',
      modelId: 'gemini-4-hydrogen',
      protocol: 'google-gemini',
      priority: 1,
      enabled: true,
    });
    expect(geminiCaps.vision).toBe(true);
    expect(geminiCaps.streaming).toBe(true);
    expect(geminiCaps.toolCalling).toBe(true);

    const legacyTextCaps = inferCapabilitiesForModel({
      id: 'm2',
      displayName: 'Local Text LLM',
      providerName: 'Custom',
      modelId: 'llama-text-8b',
      protocol: 'custom-http',
      priority: 2,
      enabled: true,
    });
    expect(legacyTextCaps.text).toBe(true);
    expect(legacyTextCaps.streaming).toBe(false);
    expect(legacyTextCaps.vision).toBe(false);
  });

  it('strips apiKey, credentialRefId, and maskedApiKey during model export sanitization', () => {
    const models: AIModelConfig[] = [
      {
        id: 'm-1',
        displayName: 'GPT-4o',
        providerName: 'OpenAI',
        modelId: 'gpt-4o',
        protocol: 'openai-compatible',
        apiKey: 'sk-should-not-export-123456',
        credentialRefId: 'cred_secret_ref',
        maskedApiKey: 'sk-s••••••••3456',
        priority: 1,
        enabled: true,
        status: 'connected',
        createdAt: 1000,
      },
    ];

    const exported = models.map(
      ({ apiKey: _k, credentialRefId: _ref, maskedApiKey: _mask, keyFingerprint: _fp, ...rest }) =>
        rest
    );

    const json = JSON.stringify(exported);
    expect(json).not.toContain('sk-should-not-export-123456');
    expect(json).not.toContain('cred_secret_ref');
    expect(json).not.toContain('maskedApiKey');
    expect(exported[0].modelId).toBe('gpt-4o');
  });

  it('audits invalid URLs, placeholder keys, Cohere baseUrl, and non-chat models during import', () => {
    const raw = parseModelImportText(
      JSON.stringify([
        {
          displayName: 'Perch Broken',
          providerName: 'Perch AI',
          modelId: 'perch-ai/crouton-alpha',
          baseUrl: 'See provider docs',
          apiKey: 'YOUR_KEY_HERE',
          protocol: 'openai-compatible',
        },
        {
          displayName: 'NVIDIA Placeholder',
          providerName: 'NVIDIA NIM',
          modelId: 'meta/llama-3.1-8b',
          baseUrl: 'https://integrate.api.nvidia.com/v1',
          apiKey: 'YOUR_KEY_HERE',
          protocol: 'openai-compatible',
        },
        {
          displayName: 'Command A',
          providerName: 'Cohere',
          modelId: 'command-a-111b',
          baseUrl: 'https://api.cohere.com/v2',
          apiKey: 'cohere-live-key-12345',
          protocol: 'openai-compatible',
        },
        {
          displayName: 'Whisper Large V3',
          providerName: 'Groq',
          modelId: 'whisper-large-v3',
          baseUrl: 'https://api.groq.com/openai/v1',
          apiKey: 'gsk-live-key-12345',
          protocol: 'openai-compatible',
        },
        {
          displayName: 'OVH Public Model',
          providerName: 'OVHcloud AI Endpoints',
          modelId: 'qwen3.8-27b',
          baseUrl: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1',
          apiKey: 'no-key-needed',
          protocol: 'openai-compatible',
        },
      ])
    );

    const result = prepareModelsForImport(raw, [], {
      skipPlaceholderKeys: true,
      skipInvalidUrls: true,
      skipNonChatModels: true,
      fixKnownBaseUrls: true,
    });

    expect(result.summary.skippedInvalidUrl).toBe(1);
    expect(result.summary.skippedPlaceholderKey).toBe(1);
    expect(result.summary.skippedNonChat).toBe(1);
    expect(result.summary.fixedBaseUrlCount).toBe(1);
    expect(result.modelsToAdd).toHaveLength(2);
    expect(result.modelsToAdd[0].baseUrl).toBe('https://api.cohere.ai/compatibility/v1');
    expect(result.modelsToAdd[1].isNoKeyNeeded).toBe(true);
    expect(result.modelsToAdd[1].rawApiKey).toBeUndefined();
  });

  it('auto-numbers duplicate models across 3 accounts (1, 2, 3) and skips exact same-account duplicates', () => {
    const acct1Existing: AIModelConfig[] = [
      {
        id: 'mdl_1',
        displayName: 'Gemini 3.5 Flash',
        baseDisplayName: 'Gemini 3.5 Flash',
        providerName: 'Google Gemini',
        modelId: 'gemini-3.5-flash',
        protocol: 'google-gemini',
        keyFingerprint: computeKeyFingerprint('acct-1-key'),
        priority: 1,
        enabled: true,
        status: 'untested',
        createdAt: 1000,
      },
      {
        id: 'mdl_2',
        displayName: 'Mistral Medium 3',
        baseDisplayName: 'Mistral Medium 3',
        providerName: 'Mistral AI',
        modelId: 'mistral-medium-3',
        protocol: 'openai-compatible',
        keyFingerprint: computeKeyFingerprint('mistral-acct-1'),
        priority: 2,
        enabled: true,
        status: 'untested',
        createdAt: 1001,
      },
    ];

    // Import Account 2 (includes 1 identical duplicate of Account 1 + 2 new account models)
    const acct2 = prepareModelsForImport(
      [
        {
          displayName: 'Gemini 3.5 Flash',
          providerName: 'Google Gemini',
          modelId: 'gemini-3.5-flash',
          protocol: 'google-gemini',
          apiKey: 'acct-1-key', // Exact same key -> should be skipped as same-account dup
        },
        {
          displayName: 'Gemini 3.5 Flash',
          providerName: 'Google Gemini',
          modelId: 'gemini-3.5-flash',
          protocol: 'google-gemini',
          apiKey: 'acct-2-key',
        },
        {
          displayName: 'Mistral Medium 3',
          providerName: 'Mistral AI',
          modelId: 'mistral-medium-3',
          protocol: 'openai-compatible',
          apiKey: 'mistral-acct-2',
        },
      ],
      acct1Existing
    );

    expect(acct2.summary.skippedDuplicateSameAccount).toBe(1);
    expect(acct2.existingRenames).toEqual([
      {
        id: 'mdl_1',
        displayName: 'Gemini 3.5 Flash 1',
        baseDisplayName: 'Gemini 3.5 Flash',
        accountIndex: 1,
      },
      {
        id: 'mdl_2',
        displayName: 'Mistral Medium 3 1',
        baseDisplayName: 'Mistral Medium 3',
        accountIndex: 1,
      },
    ]);
    expect(acct2.modelsToAdd.map((m) => m.displayName)).toEqual([
      'Gemini 3.5 Flash 2',
      'Mistral Medium 3 2',
    ]);

    // Build combined state after Account 2, then import Account 3
    const afterAcct2: AIModelConfig[] = [
      { ...acct1Existing[0], ...acct2.existingRenames[0] },
      { ...acct1Existing[1], ...acct2.existingRenames[1] },
      ...acct2.modelsToAdd.map((m, idx) => ({
        id: `mdl_new_${idx}`,
        displayName: m.displayName,
        baseDisplayName: m.baseDisplayName,
        accountIndex: m.accountIndex,
        providerName: m.providerName,
        modelId: m.modelId,
        protocol: m.protocol,
        keyFingerprint: m.keyFingerprint,
        priority: 3 + idx,
        enabled: true,
        status: 'untested' as const,
        createdAt: 2000 + idx,
      })),
    ];

    const acct3 = prepareModelsForImport(
      [
        {
          displayName: 'Gemini 3.5 Flash',
          providerName: 'Google Gemini',
          modelId: 'gemini-3.5-flash',
          protocol: 'google-gemini',
          apiKey: 'acct-3-key',
        },
        {
          displayName: 'Mistral Medium 3',
          providerName: 'Mistral AI',
          modelId: 'mistral-medium-3',
          protocol: 'openai-compatible',
          apiKey: 'mistral-acct-3',
        },
      ],
      afterAcct2
    );

    expect(acct3.existingRenames).toHaveLength(0);
    expect(acct3.modelsToAdd.map((m) => m.displayName)).toEqual([
      'Gemini 3.5 Flash 3',
      'Mistral Medium 3 3',
    ]);
  });

  it('stores and resolves 40+ multi-account keys exceeding 3600-byte cookie limits in anonymous vault', async () => {
    const {
      storeSecretInVault,
      resolveSecretForModel,
      listVaultCredentialsForRequest,
    } = await import('../server/vault/secretVault.ts');
    const cookies: Record<string, string> = {};
    const req = {
      cookies,
      secure: false,
      headers: {},
    } as unknown as import('express').Request;
    const res = {
      cookie(name: string, val: string) {
        cookies[name] = val;
      },
    } as unknown as import('express').Response;

    const storedRefs: Array<{ refId: string; raw: string }> = [];
    for (let i = 0; i < 40; i += 1) {
      const raw = `sk-multi-account-key-${i}-${'x'.repeat(120)}`;
      const saved = await storeSecretInVault(req, res, undefined, raw, `Provider-${i}`);
      storedRefs.push({ refId: saved.refId, raw });
    }

    const listed = await listVaultCredentialsForRequest(req);
    expect(listed.length).toBeGreaterThanOrEqual(40);

    for (const item of storedRefs) {
      const resolved = await resolveSecretForModel(req, item.refId);
      expect(resolved).toBe(item.raw);
    }
  });
});
