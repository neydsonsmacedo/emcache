import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  CreditCard,
  LayoutDashboard,
  RefreshCw,
  Scale,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fetchAnalyticsByCategory,
  fetchAnalyticsByInstitution,
  fetchAnalyticsCashflow,
  fetchAnalyticsSummary,
  fetchInstitutions,
  type AnalyticsFilterParams,
} from '../api/finance';
import type {
  AnalyticsPeriod,
  AnalyticsSummary,
  CashflowBucket,
  CashflowGranularity,
  CategoryBreakdownItem,
  EntryType,
  Institution,
  InstitutionBreakdownItem,
} from '../types/finance';
import { formatCentsBRL, formatDateBR, formatShortDateBR } from '../utils/format';

const CATEGORY_COLORS = [
  '#10b981', // emerald-500
  '#38bdf8', // sky-400
  '#f59e0b', // amber-500
  '#a855f7', // purple-500
  '#f43f5e', // rose-500
  '#14b8a6', // teal-500
  '#6366f1', // indigo-500
  '#ec4899', // pink-500
  '#84cc16', // lime-500
  '#64748b', // slate-500
];

const PERIOD_OPTIONS: Array<{ value: AnalyticsPeriod | ''; label: string }> = [
  { value: 'month', label: 'Este mês' },
  { value: 'week', label: 'Esta semana' },
  { value: 'day', label: 'Hoje' },
  { value: '', label: 'Todo período' },
  { value: 'custom', label: 'Personalizado' },
];

const GRANULARITY_OPTIONS: Array<{ value: CashflowGranularity; label: string }> = [
  { value: 'day', label: 'Dia' },
  { value: 'week', label: 'Semana' },
  { value: 'month', label: 'Mês' },
];

function formatReaisAxis(value: number): string {
  if (Math.abs(value) >= 1000) {
    return `R$ ${(value / 1000).toFixed(1).replace('.', ',')}k`;
  }
  return `R$ ${value.toFixed(0)}`;
}

function formatReaisTooltip(value: unknown): string {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    return '—';
  }
  return formatCentsBRL(Math.round(numeric * 100));
}

