import { MessageSquare } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';

export function ChatPage() {
  const { user } = useAuth();

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <MessageSquare className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">Chat com o Agente Financeiro</h1>
            <p className="text-sm text-slate-400">
              Conectado como {user?.name || user?.email || `Usuário ${user?.id}`}
            </p>
          </div>
        </div>

        <p className="mt-5 text-sm leading-relaxed text-slate-300">
          O histórico de conversas, a renderização segura em Markdown e o envio multimodal de texto,
          imagens e áudio serão acoplados nesta página na <strong>Fase 4</strong>.
        </p>
      </div>
    </div>
  );
}
