import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bot,
  CheckCircle2,
  Clock,
  Coins,
  Cpu,
  KeyRound,
  Pencil,
  Play,
  Plus,
  Power,
  RefreshCw,
  Settings,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  createLLMConfig,
  deleteLLMConfig,
  fetchLLMConfigs,
  fetchLLMMetricsByModel,
  fetchLLMMetricsDaily,
  fetchLLMMetricsSummary,
  fetchLLMMetricsTools,
  testLLMConfig,
  updateLLMConfig,
} from '../api/llm';
import { AccountSecuritySection } from '../components/settings/AccountSecuritySection';
import { LLMConfigModal } from '../components/settings/LLMConfigModal';
import type {
  LLMConfig,
  LLMConfigCreatePayload,
  LLMConfigUpdatePayload,
  LLMMetricsByModel,
  LLMMetricsDailyBucket,
  LLMMetricsGranularity,
  LLMMetricsSummary,
  LLMMetricsToolUsage,
  LLMTestResult,
} from '../types/llm';
import { formatShortDateBR } from '../utils/format';

function formatNumberBR(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return new Intl.NumberFormat('pt-BR').format(value);
}

function formatUSD(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '$0.0000';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  }).format(value);
}

function formatMs(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${Math.round(value)} ms`;
}

function formatPercent(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || Number.isNaN(rate)) return '0%';
  return `${(rate * 100).toFixed(1)}%`;
}

const GRANULARITY_OPTIONS: Array<{ value: LLMMetricsGranularity; label: string }> = [
  { value: 'day', label: 'Dia' },
  { value: 'week', label: 'Semana' },
  { value: 'month', label: 'Mês' },
];

export function SettingsPage() {
  const [configs, setConfigs] = useState<LLMConfig[]>([]);
  const [configsLoading, setConfigsLoading] = useState(true);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configFeedback, setConfigFeedback] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingConfig, setEditingConfig] = useState<LLMConfig | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, LLMTestResult>>({});
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Metrics state
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [granularity, setGranularity] = useState<LLMMetricsGranularity>('day');

  const [summary, setSummary] = useState<LLMMetricsSummary | null>(null);
  const [daily, setDaily] = useState<LLMMetricsDailyBucket[]>([]);
  const [byModel, setByModel] = useState<LLMMetricsByModel[]>([]);
  const [tools, setTools] = useState<LLMMetricsToolUsage[]>([]);
  const [metricsLoading, setMetricsLoading] = useState(true);
  const [metricsError, setMetricsError] = useState<string | null>(null);

  const loadConfigs = useCallback(async () => {
    setConfigsLoading(true);
    setConfigError(null);
    try {
      const list = await fetchLLMConfigs();
      setConfigs(list);
    } catch (err) {
      setConfigError(
        err instanceof Error ? err.message : 'Erro ao carregar configurações de LLM.',
      );
    } finally {
      setConfigsLoading(false);
    }
  }, []);

  const loadMetrics = useCallback(async () => {
    setMetricsLoading(true);
    setMetricsError(null);
    try {
      const baseFilters = {
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
      };
      const [summaryRes, dailyRes, byModelRes, toolsRes] = await Promise.all([
        fetchLLMMetricsSummary(baseFilters),
        fetchLLMMetricsDaily({ ...baseFilters, granularity }),
        fetchLLMMetricsByModel(baseFilters),
        fetchLLMMetricsTools(baseFilters),
      ]);
      setSummary(summaryRes);
      setDaily(dailyRes);
      setByModel(byModelRes);
      setTools(toolsRes);
    } catch (err) {
      setMetricsError(err instanceof Error ? err.message : 'Erro ao carregar métricas de LLM.');
    } finally {
      setMetricsLoading(false);
    }
  }, [dateFrom, dateTo, granularity]);

  useEffect(() => {
    void loadConfigs();
  }, [loadConfigs]);

  useEffect(() => {
    void loadMetrics();
  }, [loadMetrics]);

  const handleSaveConfig = async (
    payload: LLMConfigCreatePayload | LLMConfigUpdatePayload,
    configId?: string,
  ) => {
    setConfigFeedback(null);
    if (configId) {
      await updateLLMConfig(configId, payload as LLMConfigUpdatePayload);
      setConfigFeedback('Configuração de LLM atualizada.');
    } else {
      await createLLMConfig(payload as LLMConfigCreatePayload);
      setConfigFeedback('Provedor de LLM adicionado.');
    }
    await loadConfigs();
  };

  const handleTestConfig = async (configId: string) => {
    setTestingId(configId);
    setConfigError(null);
    try {
      const result = await testLLMConfig(configId);
      setTestResults((prev) => ({ ...prev, [configId]: result }));
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Erro ao testar provedor de LLM.');
    } finally {
      setTestingId(null);
    }
  };

  const handleToggleActive = async (config: LLMConfig) => {
    setTogglingId(config.id);
    setConfigError(null);
    try {
      await updateLLMConfig(config.id, { is_active: !config.is_active });
      await loadConfigs();
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Erro ao alterar status do provedor.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeleteConfig = async (config: LLMConfig) => {
    if (!window.confirm(`Excluir a configuração "${config.name}"?`)) {
      return;
    }
    setDeletingId(config.id);
    setConfigError(null);
    setConfigFeedback(null);
    try {
      await deleteLLMConfig(config.id);
      setConfigFeedback(`Configuração "${config.name}" removida.`);
      await loadConfigs();
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Erro ao excluir configuração.');
    } finally {
      setDeletingId(null);
    }
  };

  const chartDailyData = daily.map((row) => ({
    ...row,
    label: formatShortDateBR(row.bucket),
  }));

  return (
    <div className="mx-auto max-w-6xl space-y-8 p-4 sm:p-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <Settings className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-white">
              Configurações e Métricas de LLM
            </h1>
            <p className="text-sm text-slate-400">
              Provedores de modelo (fallback), consumo de tokens, custo e latência
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            void loadConfigs();
            void loadMetrics();
          }}
          className="inline-flex items-center gap-2 self-start rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800 sm:self-auto"
        >
          <RefreshCw
            className={`h-4 w-4 ${configsLoading || metricsLoading ? 'animate-spin' : ''}`}
          />
          Atualizar tudo
        </button>
      </div>

      {/* Section 0: Account, Telegram Link & Password */}
      <AccountSecuritySection />

      {/* Section 1: LLM Provider Configs */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">
              Provedores de LLM (Fallback)
            </h2>
            <p className="text-xs text-slate-400">
              As chaves de API são criptografadas no servidor e exibidas apenas com os 4 últimos
              dígitos.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setEditingConfig(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-2 self-start rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 sm:self-auto"
          >
            <Plus className="h-4 w-4" />
            Novo provedor
          </button>
        </div>

        {configError && (
          <div className="flex items-start gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{configError}</span>
          </div>
        )}

        {configFeedback && (
          <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-200">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>{configFeedback}</span>
          </div>
        )}

        {configsLoading && configs.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center text-sm text-slate-400">
            Carregando configurações de LLM...
          </div>
        ) : configs.length === 0 ? (
          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6 text-center">
            <Bot className="mx-auto h-9 w-9 text-amber-400" />
            <p className="mt-2 text-sm font-semibold text-amber-200">
              Nenhum provedor de LLM configurado
            </p>
            <p className="mt-1 text-xs text-amber-100/80">
              Para conversar com o Otto (Web ou Telegram), é obrigatório cadastrar pelo menos um
              provedor ativo com sua própria chave de API.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {!configs.some((c) => c.is_active) && (
              <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  Todos os seus provedores estão inativos. O Otto está pausado até que você ative
                  ao menos um provedor abaixo.
                </span>
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {configs.map((cfg) => {
              const testRes = testResults[cfg.id];
              return (
                <div
                  key={cfg.id}
                  className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-300">
                            #{cfg.priority}
                          </span>
                          <h3 className="truncate text-base font-semibold text-white">
                            {cfg.name}
                          </h3>
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${
                              cfg.is_active
                                ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
                                : 'bg-slate-700/40 text-slate-400 ring-slate-600/40'
                            }`}
                          >
                            {cfg.is_active ? 'Ativo' : 'Inativo'}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs text-slate-400">
                          {cfg.provider} · {cfg.base_url}
                        </p>
                      </div>

                      <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs font-mono text-slate-300">
                        <KeyRound className="h-3 w-3 text-emerald-400" />
                        {cfg.api_key_masked}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3 text-xs sm:grid-cols-3">
                      <div>
                        <span className="block text-slate-500">Chat</span>
                        <span className="font-medium text-slate-200">{cfg.chat_model}</span>
                      </div>
                      <div>
                        <span className="block text-slate-500">Visão</span>
                        <span className="font-medium text-slate-200">
                          {cfg.vision_model || '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-slate-500">Transcrição</span>
                        <span className="font-medium text-slate-200">
                          {cfg.transcription_model || '—'}
                        </span>
                      </div>
                    </div>

                    {testRes && (
                      <div
                        className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
                          testRes.ok
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                            : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                        }`}
                      >
                        <span className="truncate pr-2">
                          {testRes.ok
                            ? 'Conexão validada com sucesso'
                            : `Falha no teste: ${testRes.error ?? 'erro desconhecido'}`}
                        </span>
                        <span className="shrink-0 font-mono">{testRes.latency_ms} ms</span>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 pt-3">
                    <button
                      type="button"
                      onClick={() => void handleTestConfig(cfg.id)}
                      disabled={testingId === cfg.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5 text-emerald-400" />
                      {testingId === cfg.id ? 'Testando...' : 'Testar'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleActive(cfg)}
                      disabled={togglingId === cfg.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Power className="h-3.5 w-3.5" />
                      {cfg.is_active ? 'Desativar' : 'Ativar'}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingConfig(cfg);
                        setModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Editar
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDeleteConfig(cfg)}
                      disabled={deletingId === cfg.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Excluir
                    </button>
                  </div>
                </div>
              );
            })}
            </div>
          </div>
        )}
      </section>

      {/* Section 2: LLM Metrics */}
      <section className="space-y-5 border-t border-slate-800 pt-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">
              Métricas de Uso e Desempenho
            </h2>
            <p className="text-xs text-slate-400">
              Consumo de tokens, custo estimado, latência e uso de ferramentas nas suas conversas
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="mb-1 block text-xs text-slate-400">De</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-slate-400">Até</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-slate-400">Agrupamento</label>
              <select
                value={granularity}
                onChange={(e) => setGranularity(e.target.value as LLMMetricsGranularity)}
                className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                {GRANULARITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {metricsError && (
          <div className="flex items-start gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{metricsError}</span>
          </div>
        )}

        {/* Summary Cards */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span>Chamadas LLM</span>
              <Activity className="h-4 w-4 text-emerald-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-white">
              {formatNumberBR(summary?.llm_calls ?? 0)}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Erro: {formatPercent(summary?.call_error_rate)} · Fallback:{' '}
              {formatPercent(summary?.call_fallback_rate)}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span>Tokens consumidos</span>
              <Cpu className="h-4 w-4 text-sky-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-white">
              {formatNumberBR(summary?.total_tokens ?? 0)}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Prompt: {formatNumberBR(summary?.prompt_tokens ?? 0)} · Resp.:{' '}
              {formatNumberBR(summary?.completion_tokens ?? 0)}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span>Custo estimado</span>
              <Coins className="h-4 w-4 text-amber-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-white">
              {formatUSD(summary?.estimated_cost_usd ?? 0)}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Execuções do agente: {formatNumberBR(summary?.runs ?? 0)}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span>Latência média / P95</span>
              <Clock className="h-4 w-4 text-purple-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-white">
              {formatMs(summary?.avg_latency_ms)}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              P95: {formatMs(summary?.p95_latency_ms)}
            </p>
          </div>
        </div>

        {/* Charts Row */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Daily Tokens Chart */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 lg:col-span-2">
            <h3 className="text-sm font-semibold text-white">Consumo de tokens ao longo do tempo</h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Distribuição entre tokens de prompt e resposta
            </p>

            {chartDailyData.length === 0 ? (
              <div className="flex h-64 items-center justify-center text-sm text-slate-500">
                Sem dados de chamadas no período selecionado.
              </div>
            ) : (
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartDailyData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="label" stroke="#94a3b8" fontSize={12} />
                    <YAxis stroke="#94a3b8" fontSize={12} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '0.75rem',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar
                      dataKey="prompt_tokens"
                      name="Prompt"
                      stackId="tokens"
                      fill="#38bdf8"
                      radius={[0, 0, 0, 0]}
                    />
                    <Bar
                      dataKey="completion_tokens"
                      name="Resposta"
                      stackId="tokens"
                      fill="#10b981"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Tools Usage */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Ferramentas mais usadas</h3>
              <Wrench className="h-4 w-4 text-slate-400" />
            </div>
            <p className="mt-0.5 text-xs text-slate-400">Chamadas de tools pelo agente</p>

            {tools.length === 0 ? (
              <div className="flex h-64 items-center justify-center text-sm text-slate-500">
                Nenhuma ferramenta utilizada no período.
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {tools.slice(0, 8).map((tool) => {
                  const maxUses = Math.max(...tools.map((t) => t.uses), 1);
                  const pct = Math.round((tool.uses / maxUses) * 100);
                  return (
                    <div key={tool.tool_name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="truncate font-mono text-slate-200">
                          {tool.tool_name}
                        </span>
                        <span className="ml-2 shrink-0 font-semibold text-emerald-400">
                          {formatNumberBR(tool.uses)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* By Model Table */}
        <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/90">
          <div className="border-b border-slate-800 px-5 py-4">
            <h3 className="text-sm font-semibold text-white">Detalhamento por modelo</h3>
          </div>

          {byModel.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">
              Nenhum registro encontrado para o período.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 bg-slate-950/60 text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Provedor / Modelo</th>
                    <th className="px-4 py-3 font-medium">Operação</th>
                    <th className="px-4 py-3 text-right font-medium">Chamadas</th>
                    <th className="px-4 py-3 text-right font-medium">Erros</th>
                    <th className="px-4 py-3 text-right font-medium">Tokens</th>
                    <th className="px-4 py-3 text-right font-medium">Custo (USD)</th>
                    <th className="px-4 py-3 text-right font-medium">Latência méd.</th>
                    <th className="px-4 py-3 text-right font-medium">P95</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-slate-200">
                  {byModel.map((row) => (
                    <tr
                      key={`${row.provider}-${row.model}-${row.operation}`}
                      className="hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3">
                        <span className="font-medium text-white">{row.model}</span>
                        <span className="ml-1.5 text-slate-400">({row.provider})</span>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-300">{row.operation}</td>
                      <td className="px-4 py-3 text-right">{formatNumberBR(row.llm_calls)}</td>
                      <td className="px-4 py-3 text-right">
                        <span className={row.error_calls > 0 ? 'text-rose-400' : 'text-slate-400'}>
                          {formatNumberBR(row.error_calls)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">{formatNumberBR(row.total_tokens)}</td>
                      <td className="px-4 py-3 text-right font-mono">
                        {formatUSD(row.estimated_cost_usd)}
                      </td>
                      <td className="px-4 py-3 text-right">{formatMs(row.avg_latency_ms)}</td>
                      <td className="px-4 py-3 text-right">{formatMs(row.p95_latency_ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <LLMConfigModal
        open={modalOpen}
        editingConfig={editingConfig}
        onClose={() => setModalOpen(false)}
        onSave={handleSaveConfig}
      />
    </div>
  );
}
