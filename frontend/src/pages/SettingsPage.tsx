import { Settings } from 'lucide-react';

export function SettingsPage() {
  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <Settings className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">Configurações e Métricas de LLM</h1>
            <p className="text-sm text-slate-400">Provedores de modelo, consumo, custo e latência</p>
          </div>
        </div>

        <p className="mt-5 text-sm leading-relaxed text-slate-300">
          A gestão de configurações de LLM (com chaves mascaradas) e o painel de métricas de uso
          serão implementados na <strong>Fase 6</strong>.
        </p>
      </div>
    </div>
  );
}
