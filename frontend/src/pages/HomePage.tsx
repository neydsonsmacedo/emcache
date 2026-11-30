import { LogOut, UserCheck } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';

export function HomePage() {
  const { user, logout } = useAuth();

  return (
    <div className="min-h-screen bg-slate-950 p-6 text-slate-100">
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <UserCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-white">
                Sessão autenticada
              </h1>
              <p className="text-sm text-slate-400">
                {user?.name || user?.email || `Usuário ${user?.id}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-sm font-medium text-slate-200 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-200"
          >
            <LogOut className="h-4 w-4" />
            Sair
          </button>
        </div>

        <div className="mt-6 space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm">
          <div className="flex justify-between">
            <span className="text-slate-400">ID</span>
            <span className="font-mono text-xs text-slate-200">{user?.id}</span>
          </div>
          {user?.email && (
            <div className="flex justify-between">
              <span className="text-slate-400">E-mail</span>
              <span className="text-slate-200">{user.email}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-slate-400">Canais vinculados</span>
            <span className="text-slate-200">
              {user?.identities && user.identities.length > 0
                ? user.identities.map((i) => i.username ? `${i.channel} (@${i.username})` : i.channel).join(', ')
                : 'Nenhum'}
            </span>
          </div>
        </div>

        <p className="mt-4 text-xs text-slate-500">
          Fundação de autenticação pronta. O layout lateral persistente (Fase 3) e o Chat com o agente (Fase 4) serão acoplados aqui.
        </p>
      </div>
    </div>
  );
}
