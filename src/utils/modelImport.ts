import type { AIModelConfig, ModelProtocol } from '../types/index.ts';

export interface ModelImportOptions {
  skipPlaceholderKeys?: boolean;
  skipInvalidUrls?: boolean;
  skipNonChatModels?: boolean;
  fixKnownBaseUrls?: boolean;
  deduplicateSameAccount?: boolean;
  autoNumberDuplicates?: boolean;
}

export interface PreparedImportModel {
  displayName: string;
  baseDisplayName: string;
  accountIndex?: number;
  providerName: string;
  modelId: string;
  baseUrl?: string;
  rawApiKey?: string;
  keyFingerprint?: string;
  isNoKeyNeeded?: boolean;
  useServerEnvKey: boolean;
  protocol: ModelProtocol;
  enabled: boolean;
  maxContextWindow?: number;
  maxOutputTokens?: number;
  capabilities?: AIModelConfig['capabilities'];
  roleTags?: AIModelConfig['roleTags'];
  customHeaders?: Record<string, string>;
  customConfig?: Record<string, unknown>;
  pricingTier: NonNullable<AIModelConfig['pricingTier']>;
  pricing?: AIModelConfig['pricing'];
  isNonChat: boolean;
}

export interface ExistingModelRename {
  id: string;
  displayName: string;
  baseDisplayName: string;
  accountIndex: number;
}

export interface ModelImportSummary {
  totalRaw: number;
  readyCount: number;
  chatCount: number;
  nonChatCount: number;
  skippedInvalidEntry: number;
  skippedInvalidUrl: number;
  skippedPlaceholderKey: number;
  skippedNonChat: number;
  skippedDuplicateSameAccount: number;
  fixedBaseUrlCount: number;
  numberedCollisionCount: number;
  sampleRenames: Array<{ from: string; to: string }>;
  issues: string[];
}

export interface PreparedImportResult {
  modelsToAdd: PreparedImportModel[];
  existingRenames: ExistingModelRename[];
  summary: ModelImportSummary;
}

const VALID_PROTOCOLS = new Set<ModelProtocol>([
  'google-gemini',
  'openai-compatible',
  'anthropic',
  'custom-http',
]);

const PLACEHOLDER_KEYS = new Set([
  'your_key_here',
  'your-api-key',
  'your_api_key',
  'replace_me',
  'changeme',
  'api_key_here',
  '<api_key>',
  'xxx',
]);

const NO_KEY_VALUES = new Set(['no-key-needed', 'none', 'public']);

const NON_CHAT_REGEX =
  /(embed|bge-|whisper|tts|speech|moderation|prompt-guard|llama-guard|guard-|reward|nvclip|nemotron-parse|robotics|lyria|-image-|-video-|image-edit|rerank|dall-e|imagen|veo|sora)/i;

/**
 * Deterministic one-way fingerprint for distinguishing keys across multiple accounts
 * without ever retaining or exposing plaintext secrets in model metadata.
 */
export function computeKeyFingerprint(secret?: string): string | undefined {
  const trimmed = secret?.trim();
  if (!trimmed) return undefined;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i + 1) * 31);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `fp_${p1}${p2}`;
}

export function isPlaceholderApiKey(key?: string): boolean {
  if (!key) return false;
  const normalized = key.trim().toLowerCase();
  if (!normalized) return false;
  return (
    PLACEHOLDER_KEYS.has(normalized) ||
    normalized.startsWith('your_') ||
    normalized.includes('replace_with_')
  );
}

export function isNoKeyNeeded(key?: string): boolean {
  if (!key) return false;
  return NO_KEY_VALUES.has(key.trim().toLowerCase());
}

