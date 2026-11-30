import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  History,
  Info,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { ModelCard } from '../components/ModelCard.tsx';
import { ModelFormModal } from '../components/ModelFormModal.tsx';
import { useApp } from '../contexts/AppContext.tsx';
import type { AIModelConfig } from '../types/index.ts';
import { formatRelativeTime } from '../utils/helpers.ts';
import {
  parseModelImportText,
  prepareModelsForImport,
  type ModelImportOptions,
} from '../utils/modelImport.ts';

export function ModelsPage() {
  const {
    models,
    addModel,
    updateModel,
    deleteModel,
    duplicateModel,
    bulkSetModelsEnabled,
    exportModelsConfig,
    importModelsConfig,
    reorderModels,
    testModel,
    testingModelIds,
    hasLegacyInlineKeys,
    migrateKeysToVault,
    fallbackHistory,
    clearFallbackHistory,
    pushToast,
    t,
  } = useApp();

  const [modalOpen, setModalOpen] = useState(false);
  const [editingModel, setEditingModel] = useState<AIModelConfig | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AIModelConfig | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragTargetId, setDragTargetId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showHistory, setShowHistory] = useState(false);
  const [pendingImportItems, setPendingImportItems] = useState<Array<Record<string, unknown>> | null>(
    null
  );
  const [pendingFileName, setPendingFileName] = useState('');
  const [importingBusy, setImportingBusy] = useState(false);
  const [importOptions, setImportOptions] = useState<Required<ModelImportOptions>>({
    skipPlaceholderKeys: true,
    skipInvalidUrls: true,
    skipNonChatModels: true,
    fixKnownBaseUrls: true,
    deduplicateSameAccount: true,
    autoNumberDuplicates: true,
  });
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const handler = () => {
      setEditingModel(null);
      setModalOpen(true);
    };
    window.addEventListener('omniai:open-add-model', handler);
    return () => window.removeEventListener('omniai:open-add-model', handler);
  }, []);

  const sortedModels = [...models].sort((a, b) => a.priority - b.priority);

  const handleSaveModel = async (data: Omit<AIModelConfig, 'id' | 'createdAt' | 'status'>) => {
    if (editingModel) {
      await updateModel(editingModel.id, { ...data, status: 'untested', lastError: undefined });
      pushToast({
        type: 'success',
        title: 'Model updated',
        description: `${data.displayName} saved. Run Test Connection to verify endpoint health.`,
      });
    } else {
      await addModel(data);
      pushToast({
        type: 'success',
        title: 'Model added',
        description: `${data.displayName} added to priority #${data.priority}.`,
      });
    }
  };

  const handleDrop = async (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      setDragTargetId(null);
      return;
    }
    const ids = sortedModels.map((m) => m.id);
    const fromIdx = ids.indexOf(draggedId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const nextIds = [...ids];
    const [moved] = nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, moved);
    await reorderModels(nextIds);
    setDraggedId(null);
    setDragTargetId(null);
    pushToast({
      type: 'info',
      title: 'Fallback order updated',
      description: 'Model priorities have been renumbered automatically.',
    });
  };

  const handleTestAll = async () => {
    const enabledModels = sortedModels.filter((m) => m.enabled);
    const concurrency = 5;
    let index = 0;
    const worker = async () => {
      while (index < enabledModels.length) {
        const current = enabledModels[index];
        index += 1;
        await testModel(current.id);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, enabledModels.length) }, () => worker())
    );
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExportConfigs = () => {
    const exported = exportModelsConfig();
    const blob = new Blob([JSON.stringify(exported, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'omniai-models-config.json';
    a.click();
    URL.revokeObjectURL(url);
    pushToast({
      type: 'success',
      title: 'Configurations exported',
      description: `${exported.length} model definitions exported (API keys stripped for security).`,
    });
  };

  const importPreview = useMemo(() => {
    if (!pendingImportItems) return null;
    return prepareModelsForImport(pendingImportItems, models, importOptions);
  }, [pendingImportItems, models, importOptions]);

  const handleImportConfigs = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    try {
      const merged: Array<Record<string, unknown>> = [];
      for (const file of files) {
        const text = await file.text();
        const parsed = parseModelImportText(text);
        merged.push(...parsed);
      }
      setPendingImportItems(merged);
      setPendingFileName(
        files.length === 1 ? files[0].name : `${files.length} files (${files.map((f) => f.name).join(', ')})`
      );
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Import failed',
        description: err instanceof Error ? err.message : 'Invalid model configuration JSON.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleDownloadMergedImportBundle = () => {
    if (!pendingImportItems) return;
    const standalone = prepareModelsForImport(pendingImportItems, [], importOptions);
    if (standalone.modelsToAdd.length === 0) return;
    const bundle = standalone.modelsToAdd.map((item, idx) => ({
      displayName: item.displayName,
      providerName: item.providerName,
      protocol: item.protocol,
      modelId: item.modelId,
      ...(item.baseUrl ? { baseUrl: item.baseUrl } : {}),
      ...(item.rawApiKey ? { apiKey: item.rawApiKey } : item.isNoKeyNeeded ? { apiKey: 'no-key-needed' } : {}),
      ...(item.useServerEnvKey ? { useServerEnvKey: true } : {}),
      priority: idx + 1,
      enabled: item.enabled,
      ...(item.maxContextWindow ? { maxContextWindow: item.maxContextWindow } : {}),
      ...(item.maxOutputTokens ? { maxOutputTokens: item.maxOutputTokens } : {}),
      ...(item.capabilities ? { capabilities: item.capabilities } : {}),
      ...(item.pricingTier && item.pricingTier !== 'unspecified' ? { pricingTier: item.pricingTier } : {}),
      ...(item.pricing ? { pricing: item.pricing } : {}),
    }));

    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `omniai-merged-models-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast({
      type: 'success',
      title: `Downloaded merged bundle (${bundle.length} models)`,
      description: 'Includes every valid model & key across all selected files for clean import anywhere.',
    });
  };

  const confirmBulkImport = async () => {
    if (!pendingImportItems) return;
    setImportingBusy(true);
    try {
      const result = await importModelsConfig(pendingImportItems, importOptions);
      setPendingImportItems(null);
      setPendingFileName('');
      pushToast({
        type: 'success',
        title: `Imported ${result.importedCount} model(s)`,
        description:
          result.numberedCollisionCount > 0
            ? `Vaulted keys & auto-numbered ${result.numberedCollisionCount} duplicate account entries (1, 2, 3).`
            : `Skipped ${result.skippedPlaceholderKey} placeholder key(s) & ${result.skippedInvalidUrl} invalid URL(s).`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Import failed',
        description: err instanceof Error ? err.message : 'Failed to import model configurations.',
      });
    } finally {
      setImportingBusy(false);
    }
  };

  const targetBulkIds =
    selectedIds.size > 0 ? Array.from(selectedIds) : sortedModels.map((m) => m.id);

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {t('modelsTitle')}
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {t('modelsSubtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {sortedModels.length > 0 && (
            <button
              type="button"
              onClick={handleExportConfigs}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t('exportConfig')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{t('importConfig')}</span>
          </button>
          {sortedModels.length > 0 && (
            <button
              type="button"
              onClick={handleTestAll}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Test Enabled</span>
            </button>
          )}
          <input
            ref={importInputRef}
            type="file"
            multiple
            accept=".json,.txt,application/json,text/plain"
            onChange={handleImportConfigs}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => {
              setEditingModel(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>{t('addNewModel')}</span>
          </button>
        </div>
      </div>

      {/* Legacy Key Migration Banner */}
      {hasLegacyInlineKeys && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              One or more models have legacy inline browser keys. Migrate them to the encrypted HTTP-only Server Credential Vault.
            </span>
          </div>
          <button
            type="button"
            onClick={async () => {
              const count = await migrateKeysToVault();
              pushToast({
                type: 'success',
                title: 'Vault migration complete',
                description: `Encrypted and migrated ${count} API key(s) to server vault.`,
              });
            }}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-700 text-white shrink-0"
          >
            {t('migrateKeys')}
          </button>
        </div>
      )}

      {/* Security Disclosure */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-400">
        <Info className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
        <p className="leading-relaxed">{t('browserStorageNotice')}</p>
      </div>

      {/* Bulk actions & Fallback History bar */}
      {sortedModels.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-500 dark:text-slate-400">{t('dragToReorder')}</span>
            <span className="text-slate-300 dark:text-slate-700">|</span>
            <button
              type="button"
              onClick={() => bulkSetModelsEnabled(targetBulkIds, true)}
              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {selectedIds.size > 0 ? `Enable (${selectedIds.size})` : t('enableSelected')}
            </button>
            <button
              type="button"
              onClick={() => bulkSetModelsEnabled(targetBulkIds, false)}
              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {selectedIds.size > 0 ? `Disable (${selectedIds.size})` : t('disableSelected')}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <History className="h-3.5 w-3.5" />
            <span>
              {t('fallbackHistory')} ({fallbackHistory.length})
            </span>
          </button>
        </div>
      )}

      {showHistory && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t('fallbackHistory')}
            </h2>
            {fallbackHistory.length > 0 && (
              <button
                type="button"
                onClick={clearFallbackHistory}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-500"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
          {fallbackHistory.length === 0 ? (
            <p className="text-xs text-slate-500">
              No automatic fallback switches recorded yet.
            </p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {fallbackHistory.slice(0, 20).map((entry) => (
                <div
                  key={entry.id}
                  className="text-xs rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="space-y-0.5">
                    <div className="font-medium text-slate-800 dark:text-slate-200">
                      {entry.failedModel} {'->'} {entry.nextSelectedModel}
                    </div>
                    <div className="text-slate-500 font-mono">
                      [{entry.context}] {entry.errorKind}: {entry.failureReason}
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0">
                    {formatRelativeTime(entry.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {sortedModels.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {t('noModelsTitle')}
          </h2>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {t('noModelsDesc')}
          </p>
          <button
            type="button"
            onClick={() => {
              setEditingModel(null);
              setModalOpen(true);
            }}
            className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
          >
            <Plus className="h-4 w-4" />
            <span>{t('addNewModel')}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {sortedModels.map((model) => (
            <ModelCard
              key={model.id}
              model={model}
              testing={testingModelIds.has(model.id)}
              selected={selectedIds.has(model.id)}
              onToggleSelect={toggleSelect}
              onEdit={(m) => {
                setEditingModel(m);
                setModalOpen(true);
              }}
              onDuplicate={async (m) => {
                const copy = await duplicateModel(m.id);
                if (copy) {
                  pushToast({
                    type: 'success',
                    title: 'Model duplicated',
                    description: `Created ${copy.displayName} at priority #${copy.priority}.`,
                  });
                }
              }}
              onDelete={(m) => setDeleteTarget(m)}
              onTest={testModel}
              onToggleEnabled={(m) => updateModel(m.id, { enabled: !m.enabled })}
              onDragStart={(id) => setDraggedId(id)}
              onDragOver={(e, id) => {
                e.preventDefault();
                if (draggedId && draggedId !== id) setDragTargetId(id);
              }}
              onDrop={handleDrop}
              isDragTarget={dragTargetId === model.id}
            />
          ))}
        </div>
      )}

      <ModelFormModal
        open={modalOpen}
        editingModel={editingModel}
        nextPriority={sortedModels.length + 1}
        onClose={() => setModalOpen(false)}
        onSave={handleSaveModel}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete ${deleteTarget?.displayName || 'Model'}?`}
        description="This removes the model configuration and its stored key from your workspace."
        confirmLabel={t('delete')}
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteModel(deleteTarget.id);
            pushToast({
              type: 'info',
              title: 'Model removed',
              description: `${deleteTarget.displayName} deleted.`,
            });
          }
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
      />

      {pendingImportItems && importPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('importAuditTitle')}
        >
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {t('importAuditTitle')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-md">
                  {pendingFileName} · {t('importAuditSubtitle')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingImportItems(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label={t('close')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 bg-slate-50 dark:bg-slate-950">
                  <div className="text-slate-500 dark:text-slate-400">Total / الإجمالي</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {importPreview.summary.totalRaw}
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 p-3 bg-emerald-50/70 dark:bg-emerald-950/30">
                  <div className="text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Ready / جاهز للاستيراد</span>
                  </div>
                  <div className="text-lg font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                    {importPreview.summary.readyCount}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 p-3 bg-amber-50/70 dark:bg-amber-950/30 col-span-2 sm:col-span-1">
                  <div className="text-amber-700 dark:text-amber-300 flex items-center gap-1">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>Skipped / تم تخطّيه</span>
                  </div>
                  <div className="text-lg font-bold text-amber-700 dark:text-amber-300 mt-0.5">
                    {importPreview.summary.skippedPlaceholderKey +
                      importPreview.summary.skippedInvalidUrl +
                      importPreview.summary.skippedNonChat +
                      importPreview.summary.skippedDuplicateSameAccount +
                      importPreview.summary.skippedInvalidEntry}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2 bg-slate-50/60 dark:bg-slate-950/60">
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">
                    Placeholder keys (YOUR_KEY_HERE):
                  </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {importPreview.summary.skippedPlaceholderKey}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">
                    Invalid Base URLs (e.g. &quot;See provider docs&quot;):
                  </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {importPreview.summary.skippedInvalidUrl}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">
                    Non-chat models (embeddings / whisper / image / guard):
                  </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {importPreview.summary.nonChatCount}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">
                    Same-account duplicates skipped:
                  </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {importPreview.summary.skippedDuplicateSameAccount}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">
                    Auto-fixed endpoints (Cohere compatibility):
                  </span>
                  <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    {importPreview.summary.fixedBaseUrlCount}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">
                    Multi-account / collision renames (1, 2, 3):
                  </span>
                  <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                    {importPreview.summary.numberedCollisionCount}
                  </span>
                </div>
              </div>

              {importPreview.summary.sampleRenames.length > 0 && (
                <div className="rounded-xl border border-blue-200 dark:border-blue-900/50 bg-blue-50/70 dark:bg-blue-950/20 p-3 space-y-1.5">
                  <div className="font-semibold text-blue-800 dark:text-blue-300">
                    Auto-numbering preview (1, 2, 3):
                  </div>
                  {importPreview.summary.sampleRenames.slice(0, 5).map((r, i) => (
                    <div
                      key={`${r.from}-${r.to}-${i}`}
                      className="text-blue-700 dark:text-blue-300 font-mono truncate"
                    >
                      {r.from} {'->'} {r.to}
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={importOptions.skipPlaceholderKeys}
                    onChange={(e) =>
                      setImportOptions((prev) => ({
                        ...prev,
                        skipPlaceholderKeys: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 dark:border-slate-700"
                  />
                  <span>{t('skipPlaceholdersLabel')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={importOptions.skipNonChatModels}
                    onChange={(e) =>
                      setImportOptions((prev) => ({
                        ...prev,
                        skipNonChatModels: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 dark:border-slate-700"
                  />
                  <span>{t('skipNonChatLabel')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={importOptions.fixKnownBaseUrls}
                    onChange={(e) =>
                      setImportOptions((prev) => ({
                        ...prev,
                        fixKnownBaseUrls: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 dark:border-slate-700"
                  />
                  <span>{t('fixEndpointsLabel')}</span>
                </label>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950">
              <button
                type="button"
                disabled={importingBusy || pendingImportItems.length === 0}
                onClick={handleDownloadMergedImportBundle}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download Merged File (.json)</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPendingImportItems(null)}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {t('cancel')}
                </button>
                <button
                  type="button"
                  disabled={importingBusy || importPreview.summary.readyCount === 0}
                  onClick={confirmBulkImport}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors"
                >
                  {importingBusy
                    ? t('loading')
                    : `${t('importConfirmBtn')} (${importPreview.summary.readyCount})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
