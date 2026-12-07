import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Bot,
  Clock,
  KeyRound,
  Loader2,
  MessageSquare,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { fetchChatHistory, sendChatMessage } from '../api/chat';
import { fetchLLMStatus } from '../api/llm';
import { useAuth } from '../auth/AuthContext';
import { ChatComposer, type ComposerAttachment } from '../components/chat/ChatComposer';
import { ChatMessageBubble } from '../components/chat/ChatMessageBubble';
import type { ChatMessage } from '../types/chat';
import type { LLMStatus } from '../types/llm';

const QUICK_SUGGESTIONS = [
  'Gastei R$ 45 no almoço hoje',
  'Quanto gastei este mês?',
  'Quais são minhas pendências?',
];

export function ChatPage() {
  const { user } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingTransactionId, setPendingTransactionId] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [llmStatus, setLlmStatus] = useState<LLMStatus | null>(null);
  const [loadingLlmStatus, setLoadingLlmStatus] = useState(true);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const previewUrlsRef = useRef<string[]>([]);
  const initialLoadDoneRef = useRef(false);

  const loadLlmStatus = useCallback(async () => {
    setLoadingLlmStatus(true);
    try {
      const status = await fetchLLMStatus();
      setLlmStatus(status);
    } catch {
      setLlmStatus(null);
    } finally {
      setLoadingLlmStatus(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      const data = await fetchChatHistory({ limit: 100 });
      setPendingTransactionId(data.pending_transaction_id);
      setMessages(data.messages);
    } catch (err) {
      setHistoryError(
        err instanceof Error ? err.message : 'Não foi possível carregar o histórico.',
      );
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
    void loadLlmStatus();
  }, [loadHistory, loadLlmStatus]);

  useEffect(() => {
    return () => {
      previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      previewUrlsRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (loadingHistory) {
      return;
    }
    const behavior: ScrollBehavior = initialLoadDoneRef.current ? 'smooth' : 'auto';
    initialLoadDoneRef.current = true;
    messagesEndRef.current?.scrollIntoView({ behavior });
  }, [messages, sending, loadingHistory]);

  async function handleSend({
    message,
    attachment,
  }: {
    message: string;
    attachment: ComposerAttachment | null;
  }) {
    const trimmed = message.trim();
    if (!trimmed && !attachment) {
      return;
    }

    if (attachment?.previewUrl) {
      previewUrlsRef.current.push(attachment.previewUrl);
    }

    const optimisticId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimisticUserMsg: ChatMessage = {
      id: optimisticId,
      role: 'user',
      content:
        trimmed ||
        (attachment?.kind === 'audio'
          ? 'Áudio enviado para transcrição'
          : 'Imagem enviada para análise'),
      input_type: attachment?.kind ?? 'text',
      created_at: new Date().toISOString(),
      attachmentName: attachment?.file.name,
      attachmentKind: attachment?.kind,
      previewUrl: attachment?.previewUrl,
    };

    setMessages((prev) => [...prev, optimisticUserMsg]);
    setSending(true);

    try {
      const response = await sendChatMessage({
        message: trimmed || undefined,
        file: attachment?.file ?? null,
        fileName: attachment?.file.name,
      });

      setPendingTransactionId(
        response.transaction && response.transaction.status === 'pendente'
          ? response.transaction.id
          : null,
      );

      if (response.transcript && !trimmed) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === optimisticId ? { ...m, content: response.transcript as string } : m,
          ),
        );
      }

      const assistantMsg: ChatMessage = {
        id: `assistant-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'assistant',
        content: response.reply,
        input_type: 'text',
        metadata: {
          actions: response.actions,
          transaction: response.transaction,
        },
        created_at: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const errorDetail =
        err instanceof Error ? err.message : 'Não foi possível enviar a mensagem.';
      const errorMsg: ChatMessage = {
        id: `error-${Date.now()}`,
        role: 'assistant',
        content: errorDetail,
        created_at: new Date().toISOString(),
        isError: true,
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setSending(false);
    }
  }

  const hasChatProvider = Boolean(llmStatus?.has_chat);
  const composerDisabled = loadingHistory || loadingLlmStatus || !hasChatProvider;

  return (
    <div className="flex h-full flex-col bg-slate-950">
      {/* Header */}
      <header className="shrink-0 border-b border-slate-800 bg-slate-900/70 px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <MessageSquare className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-white sm:text-base">
                Otto
              </h1>
              <p className="truncate text-xs text-slate-400">
                {user?.name || user?.email || 'Sessão autenticada'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {pendingTransactionId && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300">
                <Clock className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Transação pendente</span>
                <span className="sm:hidden">Pendente</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => {
                void loadHistory();
                void loadLlmStatus();
              }}
              disabled={loadingHistory || loadingLlmStatus || sending}
              title="Recarregar histórico"
              aria-label="Recarregar histórico"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-400 transition hover:border-slate-700 hover:text-slate-200 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingHistory || loadingLlmStatus ? 'animate-spin' : ''}`}
              />
            </button>
          </div>
        </div>
      </header>

      {/* Messages area */}
      <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto flex max-w-4xl flex-col gap-4">
          {loadingHistory ? (
            <div className="flex flex-col items-center justify-center py-16 text-slate-400">
              <Loader2 className="mb-3 h-6 w-6 animate-spin text-emerald-400" />
              <p className="text-sm">Carregando histórico da conversa...</p>
            </div>
          ) : historyError ? (
            <div className="mx-auto max-w-md rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-center">
              <AlertCircle className="mx-auto mb-2 h-6 w-6 text-rose-400" />
              <p className="text-sm text-rose-200">{historyError}</p>
              <button
                type="button"
                onClick={() => void loadHistory()}
                className="mt-3 rounded-xl bg-rose-600 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-rose-500"
              >
                Tentar novamente
              </button>
            </div>
          ) : messages.length === 0 ? (
            <div className="mx-auto my-8 max-w-lg rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
                <Sparkles className="h-6 w-6" />
              </div>
              <h2 className="text-base font-semibold text-white">
                Comece uma conversa com o emcache
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                Registre gastos e receitas por texto, envie fotos de comprovantes ou grave um
                áudio. Você também pode consultar seus gastos e pendências.
              </p>

              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {QUICK_SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    disabled={sending || !hasChatProvider}
                    onClick={() =>
                      void handleSend({ message: suggestion, attachment: null })
                    }
                    className="rounded-xl border border-slate-700/80 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300 transition hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-200 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => <ChatMessageBubble key={msg.id} message={msg} />)
          )}

          {sending && (
            <div className="flex w-full justify-start gap-2.5">
              <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                <Bot className="h-4 w-4" />
              </div>
              <div className="flex items-center gap-2 rounded-2xl rounded-tl-sm border border-slate-800 bg-slate-900/95 px-4 py-3 text-xs text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                <span>Otto processando...</span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>

      {!loadingLlmStatus && llmStatus && !llmStatus.has_chat && (
        <div className="border-t border-amber-500/30 bg-amber-500/10 px-4 py-3 sm:px-6">
          <div className="mx-auto flex max-w-4xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 text-xs text-amber-100">
              <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div>
                <p className="font-semibold text-amber-200">
                  Chave de API necessária para conversar com o Otto
                </p>
                <p className="mt-0.5 text-amber-100/80">
                  Para conversar com o Otto, cadastre sua própria chave de API de um provedor de
                  IA (OpenAI, Groq, Gemini, OpenRouter, etc.).
                </p>
              </div>
            </div>
            <Link
              to="/settings"
              className="inline-flex shrink-0 items-center justify-center gap-1.5 self-start rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-300 sm:self-auto"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Configurar chave de API
            </Link>
          </div>
        </div>
      )}

      {/* Multimodal composer */}
      <ChatComposer
        disabled={composerDisabled}
        sending={sending}
        hasVision={llmStatus?.has_vision ?? true}
        hasTranscription={llmStatus?.has_transcription ?? true}
        placeholder={
          !loadingLlmStatus && !hasChatProvider
            ? 'Cadastre uma chave de API em Configurações para enviar mensagens...'
            : undefined
        }
        onSend={handleSend}
      />
    </div>
  );
}
