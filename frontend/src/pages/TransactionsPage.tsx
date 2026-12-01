import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GitMerge,
  Link2,
  Link2Off,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  createManualTransaction,
  deleteManualTransaction,
  fetchInstitutions,
  fetchManualTransactions,
  fetchReconciliationSuggestions,
  fetchUnifiedTransactions,
  reconcileManualTransaction,
  runAutoReconciliation,
  unreconcileManualTransaction,
  updateManualTransaction,
} from '../api/finance';
import { ManualTransactionModal } from '../components/transactions/ManualTransactionModal';
import type {
  Institution,
  ManualStatus,
  ManualTransaction,
  ManualTransactionPayload,
  ReconciliationSuggestion,
  TransactionSource,
  UnifiedTransaction,
} from '../types/finance';
import { formatCentsBRL, formatDateBR } from '../utils/format';

type ActiveTab = 'unified' | 'manual' | 'reconcile';

const PAGE_SIZE = 25;

export function TransactionsPage() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('unified');
  const [institutions, setInstitutions] = useState<Institution[]>([]);

  // Unified extract state
  const [unifiedSource, setUnifiedSource] = useState<TransactionSource | ''>('');
  const [unifiedInstitutionId, setUnifiedInstitutionId] = useState('');
  const [unifiedOffset, setUnifiedOffset] = useState(0);
  const [unifiedItems, setUnifiedItems] = useState<UnifiedTransaction[]>([]);
  const [unifiedLoading, setUnifiedLoading] = useState(false);

  // Manual transactions state
  const [manualStatusFilter, setManualStatusFilter] = useState<ManualStatus | ''>('');
  const [manualItems, setManualItems] = useState<ManualTransaction[]>([]);
  const [manualLoading, setManualLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingManual, setEditingManual] = useState<ManualTransaction | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyManualId, setBusyManualId] = useState<string | null>(null);

  // Reconciliation state
  const [dateWindowDays, setDateWindowDays] = useState(3);
  const [suggestions, setSuggestions] = useState<ReconciliationSuggestion[]>([]);
  const [reconcileLoading, setReconcileLoading] = useState(false);
  const [autoRunning, setAutoRunning] = useState(false);
  const [reconcilingKey, setReconcilingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchInstitutions()
      .then((list) => {
        if (active) setInstitutions(list);
      })
      .catch(() => {
        // Non-blocking
      });
    return () => {
      active = false;
    };
  }, []);

  const loadUnified = useCallback(async () => {
    setUnifiedLoading(true);
    setError(null);
    try {
      const rows = await fetchUnifiedTransactions({
        source: unifiedSource,
        institution_id: unifiedInstitutionId || undefined,
        limit: PAGE_SIZE,
        offset: unifiedOffset,
      });
      setUnifiedItems(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar extrato unificado.');
    } finally {
      setUnifiedLoading(false);
    }
  }, [unifiedSource, unifiedInstitutionId, unifiedOffset]);

  const loadManual = useCallback(async () => {
    setManualLoading(true);
    setError(null);
    try {
      const rows = await fetchManualTransactions({
        status: manualStatusFilter,
        limit: 100,
        offset: 0,
      });
      setManualItems(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar lançamentos manuais.');
    } finally {
      setManualLoading(false);
    }
  }, [manualStatusFilter]);

  const loadSuggestions = useCallback(async () => {
    setReconcileLoading(true);
    setError(null);
    try {
      const rows = await fetchReconciliationSuggestions({
        date_window_days: dateWindowDays,
      });
      setSuggestions(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao buscar sugestões de conciliação.');
    } finally {
      setReconcileLoading(false);
    }
  }, [dateWindowDays]);

  useEffect(() => {
    if (activeTab === 'unified') {
      void loadUnified();
    } else if (activeTab === 'manual') {
      void loadManual();
    } else {
      void loadSuggestions();
    }
  }, [activeTab, loadUnified, loadManual, loadSuggestions]);

  // Also fetch pending manual count once on mount for the badge
  useEffect(() => {
    void loadManual();
  }, [loadManual]);

  const pendingCount = manualItems.filter((item) => item.status === 'pendente').length;

  const handleSaveManual = async (payload: ManualTransactionPayload, editingId?: string) => {
    if (editingId) {
      await updateManualTransaction(editingId, payload);
      setFeedback('Lançamento manual atualizado com sucesso.');
    } else {
      await createManualTransaction(payload);
      setFeedback('Lançamento manual criado com sucesso.');
    }
    await Promise.all([loadManual(), loadUnified()]);
  };

  const handleDeleteManual = async (id: string) => {
    setBusyManualId(id);
    setError(null);
    try {
      await deleteManualTransaction(id);
      setConfirmDeleteId(null);
      setFeedback('Lançamento manual excluído.');
      await Promise.all([loadManual(), loadUnified()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir lançamento.');
    } finally {
      setBusyManualId(null);
    }
  };

  const handleUnreconcile = async (id: string) => {
    setBusyManualId(id);
    setError(null);
    try {
      await unreconcileManualTransaction(id);
      setFeedback('Vínculo de conciliação removido.');
      await Promise.all([loadManual(), loadUnified(), loadSuggestions()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao desconciliar lançamento.');
    } finally {
      setBusyManualId(null);
    }
  };

  const handleReconcile = async (manualId: string, pluggyTxId: string) => {
    const key = `${manualId}:${pluggyTxId}`;
    setReconcilingKey(key);
    setError(null);
    try {
      await reconcileManualTransaction(manualId, pluggyTxId);
      setFeedback('Transação conciliada com sucesso.');
      await Promise.all([loadSuggestions(), loadManual(), loadUnified()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao conciliar transação.');
    } finally {
      setReconcilingKey(null);
    }
  };

  const handleAutoReconcile = async () => {
    setAutoRunning(true);
    setError(null);
    setFeedback(null);
    try {
      const result = await runAutoReconciliation({
        date_window_days: dateWindowDays,
        min_score: 0.75,
      });
      const count = result.reconciled_count ?? result.reconciled?.length ?? 0;
      setFeedback(
        count > 0
          ? `Conciliação automática concluída: ${count} transação(ões) conciliada(s).`
          : 'Nenhuma transação elegível para conciliação automática com alta confiança.',
      );
      await Promise.all([loadSuggestions(), loadManual(), loadUnified()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro na conciliação automática.');
    } finally {
      setAutoRunning(false);
    }
  };

  const handleRefreshCurrent = () => {
    if (activeTab === 'unified') void loadUnified();
    else if (activeTab === 'manual') void loadManual();
    else void loadSuggestions();
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
      {/* Header + Tabs */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-xl">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <ArrowLeftRight className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-white">Transações e Conciliação</h1>
              <p className="text-sm text-slate-400">
                Extrato unificado, lançamentos manuais pendentes e conciliação Pluggy
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRefreshCurrent}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800 hover:text-white"
            >
              <RefreshCw
                className={`h-4 w-4 ${
                  unifiedLoading || manualLoading || reconcileLoading ? 'animate-spin' : ''
                }`}
              />
              Atualizar
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingManual(null);
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-3.5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
            >
              <Plus className="h-4 w-4" />
              Novo lançamento
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-800 pt-4">
          <button
            type="button"
            onClick={() => setActiveTab('unified')}
            className={`rounded-xl px-4 py-2 text-sm font-medium transition ${
              activeTab === 'unified'
                ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                : 'bg-slate-800/60 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
            }`}
          >
            Extrato Unificado
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('manual')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition ${
              activeTab === 'manual'
                ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                : 'bg-slate-800/60 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
            }`}
          >
            Lançamentos Manuais
            {pendingCount > 0 && (
              <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-amber-300">
                {pendingCount} pendente{pendingCount > 1 ? 's' : ''}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('reconcile')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition ${
              activeTab === 'reconcile'
                ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                : 'bg-slate-800/60 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
            }`}
          >
            <GitMerge className="h-4 w-4" />
            Conciliação
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-xs text-rose-300 hover:text-white"
          >
            Fechar
          </button>
        </div>
      )}

      {feedback && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>{feedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs text-emerald-300 hover:text-white"
          >
            Fechar
          </button>
        </div>
      )}

      {/* TAB 1: Unified Transactions */}
      {activeTab === 'unified' && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/90 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filtrar por origem"
                value={unifiedSource}
                onChange={(e) => {
                  setUnifiedSource(e.target.value as TransactionSource | '');
                  setUnifiedOffset(0);
                }}
                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
              >
                <option value="">Todas as origens</option>
                <option value="pluggy">Open Finance (Pluggy)</option>
                <option value="manual">Lançamentos Manuais</option>
              </select>

              <select
                aria-label="Filtrar por instituição"
                value={unifiedInstitutionId}
                onChange={(e) => {
                  setUnifiedInstitutionId(e.target.value);
                  setUnifiedOffset(0);
                }}
                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
              >
                <option value="">Todas as instituições</option>
                {institutions.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.name}
                  </option>
                ))}
              </select>
            </div>

            <span className="text-xs text-slate-400">
              Exibindo {unifiedItems.length} item(ns) • Página{' '}
              {Math.floor(unifiedOffset / PAGE_SIZE) + 1}
            </span>
          </div>

          {unifiedLoading && unifiedItems.length === 0 ? (
            <div className="flex h-48 items-center justify-center text-sm text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Carregando extrato...
            </div>
          ) : unifiedItems.length === 0 ? (
            <div className="flex h-48 items-center justify-center text-sm text-slate-500">
              Nenhuma transação encontrada com os filtros atuais.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 bg-slate-950/60 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Data</th>
                    <th className="px-4 py-3 font-medium">Descrição</th>
                    <th className="px-4 py-3 font-medium">Categoria</th>
                    <th className="px-4 py-3 font-medium">Instituição</th>
                    <th className="px-4 py-3 font-medium">Origem</th>
                    <th className="px-4 py-3 text-right font-medium">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {unifiedItems.map((tx) => {
                    const isCredit = tx.type === 'CREDIT';
                    return (
                      <tr key={`${tx.source}-${tx.id}`} className="hover:bg-slate-800/30">
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-300">
                          {formatDateBR(tx.transaction_date || tx.occurred_at)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-100">
                            {tx.description || tx.merchant_name || 'Sem descrição'}
                          </div>
                          {tx.payment_method && (
                            <div className="text-xs text-slate-500">{tx.payment_method}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-300">
                          {tx.category || 'Sem categoria'}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-300">
                          {tx.institution_name || tx.account_name || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                tx.source === 'pluggy'
                                  ? 'bg-sky-500/15 text-sky-300'
                                  : 'bg-purple-500/15 text-purple-300'
                              }`}
                            >
                              {tx.source === 'pluggy' ? 'Open Finance' : 'Manual'}
                            </span>
                            {tx.source === 'manual' && tx.pluggy_transaction_id && (
                              <span
                                className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300"
                                title="Conciliada com transação Pluggy"
                              >
                                <Link2 className="h-3 w-3" />
                                Conciliada
                              </span>
                            )}
                          </div>
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-3 text-right font-semibold ${
                            isCredit ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {isCredit ? '+' : '-'} {formatCentsBRL(tx.amount_cents)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          <div className="flex items-center justify-between border-t border-slate-800 px-5 py-3">
            <button
              type="button"
              disabled={unifiedOffset === 0 || unifiedLoading}
              onClick={() => setUnifiedOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Anterior
            </button>
            <button
              type="button"
              disabled={unifiedItems.length < PAGE_SIZE || unifiedLoading}
              onClick={() => setUnifiedOffset((prev) => prev + PAGE_SIZE)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              Próxima
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: Manual Transactions */}
      {activeTab === 'manual' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/90 px-5 py-4">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { value: '', label: 'Todos' },
                  { value: 'pendente', label: 'Pendentes' },
                  { value: 'completo', label: 'Completos' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => setManualStatusFilter(opt.value)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    manualStatusFilter === opt.value
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                      : 'bg-slate-800/70 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <span className="text-xs text-slate-400">{manualItems.length} lançamento(s)</span>
          </div>

          {manualLoading && manualItems.length === 0 ? (
            <div className="flex h-48 items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/90 text-sm text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Carregando lançamentos manuais...
            </div>
          ) : manualItems.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-slate-800 bg-slate-900/60 text-sm text-slate-500">
              <p>Nenhum lançamento manual encontrado.</p>
              <button
                type="button"
                onClick={() => {
                  setEditingManual(null);
                  setModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25"
              >
                <Plus className="h-3.5 w-3.5" />
                Criar primeiro lançamento
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {manualItems.map((item) => {
                const isPending = item.status === 'pendente';
                const isCredit = item.type === 'CREDIT';
                const isBusy = busyManualId === item.id;

                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl border p-4 transition ${
                      isPending
                        ? 'border-amber-500/40 bg-amber-500/5'
                        : 'border-slate-800 bg-slate-900/90'
                    }`}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-white">
                            {item.resumo_item && item.resumo_item !== 'nao_definido'
                              ? item.resumo_item
                              : 'Lançamento sem descrição'}
                          </span>

                          {isPending ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                              <AlertTriangle className="h-3 w-3" />
                              Pendente
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                              Completo
                            </span>
                          )}

                          {item.matched_pluggy_transaction_id && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-300">
                              <Link2 className="h-3 w-3" />
                              Conciliado
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
                          <span>Data: {formatDateBR(item.data)}</span>
                          <span>Categoria: {item.categoria || '—'}</span>
                          <span>Meio: {item.tipo_transacao || '—'}</span>
                          <span>
                            Origem: {item.institution_name || item.origem || '—'}
                          </span>
                          <span className="text-slate-500">Canal: {item.canal_entrada}</span>
                        </div>

                        {isPending && item.dados_faltantes && item.dados_faltantes.length > 0 && (
                          <p className="text-xs text-amber-300/90">
                            Dados faltantes: {item.dados_faltantes.join(', ')}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-3 sm:justify-end">
                        <span
                          className={`text-base font-bold ${
                            isCredit ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {item.valor !== null
                            ? `${isCredit ? '+' : '-'} ${formatCentsBRL(item.valor)}`
                            : 'Sem valor'}
                        </span>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setEditingManual(item);
                              setModalOpen(true);
                            }}
                            className="rounded-lg border border-slate-700 bg-slate-800/80 p-2 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-50"
                            title="Editar lançamento"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>

                          {item.matched_pluggy_transaction_id && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleUnreconcile(item.id)}
                              className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-2 text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
                              title="Desconciliar"
                            >
                              <Link2Off className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {confirmDeleteId === item.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteManual(item.id)}
                                className="rounded-lg bg-rose-500 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-lg border border-slate-700 px-2 py-1.5 text-xs text-slate-300 hover:text-white"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(item.id)}
                              className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                              title="Excluir lançamento"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Reconciliation */}
      {activeTab === 'reconcile' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="date-window" className="text-xs font-medium text-slate-300">
                Janela de tolerância:
              </label>
              <select
                id="date-window"
                value={dateWindowDays}
                onChange={(e) => setDateWindowDays(Number(e.target.value))}
                className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
              >
                <option value={1}>± 1 dia</option>
                <option value={3}>± 3 dias</option>
                <option value={7}>± 7 dias</option>
                <option value={15}>± 15 dias</option>
              </select>
            </div>

            <button
              type="button"
              disabled={autoRunning || reconcileLoading}
              onClick={() => void handleAutoReconcile()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
            >
              {autoRunning ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              Conciliar automaticamente
            </button>
          </div>

          {reconcileLoading && suggestions.length === 0 ? (
            <div className="flex h-48 items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/90 text-sm text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Buscando correspondências entre lançamentos manuais e Pluggy...
            </div>
          ) : suggestions.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-800 bg-slate-900/60 px-4 text-center text-sm text-slate-500">
              <p>Nenhuma sugestão de conciliação encontrada na janela atual.</p>
              <p className="text-xs text-slate-600">
                Sugestões aparecem quando há lançamentos manuais não conciliados compatíveis com
                transações sincronizadas via Open Finance.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {suggestions.map((group) => {
                const manual = group.manual_transaction;
                return (
                  <div
                    key={manual.id}
                    className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                      <div>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-purple-300">
                          Lançamento Manual
                        </span>
                        <h3 className="text-sm font-semibold text-white">
                          {manual.resumo_item && manual.resumo_item !== 'nao_definido'
                            ? manual.resumo_item
                            : 'Sem descrição'}
                        </h3>
                        <p className="text-xs text-slate-400">
                          {formatDateBR(manual.data)} • {manual.categoria || 'Sem categoria'} •{' '}
                          {manual.institution_name || manual.origem || 'Sem origem'}
                        </p>
                      </div>
                      <span
                        className={`text-base font-bold ${
                          manual.type === 'CREDIT' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatCentsBRL(manual.valor)}
                      </span>
                    </div>

                    <div className="mt-3 space-y-2">
                      <p className="text-xs font-medium text-slate-400">
                        Candidatos no Open Finance (Pluggy):
                      </p>
                      {group.candidates.map((cand) => {
                        const ptx = cand.pluggy_transaction;
                        const key = `${manual.id}:${ptx.pluggy_transaction_id}`;
                        const busy = reconcilingKey === key;
                        const scorePct = Math.round(cand.score * 100);

                        return (
                          <div
                            key={ptx.pluggy_transaction_id}
                            className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-medium text-slate-100">
                                  {ptx.description || 'Transação Pluggy'}
                                </span>
                                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                                  {scorePct}% compatível
                                </span>
                              </div>
                              <p className="text-xs text-slate-400">
                                {formatDateBR(ptx.transaction_date || ptx.occurred_at)} •{' '}
                                {ptx.institution_name || ptx.account_name || 'Conta Pluggy'} •{' '}
                                {formatCentsBRL(ptx.amount_cents)}
                              </p>
                              {cand.reasons.length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {cand.reasons.map((reason) => (
                                    <span
                                      key={reason}
                                      className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300"
                                    >
                                      {reason}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleReconcile(manual.id, ptx.pluggy_transaction_id)
                              }
                              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
                            >
                              {busy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Link2 className="h-3.5 w-3.5" />
                              )}
                              Conciliar
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <ManualTransactionModal
        open={modalOpen}
        editing={editingManual}
        institutions={institutions}
        onClose={() => {
          setModalOpen(false);
          setEditingManual(null);
        }}
        onSubmit={handleSaveManual}
      />
    </div>
  );
}