export function DashboardPage() {
  const [period, setPeriod] = useState<AnalyticsPeriod | ''>('month');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [institutionId, setInstitutionId] = useState('');
  const [granularity, setGranularity] = useState<CashflowGranularity>('day');
  const [categoryType, setCategoryType] = useState<EntryType>('DEBIT');

  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [byCategory, setByCategory] = useState<CategoryBreakdownItem[]>([]);
  const [byInstitution, setByInstitution] = useState<InstitutionBreakdownItem[]>([]);
  const [cashflow, setCashflow] = useState<CashflowBucket[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchInstitutions()
      .then((list) => {
        if (active) setInstitutions(list);
      })
      .catch(() => {
        // Non-blocking: institution dropdown simply remains empty
      });
    return () => {
      active = false;
    };
  }, []);

  const filters: AnalyticsFilterParams = useMemo(() => {
    const base: AnalyticsFilterParams = {};
    if (period) base.period = period;
    if (period === 'custom') {
      if (dateFrom) base.date_from = dateFrom;
      if (dateTo) base.date_to = dateTo;
    }
    if (institutionId) base.institution_id = institutionId;
    return base;
  }, [period, dateFrom, dateTo, institutionId]);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [summaryRes, categoryRes, institutionRes, cashflowRes] = await Promise.all([
        fetchAnalyticsSummary(filters),
        fetchAnalyticsByCategory(filters, categoryType),
        fetchAnalyticsByInstitution({
          period: filters.period,
          date_from: filters.date_from,
          date_to: filters.date_to,
        }),
        fetchAnalyticsCashflow(filters, granularity),
      ]);
      setSummary(summaryRes);
      setByCategory(categoryRes);
      setByInstitution(institutionRes);
      setCashflow(cashflowRes);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível carregar os dados do dashboard.',
      );
    } finally {
      setLoading(false);
    }
  }, [filters, categoryType, granularity]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const cashflowChartData = useMemo(
    () =>
      cashflow.map((item) => ({
        label: formatShortDateBR(item.bucket_date),
        fullDate: formatDateBR(item.bucket_date),
        receitas: item.income_cents / 100,
        despesas: item.expense_cents / 100,
        liquido: item.net_cents / 100,
      })),
    [cashflow],
  );

  const categoryTotalCents = useMemo(
    () => byCategory.reduce((acc, item) => acc + item.total_cents, 0),
    [byCategory],
  );

  const categoryChartData = useMemo(
    () =>
      byCategory.map((item) => ({
        name: item.category,
        value: item.total_cents / 100,
        totalCents: item.total_cents,
        count: item.transaction_count,
        percent:
          categoryTotalCents > 0 ? Math.round((item.total_cents / categoryTotalCents) * 100) : 0,
      })),
    [byCategory, categoryTotalCents],
  );

  const topCategoryChartData = useMemo(
    () => categoryChartData.slice(0, 5),
    [categoryChartData],
  );

  const institutionChartData = useMemo(
    () =>
      byInstitution.map((item) => ({
        name: item.institution_name,
        receitas: item.total_income_cents / 100,
        despesas: item.total_expense_cents / 100,
        count: item.transaction_count,
      })),
    [byInstitution],
  );

  const handlePeriodChange = (next: AnalyticsPeriod | '') => {
    setPeriod(next);
    if (next !== 'custom') {
      setDateFrom('');
      setDateTo('');
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
      {/* Header + Filters */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-xl">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <LayoutDashboard className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-white">Dashboard Financeiro</h1>
              <p className="text-sm text-slate-400">
                Saldos consolidados, fluxo de caixa, categorias e instituições
                {summary?.period.date_from || summary?.period.date_to ? (
                  <span className="ml-2 text-xs text-slate-500">
                    ({formatDateBR(summary.period.date_from)} até{' '}
                    {formatDateBR(summary.period.date_to)})
                  </span>
                ) : null}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadDashboard()}
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 self-start rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800 hover:text-white disabled:opacity-50 lg:self-auto"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>

        {/* Filter bar */}
        <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-slate-800/80 pt-4">
          <div className="flex flex-wrap gap-1.5">
            {PERIOD_OPTIONS.map((opt) => {
              const active = period === opt.value;
              return (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => handlePeriodChange(opt.value)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                      : 'bg-slate-800/70 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {period === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-slate-400">
                <Calendar className="h-3.5 w-3.5" />
                De
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                />
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-400">
                Até
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                />
              </label>
            </div>
          )}

          <div className="ml-auto flex items-center gap-2">
            <label htmlFor="dashboard-institution" className="text-xs text-slate-400">
              Instituição:
            </label>
            <select
              id="dashboard-institution"
              value={institutionId}
              onChange={(e) => setInstitutionId(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              <option value="">Todas</option>
              {institutions.map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.name}
                </option>
              ))}
            </select>
          </div>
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
            onClick={() => void loadDashboard()}
            className="rounded-lg bg-rose-500/20 px-3 py-1 text-xs font-medium text-rose-100 hover:bg-rose-500/30"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Saldo Consolidado</span>
            <Wallet className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-white">
            {summary ? formatCentsBRL(summary.balances.consolidated_balance_cents) : '—'}
          </p>
          <p className="mt-1.5 text-xs text-slate-400">
            Bancos: {summary ? formatCentsBRL(summary.balances.bank_balance_cents) : '—'} •
            Carteiras:{' '}
            {summary ? formatCentsBRL(summary.balances.manual_wallets_balance_cents) : '—'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Receitas no Período</span>
            <ArrowUpRight className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-400">
            {summary ? formatCentsBRL(summary.period.total_income_cents) : '—'}
          </p>
          <p className="mt-1.5 text-xs text-slate-400">
            {summary ? `${summary.period.transaction_count} transações no período` : 'Carregando...'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Despesas no Período</span>
            <ArrowDownRight className="h-4 w-4 text-rose-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-400">
            {summary ? formatCentsBRL(summary.period.total_expense_cents) : '—'}
          </p>
          <p className="mt-1.5 flex items-center gap-1 text-xs text-slate-400">
            <CreditCard className="h-3.5 w-3.5 text-slate-500" />
            Cartão atual:{' '}
            {summary ? formatCentsBRL(summary.balances.credit_card_balance_cents) : '—'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-lg">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Resultado do Período</span>
            <Scale className="h-4 w-4 text-sky-400" />
          </div>
          <p
            className={`mt-2 text-2xl font-bold ${
              (summary?.period.net_cents ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {summary ? formatCentsBRL(summary.period.net_cents) : '—'}
          </p>
          <p className="mt-1.5 text-xs text-slate-400">
            {summary && summary.period.pending_manual_count > 0 ? (
              <Link
                to="/transactions"
                className="font-medium text-amber-400 underline-offset-2 hover:underline"
              >
                {summary.period.pending_manual_count} lançamento(s) pendente(s)
              </Link>
            ) : (
              `Patrimônio líquido: ${summary ? formatCentsBRL(summary.balances.net_balance_cents) : '—'}`
            )}
          </p>
        </div>
      </div>

      {/* Cashflow Chart */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-xl">
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">Fluxo de Caixa</h2>
            <p className="text-xs text-slate-400">
              Comparativo de receitas e despesas ao longo do período
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-slate-950 p-1 ring-1 ring-slate-800">
            {GRANULARITY_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setGranularity(opt.value)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  granularity === opt.value
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {cashflowChartData.length === 0 ? (
          <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-800 text-sm text-slate-500">
            {loading ? 'Carregando fluxo de caixa...' : 'Nenhuma movimentação encontrada para o período.'}
          </div>
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={cashflowChartData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="label" stroke="#94a3b8" fontSize={12} />
                <YAxis stroke="#94a3b8" fontSize={12} tickFormatter={formatReaisAxis} width={76} />
                <Tooltip
                  cursor={false}
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: '0.75rem',
                    color: '#f8fafc',
                    fontSize: '12px',
                  }}
                  labelStyle={{ color: '#cbd5e1', fontWeight: 600 }}
                  labelFormatter={(_, payload) => payload?.[0]?.payload?.fullDate ?? ''}
                  formatter={(value, name) => [
                    formatReaisTooltip(value),
                    name === 'receitas' ? 'Receitas' : 'Despesas',
                  ]}
                />
                <Legend
                  formatter={(value) => (value === 'receitas' ? 'Receitas' : 'Despesas')}
                />
                <Bar dataKey="receitas" fill="#10b981" radius={[6, 6, 0, 0]} maxBarSize={38} />
                <Bar dataKey="despesas" fill="#f43f5e" radius={[6, 6, 0, 0]} maxBarSize={38} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Category & Institution Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* By Category */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-xl">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-white">Por Categoria</h2>
              <p className="text-xs text-slate-400">Top 5 categorias no período</p>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-950 p-1 ring-1 ring-slate-800">
              <button
                type="button"
                onClick={() => setCategoryType('DEBIT')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  categoryType === 'DEBIT'
                    ? 'bg-rose-500/20 text-rose-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Despesas
              </button>
              <button
                type="button"
                onClick={() => setCategoryType('CREDIT')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  categoryType === 'CREDIT'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Receitas
              </button>
            </div>
          </div>

          {categoryChartData.length === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-800 text-sm text-slate-500">
              {loading ? 'Carregando categorias...' : 'Sem dados de categoria para exibir.'}
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={topCategoryChartData}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis
                    type="number"
                    stroke="#94a3b8"
                    fontSize={12}
                    tickFormatter={formatReaisAxis}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    stroke="#94a3b8"
                    fontSize={12}
                    width={120}
                  />
                  <Tooltip
                    cursor={false}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.75rem',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                    labelStyle={{ color: '#cbd5e1', fontWeight: 600 }}
                    itemStyle={{ color: '#f8fafc' }}
                    formatter={(value) => [formatReaisTooltip(value), 'Total']}
                  />
                  <Bar dataKey="value" radius={[0, 6, 6, 0]} maxBarSize={22}>
                    {topCategoryChartData.map((entry, idx) => (
                      <Cell
                        key={entry.name}
                        fill={CATEGORY_COLORS[idx % CATEGORY_COLORS.length]}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* By Institution */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-xl">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-white">Por Instituição</h2>
            <p className="text-xs text-slate-400">
              Receitas e despesas agrupadas por banco ou carteira
            </p>
          </div>

          {institutionChartData.length === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-800 text-sm text-slate-500">
              {loading ? 'Carregando instituições...' : 'Sem dados por instituição para exibir.'}
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={institutionChartData}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis type="number" stroke="#94a3b8" fontSize={12} tickFormatter={formatReaisAxis} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    stroke="#94a3b8"
                    fontSize={12}
                    width={110}
                  />
                  <Tooltip
                    cursor={false}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '0.75rem',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                    labelStyle={{ color: '#cbd5e1', fontWeight: 600 }}
                    formatter={(value, name) => [
                      formatReaisTooltip(value),
                      name === 'receitas' ? 'Receitas' : 'Despesas',
                    ]}
                  />
                  <Legend
                    formatter={(value) => (value === 'receitas' ? 'Receitas' : 'Despesas')}
                  />
                  <Bar dataKey="receitas" fill="#10b981" radius={[0, 6, 6, 0]} maxBarSize={20} />
                  <Bar dataKey="despesas" fill="#f43f5e" radius={[0, 6, 6, 0]} maxBarSize={20} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Category Breakdown Card */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-xl">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">Detalhamento por Categoria</h2>
            <p className="text-xs text-slate-400">
              Todas as categorias de {categoryType === 'DEBIT' ? 'despesas' : 'receitas'} no período
            </p>
          </div>
          <span className="text-xs font-medium text-slate-400">
            Total: <strong className="text-white">{formatCentsBRL(categoryTotalCents)}</strong>
          </span>
        </div>

        {categoryChartData.length === 0 ? (
          <div className="flex h-28 items-center justify-center rounded-xl border border-dashed border-slate-800 text-sm text-slate-500">
            {loading ? 'Carregando categorias...' : 'Sem categorias para exibir no período.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {categoryChartData.map((item, idx) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/70 px-3.5 py-2.5 text-xs ring-1 ring-slate-800/80"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: CATEGORY_COLORS[idx % CATEGORY_COLORS.length],
                    }}
                  />
                  <span className="truncate font-medium text-slate-200">{item.name}</span>
                  <span className="shrink-0 text-slate-500">({item.count})</span>
                </div>
                <div className="flex shrink-0 items-center gap-2 text-right">
                  <span className="font-semibold text-white">
                    {formatCentsBRL(item.totalCents)}
                  </span>
                  <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[11px] text-slate-300">
                    {item.percent}%
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
