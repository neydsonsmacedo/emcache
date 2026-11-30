import { Landmark } from 'lucide-react';

export function OpenFinancePage() {
  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <Landmark className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">Open Finance (Pluggy)</h1>
            <p className="text-sm text-slate-400">Conexões bancárias, contas e sincronização</p>
          </div>
        </div>

        <p className="mt-5 text-sm leading-relaxed text-slate-300">
          O gerenciamento de conexões bancárias, ações de sincronização e a integração com o{' '}
          <strong>Pluggy Connect Widget</strong> serão implementados na <strong>Fase 6</strong>.
        </p>
      </div>
    </div>
  );
}
