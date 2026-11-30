import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Mic,
  User,
} from 'lucide-react';
import type { ChatMessage, ChatTransactionMeta } from '../../types/chat';

interface ChatMessageBubbleProps {
  message: ChatMessage;
}

function formatMessageTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function formatCurrencyBRL(value: number | string | undefined): string | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const num = typeof value === 'number' ? value : Number(value);
  if (Number.isNaN(num)) {
    return null;
  }
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(num);
}

const markdownComponents: Components = {
  p: ({ children }) => <p className="mb-2 last:mb-0 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="mb-2 list-disc space-y-1 pl-5 last:mb-0">{children}</ul>,
  ol: ({ children }) => <ol className="mb-2 list-decimal space-y-1 pl-5 last:mb-0">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
  em: ({ children }) => <em className="italic text-slate-200">{children}</em>,
  h1: ({ children }) => <h1 className="mb-2 mt-1 text-base font-bold text-white">{children}</h1>,
  h2: ({ children }) => <h2 className="mb-1.5 mt-1 text-sm font-bold text-white">{children}</h2>,
  h3: ({ children }) => <h3 className="mb-1 mt-1 text-sm font-semibold text-slate-100">{children}</h3>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-emerald-500/50 pl-3 text-slate-300 italic">
      {children}
    </blockquote>
  ),
  code: ({ className, children }) => {
    const isBlock = Boolean(className);
    if (isBlock) {
      return (
        <code className="block overflow-x-auto rounded-lg bg-slate-950 p-3 font-mono text-xs text-emerald-300">
          {children}
        </code>
      );
    }
    return (
      <code className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-xs text-emerald-300">
        {children}
      </code>
    );
  },
  pre: ({ children }) => <pre className="my-2 overflow-x-auto rounded-lg">{children}</pre>,
  a: ({ href, children }) => {
    const safeHref = href && /^https?:\/\//i.test(href) ? href : undefined;
    if (!safeHref) {
      return <span className="underline decoration-slate-500">{children}</span>;
    }
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className="text-emerald-400 underline decoration-emerald-500/40 underline-offset-2 hover:text-emerald-300"
      >
        {children}
      </a>
    );
  },
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-lg border border-slate-800">
      <table className="min-w-full divide-y divide-slate-800 text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-slate-950/70 text-slate-300">{children}</thead>,
  th: ({ children }) => <th className="px-2.5 py-1.5 text-left font-semibold">{children}</th>,
  td: ({ children }) => <td className="border-t border-slate-800/70 px-2.5 py-1.5">{children}</td>,
};

function TransactionMetadataCard({ tx }: { tx: ChatTransactionMeta }) {
  const isPending = tx.status === 'pendente';
  const missingFields = tx.dados_faltantes ?? [];
  const formattedValue = formatCurrencyBRL(tx.valor);

  return (
    <div
      className={`mt-2.5 rounded-xl border px-3 py-2 text-xs ${
        isPending
          ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
          : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-medium">
          {isPending ? (
            <Clock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          )}
          <span>
            {isPending ? 'Transação pendente' : `Transação ${tx.status}`}
          </span>
        </div>

        {formattedValue && (
          <span className="font-semibold tabular-nums">
            {tx.tipo === 'despesa' ? '-' : tx.tipo === 'receita' ? '+' : ''}
            {formattedValue}
          </span>
        )}
      </div>

      {(tx.descricao || tx.categoria) && (
        <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] opacity-90">
          {tx.descricao && <span>{tx.descricao}</span>}
          {tx.categoria && (
            <span className="rounded bg-slate-950/40 px-1.5 py-0.5 text-slate-200">
              {tx.categoria}
            </span>
          )}
        </div>
      )}

      {isPending && missingFields.length > 0 && (
        <p className="mt-1.5 text-[11px] text-amber-200/90">
          <span className="font-medium">Dados faltantes:</span> {missingFields.join(', ')}
        </p>
      )}
    </div>
  );
}

export function ChatMessageBubble({ message }: ChatMessageBubbleProps) {
  const isUser = message.role === 'user';
  const timeLabel = formatMessageTime(message.created_at);
  const transaction = message.metadata?.transaction;
  const mediaKind =
    message.attachmentKind ??
    (message.input_type === 'audio' || message.input_type === 'image'
      ? message.input_type
      : null);

  return (
    <div className={`flex w-full gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}>
      {!isUser && (
        <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
          <Bot className="h-4 w-4" />
        </div>
      )}

      <div
        className={`flex max-w-[85%] flex-col sm:max-w-[75%] ${
          isUser ? 'items-end' : 'items-start'
        }`}
      >
        <div
          className={`rounded-2xl px-4 py-2.5 text-sm shadow-sm ${
            isUser
              ? 'rounded-tr-sm border border-emerald-500/30 bg-emerald-600/20 text-slate-100'
              : message.isError
                ? 'rounded-tl-sm border border-rose-500/40 bg-rose-500/10 text-rose-200'
                : 'rounded-tl-sm border border-slate-800 bg-slate-900/95 text-slate-200'
          }`}
        >
          {mediaKind && (
            <div className="mb-2 flex flex-col gap-2">
              {message.previewUrl && mediaKind === 'image' && (
                <img
                  src={message.previewUrl}
                  alt={message.attachmentName || 'Imagem anexada'}
                  className="max-h-56 w-auto rounded-xl border border-slate-700/60 object-contain"
                />
              )}
              <span className="inline-flex w-fit items-center gap-1.5 rounded-lg bg-slate-950/50 px-2 py-1 text-xs text-slate-300">
                {mediaKind === 'audio' ? (
                  <Mic className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <ImageIcon className="h-3.5 w-3.5 text-emerald-400" />
                )}
                <span>
                  {message.attachmentName || (mediaKind === 'audio' ? 'Áudio enviado' : 'Imagem enviada')}
                </span>
              </span>
            </div>
          )}

          {isUser ? (
            <p className="whitespace-pre-wrap break-words leading-relaxed">{message.content}</p>
          ) : (
            <div className="break-words">
              {message.isError && (
                <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-rose-300">
                  <AlertCircle className="h-3.5 w-3.5" />
                  <span>Erro ao processar</span>
                </div>
              )}
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
                {message.content}
              </ReactMarkdown>
            </div>
          )}

          {!isUser && transaction && <TransactionMetadataCard tx={transaction} />}
        </div>

        {timeLabel && (
          <span className="mt-1 px-1 text-[11px] text-slate-500">{timeLabel}</span>
        )}
      </div>

      {isUser && (
        <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-300">
          <User className="h-4 w-4" />
        </div>
      )}
    </div>
  );
}
