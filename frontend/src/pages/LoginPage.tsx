import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { KeyRound, ShieldCheck, AlertCircle, Loader2, ArrowRight } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';

interface LocationState {
  from?: { pathname?: string };
}

export function LoginPage() {
  const { isAuthenticated, isLoading, loginWithToken } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoAttemptedRef = useRef(false);

  const destination = (location.state as LocationState | null)?.from?.pathname || '/chat';

  useEffect(() => {
    if (isAuthenticated && !isLoading) {
      navigate(destination, { replace: true });
    }
  }, [isAuthenticated, isLoading, navigate, destination]);

  useEffect(() => {
    if (autoAttemptedRef.current) {
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('token');
    if (!urlToken) {
      return;
    }

    autoAttemptedRef.current = true;
    // Remove the one-time token from the URL immediately to prevent history/Referer leaks.
    window.history.replaceState(null, '', window.location.pathname);

    setSubmitting(true);
    setError(null);
    void loginWithToken(urlToken)
      .then(() => {
        navigate(destination, { replace: true });
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError) {
          setError(err.detail);
        } else {
          setError('Não foi possível validar o token temporário.');
        }
      })
      .finally(() => {
        setSubmitting(false);
      });
  }, [destination, loginWithToken, navigate]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = token.trim();
    if (trimmed.length < 8) {
      setError('Cole um token temporário válido (mínimo de 8 caracteres).');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await loginWithToken(trimmed);
      navigate(destination, { replace: true });
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        setError(err.detail);
      } else {
        setError('Erro de conexão ao validar o token. Tente novamente.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/90 p-8 shadow-2xl shadow-black/50">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">emcache</h1>
            <p className="text-xs text-slate-400">Acesso seguro por token temporário</p>
          </div>
        </div>

        <p className="mb-6 text-sm leading-relaxed text-slate-300">
          Para acessar seus dados financeiros, gere um token temporário no bot do Telegram com{' '}
          <code className="rounded bg-slate-800 px-1.5 py-0.5 text-xs text-emerald-300">
            /entrar
          </code>{' '}
          (ou via CLI em ambiente local) e cole abaixo.
        </p>

        {error && (
          <div
            role="alert"
            className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-3 text-sm text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="temp-token" className="mb-1.5 block text-xs font-medium text-slate-300">
              Token temporário
            </label>
            <div className="relative">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                id="temp-token"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                disabled={submitting}
                placeholder="Cole aqui o token de uso único"
                className="w-full rounded-xl border border-slate-700 bg-slate-950/80 py-2.5 pl-10 pr-4 text-sm text-white placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Validando token...
              </>
            ) : (
              <>
                Entrar
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-500">
          O token é de uso único, expira em poucos minutos e inicia uma sessão protegida por cookie HttpOnly.
        </p>
      </div>
    </div>
  );
}
