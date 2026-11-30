import { LayoutDashboard } from 'lucide-react';

export function DashboardPage() {
  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <LayoutDashboard className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">Dashboard Financeiro</h1>
            <p className="text-sm text-slate-400">Resumo, categorias, instituições e fluxo de caixa</p>
          </div>
        </div>

        <p className="mt-5 text-sm leading-relaxed text-slate-300">
          Os cards de resumo, gráficos com Recharts e filtros de período consumindo{' '}
          <code className="rounded bg-slate-800 px-1.5 py-0.5 text-xs text-emerald-300">
            /api/analytics/*
          </code>{' '}
          serão implementados na <strong>Fase 5</strong>.
        </p>
      </div>
    </div>
  );
}
