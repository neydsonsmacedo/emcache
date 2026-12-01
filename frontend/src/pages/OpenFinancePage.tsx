import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  Building2,
  CheckCircle2,
  CreditCard,
  Landmark,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { fetchInstitutions } from '../api/finance';
import {
  createPluggyConnectToken,
  fetchPluggyAccounts,
  fetchPluggyItems,
  refreshPluggyItem,
  registerPluggyItem,
  syncPluggyItem,
  updatePluggyItemInstitution,
} from '../api/openFinance';
import type { Institution } from '../types/finance';
import type { PluggyAccount, PluggyItem } from '../types/openFinance';
import { formatCentsBRL, formatDateBR } from '../utils/format';
import { loadPluggyConnect } from '../utils/pluggyConnect';

function formatDateTimeBR(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusBadgeStyle(status: string): { label: string; className: string } {
  const normalized = status.toUpperCase();
  switch (normalized) {
    case 'UPDATED':
      return {
        label: 'Atualizada',
        className: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30',
      };
    case 'UPDATING':
      return {
        label: 'Atualizando',
        className: 'bg-sky-500/15 text-sky-300 ring-sky-500/30',
      };
    case 'WAITING_USER_INPUT':
      return {
        label: 'Aguardando ação',
        className: 'bg-amber-500/15 text-amber-300 ring-amber-500/30',
      };
    case 'LOGIN_ERROR':
    case 'ERROR':
      return {
        label: 'Erro de login',
        className: 'bg-rose-500/15 text-rose-300 ring-rose-500/30',
      };
    case 'OUTDATED':
      return {
        label: 'Desatualizada',
        className: 'bg-amber-500/15 text-amber-300 ring-amber-500/30',
      };
    default:
      return {
        label: status,
        className: 'bg-slate-700/40 text-slate-300 ring-slate-600/40',
      };
  }
}

function accountTypeLabel(type: string, subtype: string | null): string {
  const t = type.toUpperCase();
  const s = (subtype || '').toUpperCase();
  if (t === 'CREDIT' || s === 'CREDIT_CARD') return 'Cartão de crédito';
  if (s === 'CHECKING_ACCOUNT') return 'Conta corrente';
  if (s === 'SAVINGS_ACCOUNT') return 'Conta poupança';
  if (t === 'BANK') return 'Conta bancária';
  return subtype ? `${type} · ${subtype}` : type;
}

export function OpenFinancePage() {
  const [items, setItems] = useState<PluggyItem[]>([]);
  const [accounts, setAccounts] = useState<PluggyAccount[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [connectingWidget, setConnectingWidget] = useState(false);
  const [busyItemAction, setBusyItemAction] = useState<Record<string, 'sync' | 'refresh' | null>>(
    {},
  );
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [selectedInstitutionId, setSelectedInstitutionId] = useState('');
  const [savingInstitution, setSavingInstitution] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [itemsRes, accountsRes] = await Promise.all([
        fetchPluggyItems(),
        fetchPluggyAccounts(),
      ]);
      setItems(itemsRes);
      setAccounts(accountsRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar conexões Open Finance.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
    fetchInstitutions()
      .then((list) => setInstitutions(list))
      .catch(() => {
        // Non-blocking
      });
  }, [loadData]);

  const accountsByItem = useMemo(() => {
    const map = new Map<string, PluggyAccount[]>();
    for (const acc of accounts) {
      const list = map.get(acc.pluggy_item_id) ?? [];
      list.push(acc);
      map.set(acc.pluggy_item_id, list);
    }
    return map;
  }, [accounts]);

  const totals = useMemo(() => {
    let bankBalanceCents = 0;
    let creditUsedCents = 0;
    let creditAvailableCents = 0;

    for (const acc of accounts) {
      if (acc.type.toUpperCase() === 'CREDIT') {
        creditUsedCents += acc.balance_cents || 0;
        creditAvailableCents += acc.available_credit_limit_cents || 0;
      } else {
        bankBalanceCents += acc.balance_cents || 0;
      }
    }

    const updatedCount = items.filter((i) => i.status.toUpperCase() === 'UPDATED').length;
    return { bankBalanceCents, creditUsedCents, creditAvailableCents, updatedCount };
  }, [accounts, items]);

  const handleOpenWidget = async (reconnectItemId?: string) => {
    setConnectingWidget(true);
    setError(null);
    setFeedback(null);
    try {
      const [PluggyConnect, connectToken] = await Promise.all([
        loadPluggyConnect(),
        createPluggyConnectToken(reconnectItemId),
      ]);

      const instance = new PluggyConnect({
        connectToken,
        onSuccess: async (payload) => {
          const newItemId = payload.item?.id ?? payload.id;
          if (!newItemId) {
            setError('Conexão concluída, mas o identificador do item não foi retornado.');
            return;
          }
          try {
            const registered = await registerPluggyItem(newItemId);
            setFeedback(
              `Conexão ${registered.connector ?? newItemId} vinculada (${registered.accounts_found} conta(s) encontrada(s)). Sincronização iniciada.`,
            );
            await loadData();
          } catch (err) {
            setError(
              err instanceof Error ? err.message : 'Erro ao registrar conexão no back-end.',
            );
          }
        },
        onError: (err) => {
          setError(err.message || 'Ocorreu um erro no Pluggy Connect Widget.');
        },
      });

      instance.init();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível iniciar o Pluggy Connect Widget.',
      );
    } finally {
      setConnectingWidget(false);
    }
  };

  const handleSyncItem = async (itemId: string) => {
    setBusyItemAction((prev) => ({ ...prev, [itemId]: 'sync' }));
    setError(null);
    setFeedback(null);
    try {
      const res = await syncPluggyItem(itemId);
      const txCount = typeof res.transactions_synced === 'number' ? res.transactions_synced : null;
      const accCount = typeof res.accounts_synced === 'number' ? res.accounts_synced : null;
      const details = [
        accCount !== null ? `${accCount} conta(s)` : null,
        txCount !== null ? `${txCount} transação(ões)` : null,
      ]
        .filter(Boolean)
        .join(' e ');
      setFeedback(
        details
          ? `Sincronização concluída: ${details} atualizadas.`
          : 'Sincronização da conexão concluída com sucesso.',
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao sincronizar conexão.');
    } finally {
      setBusyItemAction((prev) => ({ ...prev, [itemId]: null }));
    }
  };

  const handleRefreshItem = async (itemId: string) => {
    setBusyItemAction((prev) => ({ ...prev, [itemId]: 'refresh' }));
    setError(null);
    setFeedback(null);
    try {
      await refreshPluggyItem(itemId, true);
      setFeedback('Coleta solicitada à instituição financeira e dados atualizados.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar conexão junto ao banco.');
    } finally {
      setBusyItemAction((prev) => ({ ...prev, [itemId]: null }));
    }
  };

  const startEditInstitution = (item: PluggyItem) => {
    setEditingItemId(item.pluggy_item_id);
    setSelectedInstitutionId(item.institution_id ?? '');
  };

  const handleSaveInstitution = async (itemId: string) => {
    if (!selectedInstitutionId) return;
    setSavingInstitution(true);
    setError(null);
    try {
      await updatePluggyItemInstitution(itemId, { institution_id: selectedInstitutionId });
      setEditingItemId(null);
      setFeedback('Instituição da conexão atualizada.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar instituição.');
    } finally {
      setSavingInstitution(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <Landmark className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-white">Open Finance (Pluggy)</h1>
            <p className="text-sm text-slate-400">
              Conexões bancárias, contas vinculadas e sincronização automática
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>

          <button
            type="button"
            onClick={() => void handleOpenWidget()}
            disabled={connectingWidget}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 shadow-sm transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {connectingWidget ? 'Abrindo widget...' : 'Conectar banco'}
          </button>
        </div>
      </div>

      {/* Feedback & Errors */}
      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {feedback && (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-200">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Conexões</span>
            <Link2 className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-semibold text-white">{items.length}</p>
          <p className="mt-1 text-xs text-slate-400">
            {totals.updatedCount} atualizada(s)
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Contas vinculadas</span>
            <Building2 className="h-4 w-4 text-sky-400" />
          </div>
          <p className="mt-2 text-2xl font-semibold text-white">{accounts.length}</p>
          <p className="mt-1 text-xs text-slate-400">Contas e cartões sincronizados</p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Saldo em contas</span>
            <Wallet className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-semibold text-white">
            {formatCentsBRL(totals.bankBalanceCents)}
          </p>
          <p className="mt-1 text-xs text-slate-400">Soma das contas bancárias</p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Fatura / Cartões</span>
            <CreditCard className="h-4 w-4 text-amber-400" />
          </div>
          <p className="mt-2 text-2xl font-semibold text-white">
            {formatCentsBRL(totals.creditUsedCents)}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Disponível: {formatCentsBRL(totals.creditAvailableCents)}
          </p>
        </div>
      </div>

      {/* Connections List */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Conexões bancárias</h2>
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            Token temporário emitido com segurança via Pluggy
          </span>
        </div>

        {loading && items.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-sm text-slate-400">
            Carregando conexões Open Finance...
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/50 p-8 text-center">
            <Landmark className="mx-auto h-10 w-10 text-slate-500" />
            <h3 className="mt-3 text-sm font-semibold text-white">
              Nenhuma instituição conectada
            </h3>
            <p className="mt-1 text-sm text-slate-400">
              Conecte sua conta bancária ou cartão de crédito pelo Pluggy Connect para importar
              saldos e transações automaticamente.
            </p>
            <button
              type="button"
              onClick={() => void handleOpenWidget()}
              disabled={connectingWidget}
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Conectar primeiro banco
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {items.map((item) => {
              const badge = statusBadgeStyle(item.status);
              const itemAccounts = accountsByItem.get(item.pluggy_item_id) ?? [];
              const busy = busyItemAction[item.pluggy_item_id] ?? null;
              const needsReconnect = ['LOGIN_ERROR', 'WAITING_USER_INPUT', 'OUTDATED'].includes(
                item.status.toUpperCase(),
              );

              return (
                <div
                  key={item.pluggy_item_id}
                  className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="text-base font-semibold text-white">
                          {item.institution_name || item.connector_name || 'Instituição'}
                        </h3>
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {item.connector_name &&
                          item.institution_name &&
                          item.connector_name !== item.institution_name && (
                            <span className="text-xs text-slate-400">
                              Conector: {item.connector_name}
                            </span>
                          )}
                      </div>

                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
                        <span>
                          Última atualização: {formatDateTimeBR(item.last_updated_at ?? item.updated_at)}
                        </span>
                        {item.next_auto_sync_at && (
                          <span>Próxima sync: {formatDateBR(item.next_auto_sync_at)}</span>
                        )}
                        {item.execution_status && (
                          <span>Execução: {item.execution_status}</span>
                        )}
                      </div>

                      {/* Inline institution selector */}
                      {editingItemId === item.pluggy_item_id ? (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <select
                            value={selectedInstitutionId}
                            onChange={(e) => setSelectedInstitutionId(e.target.value)}
                            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                          >
                            <option value="">Selecione a instituição...</option>
                            {institutions.map((inst) => (
                              <option key={inst.id} value={inst.id}>
                                {inst.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => void handleSaveInstitution(item.pluggy_item_id)}
                            disabled={!selectedInstitutionId || savingInstitution}
                            className="rounded-lg bg-emerald-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                          >
                            {savingInstitution ? 'Salvando...' : 'Salvar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingItemId(null)}
                            className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        institutions.length > 0 && (
                          <button
                            type="button"
                            onClick={() => startEditInstitution(item)}
                            className="inline-flex items-center gap-1 text-xs text-slate-400 transition hover:text-emerald-400"
                          >
                            <Pencil className="h-3 w-3" />
                            Ajustar instituição
                          </button>
                        )
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSyncItem(item.pluggy_item_id)}
                        disabled={busy !== null}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-slate-800 disabled:opacity-50"
                        title="Importar contas e transações mais recentes da Pluggy"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${busy === 'sync' ? 'animate-spin' : ''}`}
                        />
                        {busy === 'sync' ? 'Sincronizando...' : 'Sincronizar'}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleRefreshItem(item.pluggy_item_id)}
                        disabled={busy !== null}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-100 transition hover:bg-slate-800 disabled:opacity-50"
                        title="Solicitar nova coleta de dados diretamente na instituição"
                      >
                        <RotateCw
                          className={`h-3.5 w-3.5 ${busy === 'refresh' ? 'animate-spin' : ''}`}
                        />
                        {busy === 'refresh' ? 'Atualizando...' : 'Atualizar no banco'}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleOpenWidget(item.pluggy_item_id)}
                        disabled={connectingWidget}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                          needsReconnect
                            ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                            : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        Reconectar
                      </button>
                    </div>
                  </div>

                  {/* Accounts inside this item */}
                  {itemAccounts.length > 0 && (
                    <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-800 pt-4 md:grid-cols-2 lg:grid-cols-3">
                      {itemAccounts.map((acc) => {
                        const isCredit = acc.type.toUpperCase() === 'CREDIT';
                        return (
                          <div
                            key={acc.pluggy_account_id}
                            className="rounded-xl border border-slate-800/90 bg-slate-950/70 p-3.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-white">
                                  {acc.name}
                                </p>
                                <p className="text-xs text-slate-400">
                                  {accountTypeLabel(acc.type, acc.subtype)}
                                  {acc.number ? ` · ${acc.number}` : ''}
                                </p>
                              </div>
                              {isCredit ? (
                                <CreditCard className="h-4 w-4 shrink-0 text-amber-400" />
                              ) : (
                                <Banknote className="h-4 w-4 shrink-0 text-emerald-400" />
                              )}
                            </div>

                            <div className="mt-3 flex items-baseline justify-between">
                              <span className="text-xs text-slate-400">
                                {isCredit ? 'Fatura atual' : 'Saldo'}
                              </span>
                              <span className="text-base font-semibold text-white">
                                {formatCentsBRL(acc.balance_cents)}
                              </span>
                            </div>

                            {isCredit &&
                              (acc.credit_limit_cents !== null ||
                                acc.available_credit_limit_cents !== null) && (
                                <div className="mt-1.5 flex items-center justify-between text-xs text-slate-400">
                                  <span>Limite: {formatCentsBRL(acc.credit_limit_cents)}</span>
                                  <span>
                                    Disp.: {formatCentsBRL(acc.available_credit_limit_cents)}
                                  </span>
                                </div>
                              )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