export function isValidHttpUrl(rawUrl?: string): boolean {
  if (!rawUrl || !rawUrl.trim()) return true;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeKnownProviderBaseUrl(
  providerName: string,
  baseUrl?: string
): { baseUrl?: string; fixed: boolean; note?: string } {
  const trimmed = baseUrl?.trim();
  if (!trimmed) return { baseUrl: undefined, fixed: false };

  const lower = trimmed.toLowerCase().replace(/\/+$/, '');
  if (lower === 'https://api.cohere.com/v2' || (providerName.toLowerCase().includes('cohere') && lower.endsWith('/v2'))) {
    return {
      baseUrl: 'https://api.cohere.ai/compatibility/v1',
      fixed: true,
      note: 'Cohere /v2 updated to OpenAI-compatible /compatibility/v1',
    };
  }

  return { baseUrl: trimmed, fixed: false };
}

export function isNonChatModelId(modelId: string, displayName?: string): boolean {
  return NON_CHAT_REGEX.test(modelId) || (displayName ? NON_CHAT_REGEX.test(displayName) : false);
}

export function parseModelImportText(rawText: string): Array<Record<string, unknown>> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('The selected file is empty.');
  }
  const parsed = JSON.parse(trimmed) as unknown;
  if (Array.isArray(parsed)) {
    return parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  }
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { models?: unknown }).models)) {
    return (parsed as { models: unknown[] }).models.filter(
      (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')
    );
  }
  throw new Error('Expected a JSON array of model configurations.');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeNameKey(name: string): string {
  return name.trim().toLowerCase();
}

export function prepareModelsForImport(
  rawItems: Array<Partial<AIModelConfig> & Record<string, unknown>>,
  existingModels: AIModelConfig[],
  options: ModelImportOptions = {}
): PreparedImportResult {
  const {
    skipPlaceholderKeys = true,
    skipInvalidUrls = true,
    skipNonChatModels = false,
    fixKnownBaseUrls = true,
    deduplicateSameAccount = true,
    autoNumberDuplicates = true,
  } = options;

  const summary: ModelImportSummary = {
    totalRaw: rawItems.length,
    readyCount: 0,
    chatCount: 0,
    nonChatCount: 0,
    skippedInvalidEntry: 0,
    skippedInvalidUrl: 0,
    skippedPlaceholderKey: 0,
    skippedNonChat: 0,
    skippedDuplicateSameAccount: 0,
    fixedBaseUrlCount: 0,
    numberedCollisionCount: 0,
    sampleRenames: [],
    issues: [],
  };

  const issueSet = new Set<string>();

  // Track active/seen models across existing workspace + current batch
  interface TrackedSlot {
    id?: string;
    providerName: string;
    modelId: string;
    baseUrl?: string;
    keyFingerprint?: string;
    baseDisplayName: string;
    displayName: string;
    accountIndex?: number;
    isExisting: boolean;
  }

  const slots: TrackedSlot[] = existingModels.map((m) => ({
    id: m.id,
    providerName: (m.providerName || 'Custom Provider').trim(),
    modelId: m.modelId.trim(),
    baseUrl: m.baseUrl?.trim(),
    keyFingerprint:
      m.keyFingerprint || (m.apiKey ? computeKeyFingerprint(m.apiKey) : undefined),
    baseDisplayName: (m.baseDisplayName || m.displayName || m.modelId).trim(),
    displayName: (m.displayName || m.modelId).trim(),
    accountIndex: m.accountIndex,
    isExisting: true,
  }));

  const renameMap = new Map<string, ExistingModelRename>();
  const modelsToAdd: PreparedImportModel[] = [];

  for (const rawItem of rawItems) {
    if (!rawItem || typeof rawItem !== 'object') {
      summary.skippedInvalidEntry += 1;
      continue;
    }

    const rawModelId = typeof rawItem.modelId === 'string' ? rawItem.modelId.trim() : '';
    const rawProtocol =
      typeof rawItem.protocol === 'string' && VALID_PROTOCOLS.has(rawItem.protocol as ModelProtocol)
        ? (rawItem.protocol as ModelProtocol)
        : rawItem.baseUrl
          ? 'openai-compatible'
          : undefined;

    if (!rawModelId || !rawProtocol) {
      summary.skippedInvalidEntry += 1;
      continue;
    }

    const providerName =
      typeof rawItem.providerName === 'string' && rawItem.providerName.trim()
        ? rawItem.providerName.trim()
        : 'Custom Provider';
    const rawDisplayName =
      typeof rawItem.displayName === 'string' && rawItem.displayName.trim()
        ? rawItem.displayName.trim()
        : rawModelId;
    const rawBaseUrl = typeof rawItem.baseUrl === 'string' ? rawItem.baseUrl.trim() : undefined;
    const rawKey = typeof rawItem.apiKey === 'string' ? rawItem.apiKey.trim() : undefined;

    if (rawBaseUrl && !isValidHttpUrl(rawBaseUrl)) {
      summary.skippedInvalidUrl += 1;
      issueSet.add(`${providerName}: invalid baseUrl ("${rawBaseUrl}")`);
      if (skipInvalidUrls) continue;
    }

    if (isPlaceholderApiKey(rawKey)) {
      summary.skippedPlaceholderKey += 1;
      issueSet.add(`${providerName}: placeholder key (YOUR_KEY_HERE)`);
      if (skipPlaceholderKeys) continue;
    }

    const noKey = isNoKeyNeeded(rawKey);
    const effectiveRawKey =
      rawKey && !isPlaceholderApiKey(rawKey) && !noKey ? rawKey : undefined;
    const keyFingerprint = computeKeyFingerprint(effectiveRawKey);

    let normalizedBaseUrl = rawBaseUrl;
    if (fixKnownBaseUrls && rawBaseUrl) {
      const fixed = normalizeKnownProviderBaseUrl(providerName, rawBaseUrl);
      if (fixed.fixed) {
        normalizedBaseUrl = fixed.baseUrl;
        summary.fixedBaseUrlCount += 1;
        if (fixed.note) issueSet.add(fixed.note);
      }
    }

    const isNonChat = isNonChatModelId(rawModelId, rawDisplayName);
    if (isNonChat) {
      summary.nonChatCount += 1;
      if (skipNonChatModels) {
        summary.skippedNonChat += 1;
        continue;
      }
    } else {
      summary.chatCount += 1;
    }

    // Deduplicate identical (provider + modelId + keyFingerprint) when same account/file is imported
    if (deduplicateSameAccount) {
      const sameAccountMatch = slots.find((s) => {
        const sameProvModel =
          s.providerName.toLowerCase() === providerName.toLowerCase() &&
          s.modelId.toLowerCase() === rawModelId.toLowerCase();
        if (!sameProvModel) return false;
        // Same key fingerprint OR both have no key (e.g. keyless/template config)
        if (keyFingerprint && s.keyFingerprint) {
          return keyFingerprint === s.keyFingerprint;
        }
        return !keyFingerprint && !s.keyFingerprint;
      });

      if (sameAccountMatch) {
        summary.skippedDuplicateSameAccount += 1;
        continue;
      }
    }

    let finalDisplayName = rawDisplayName;
    let finalAccountIndex: number | undefined;
    const baseName = rawDisplayName;
    const baseKey = normalizeNameKey(baseName);

    if (autoNumberDuplicates) {
      const matchingSlots = slots.filter(
        (s) =>
          normalizeNameKey(s.baseDisplayName) === baseKey ||
          normalizeNameKey(s.displayName) === baseKey
      );

      if (matchingSlots.length > 0) {
        // Ensure any previously unnumbered matching slots get numbered as "1", "2", ...
        const suffixRegex = new RegExp(`^${escapeRegExp(baseName)}\\s+(\\d+)$`, 'i');
        let maxNum = 0;

        for (const slot of matchingSlots) {
          if (typeof slot.accountIndex === 'number' && slot.accountIndex > maxNum) {
            maxNum = slot.accountIndex;
          } else {
            const match = slot.displayName.match(suffixRegex);
            if (match) {
              const num = Number(match[1]);
              if (num > maxNum) maxNum = num;
            }
          }
        }

        for (const slot of matchingSlots) {
          const alreadyNumbered =
            typeof slot.accountIndex === 'number' || suffixRegex.test(slot.displayName);
          if (!alreadyNumbered) {
            const assignedNum = maxNum === 0 ? 1 : maxNum + 1;
            maxNum = assignedNum;
            const prevDisplay = slot.displayName;
            const slotBase = slot.baseDisplayName || baseName;
            const renamed = `${slotBase} ${assignedNum}`;
            slot.displayName = renamed;
            slot.baseDisplayName = slotBase;
            slot.accountIndex = assignedNum;

            if (slot.isExisting && slot.id) {
              renameMap.set(slot.id, {
                id: slot.id,
                displayName: renamed,
                baseDisplayName: baseName,
                accountIndex: assignedNum,
              });
            }
            if (summary.sampleRenames.length < 8) {
              summary.sampleRenames.push({ from: prevDisplay, to: renamed });
            }
            summary.numberedCollisionCount += 1;
          }
        }

        finalAccountIndex = maxNum + 1;
        finalDisplayName = `${baseName} ${finalAccountIndex}`;
        summary.numberedCollisionCount += 1;
        if (summary.sampleRenames.length < 8) {
          summary.sampleRenames.push({ from: rawDisplayName, to: finalDisplayName });
        }
      }
    }

    const prepared: PreparedImportModel = {
      displayName: finalDisplayName,
      baseDisplayName: baseName,
      accountIndex: finalAccountIndex,
      providerName,
      modelId: rawModelId,
      baseUrl: normalizedBaseUrl,
      rawApiKey: effectiveRawKey,
      keyFingerprint,
      isNoKeyNeeded: noKey,
      useServerEnvKey: Boolean(rawItem.useServerEnvKey),
      protocol: rawProtocol,
      enabled: rawItem.enabled ?? true,
      maxContextWindow:
        typeof rawItem.maxContextWindow === 'number' ? rawItem.maxContextWindow : undefined,
      maxOutputTokens:
        typeof rawItem.maxOutputTokens === 'number' ? rawItem.maxOutputTokens : undefined,
      capabilities: rawItem.capabilities as AIModelConfig['capabilities'],
      roleTags: rawItem.roleTags as AIModelConfig['roleTags'],
      customHeaders: rawItem.customHeaders as Record<string, string> | undefined,
      customConfig: rawItem.customConfig as Record<string, unknown> | undefined,
      pricingTier:
        (rawItem.pricingTier as AIModelConfig['pricingTier']) || 'unspecified',
      pricing: rawItem.pricing as AIModelConfig['pricing'],
      isNonChat,
    };

    modelsToAdd.push(prepared);
    slots.push({
      providerName,
      modelId: rawModelId,
      baseUrl: normalizedBaseUrl,
      keyFingerprint,
      baseDisplayName: baseName,
      displayName: finalDisplayName,
      accountIndex: finalAccountIndex,
      isExisting: false,
    });
  }

  summary.readyCount = modelsToAdd.length;
  summary.issues = Array.from(issueSet);

  return {
    modelsToAdd,
    existingRenames: Array.from(renameMap.values()),
    summary,
  };
}
