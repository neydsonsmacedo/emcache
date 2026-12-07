import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import {
  AlertCircle,
  Image as ImageIcon,
  Loader2,
  Mic,
  Paperclip,
  SendHorizontal,
  Square,
  X,
} from 'lucide-react';
import { MAX_CHAT_UPLOAD_BYTES, validateChatAttachment } from '../../api/chat';

export interface ComposerAttachment {
  file: File;
  kind: 'image' | 'audio';
  previewUrl?: string;
}

interface ChatComposerProps {
  disabled?: boolean;
  sending?: boolean;
  hasVision?: boolean;
  hasTranscription?: boolean;
  placeholder?: string;
  onSend: (payload: { message: string; attachment: ComposerAttachment | null }) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function pickSupportedAudioMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/ogg',
    'audio/mp4',
  ];
  return candidates.find((mime) => MediaRecorder.isTypeSupported(mime));
}

function extensionForMime(mime: string): string {
  const base = mime.split(';')[0].trim().toLowerCase();
  if (base === 'audio/ogg' || base === 'video/ogg' || base === 'application/ogg') {
    return 'ogg';
  }
  if (base === 'audio/mp4') {
    return 'm4a';
  }
  if (base === 'audio/mpeg') {
    return 'mp3';
  }
  return 'webm';
}

export function ChatComposer({
  disabled = false,
  sending = false,
  hasVision = true,
  hasTranscription = true,
  placeholder,
  onSend,
}: ChatComposerProps) {
  const [text, setText] = useState('');
  const [attachment, setAttachment] = useState<ComposerAttachment | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const discardRecordingRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        discardRecordingRef.current = true;
        mediaRecorderRef.current.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  function clearAttachment(revokePreview = true) {
    if (revokePreview && attachment?.previewUrl) {
      URL.revokeObjectURL(attachment.previewUrl);
    }
    setAttachment(null);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setError(null);
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }

    try {
      const { kind } = validateChatAttachment(file);
      if (kind === 'image' && !hasVision) {
        setError('Configure um modelo de visão em Configurações para analisar imagens.');
        return;
      }
      if (kind === 'audio' && !hasTranscription) {
        setError('Configure um modelo de transcrição em Configurações para enviar áudios.');
        return;
      }
      if (attachment?.previewUrl) {
        URL.revokeObjectURL(attachment.previewUrl);
      }
      const previewUrl = kind === 'image' ? URL.createObjectURL(file) : undefined;
      setAttachment({ file, kind, previewUrl });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível anexar o arquivo.');
    }
  }

  async function startRecording() {
    setError(null);
    if (!hasTranscription) {
      setError('Configure um modelo de transcrição em Configurações para enviar áudios.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Gravação de áudio não é suportada neste navegador.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      discardRecordingRef.current = false;

      const mimeType = pickSupportedAudioMime();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        stream.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        setIsRecording(false);
        setRecordingSeconds(0);

        if (discardRecordingRef.current) {
          audioChunksRef.current = [];
          return;
        }

        const resolvedMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: resolvedMime });
        audioChunksRef.current = [];

        if (blob.size === 0) {
          setError('Nenhum áudio capturado. Tente novamente.');
          return;
        }
        if (blob.size > MAX_CHAT_UPLOAD_BYTES) {
          setError('Áudio muito grande. O limite máximo é 15 MB.');
          return;
        }

        const ext = extensionForMime(resolvedMime);
        const file = new File([blob], `gravacao-${Date.now()}.${ext}`, {
          type: resolvedMime.split(';')[0].trim() || 'audio/webm',
        });

        try {
          const { kind } = validateChatAttachment(file);
          if (attachment?.previewUrl) {
            URL.revokeObjectURL(attachment.previewUrl);
          }
          setAttachment({ file, kind });
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Áudio inválido.');
        }
      };

      recorder.start();
      setIsRecording(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch {
      setError('Permissão de microfone negada ou indisponível.');
    }
  }

  function stopRecording(discard = false) {
    discardRecordingRef.current = discard;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }

  async function handleSubmit() {
    if (disabled || sending || isRecording) {
      return;
    }
    const trimmed = text.trim();
    if (!trimmed && !attachment) {
      return;
    }

    setError(null);
    const currentText = trimmed;
    const currentAttachment = attachment;

    setText('');
    setAttachment(null);

    try {
      await onSend({ message: currentText, attachment: currentAttachment });
    } catch (err) {
      setText(currentText);
      setAttachment(currentAttachment);
      setError(err instanceof Error ? err.message : 'Erro ao enviar mensagem.');
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void handleSubmit();
    }
  }

  const canSend = !disabled && !sending && !isRecording && (Boolean(text.trim()) || Boolean(attachment));

  return (
    <div className="border-t border-slate-800 bg-slate-900/95 px-4 py-3 backdrop-blur-sm sm:px-6">
      <div className="mx-auto max-w-4xl">
        {error && (
          <div className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              className="rounded p-0.5 text-rose-300 hover:bg-rose-500/20"
              aria-label="Fechar aviso"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {attachment && (
          <div className="mb-2.5 flex items-center justify-between gap-3 rounded-xl border border-slate-700/80 bg-slate-950/70 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2.5">
              {attachment.kind === 'image' && attachment.previewUrl ? (
                <img
                  src={attachment.previewUrl}
                  alt={attachment.file.name}
                  className="h-10 w-10 shrink-0 rounded-lg border border-slate-700 object-cover"
                />
              ) : (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                  {attachment.kind === 'audio' ? (
                    <Mic className="h-4 w-4" />
                  ) : (
                    <ImageIcon className="h-4 w-4" />
                  )}
                </div>
              )}
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-slate-200">
                  {attachment.file.name}
                </p>
                <p className="text-[11px] text-slate-400">
                  {attachment.kind === 'audio' ? 'Áudio' : 'Imagem'} · {formatBytes(attachment.file.size)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => clearAttachment(true)}
              disabled={sending}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 disabled:opacity-50"
              aria-label="Remover anexo"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {isRecording && (
          <div className="mb-2.5 flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2">
            <div className="flex items-center gap-2.5 text-xs font-medium text-rose-200">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-500" />
              <span>Gravando áudio... {formatDuration(recordingSeconds)}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => stopRecording(true)}
                className="rounded-lg px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => stopRecording(false)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-rose-500"
              >
                <Square className="h-3 w-3 fill-current" />
                Concluir
              </button>
            </div>
          </div>
        )}

        <div className="flex items-end gap-2 rounded-2xl border border-slate-700/80 bg-slate-950/80 p-2 focus-within:border-emerald-500/50 focus-within:ring-1 focus-within:ring-emerald-500/30">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,audio/*,.ogg"
            onChange={handleFileChange}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled || sending || isRecording}
            title="Anexar imagem ou áudio (máx. 15 MB)"
            aria-label="Anexar imagem ou áudio"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-800 hover:text-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Paperclip className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => (isRecording ? stopRecording(false) : void startRecording())}
            disabled={disabled || sending}
            title={isRecording ? 'Parar gravação' : 'Gravar áudio'}
            aria-label={isRecording ? 'Parar gravação' : 'Gravar áudio'}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition disabled:cursor-not-allowed disabled:opacity-50 ${
              isRecording
                ? 'bg-rose-500/20 text-rose-400 hover:bg-rose-500/30'
                : 'text-slate-400 hover:bg-slate-800 hover:text-emerald-400'
            }`}
          >
            {isRecording ? <Square className="h-4 w-4 fill-current" /> : <Mic className="h-4 w-4" />}
          </button>

          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled || sending || isRecording}
            placeholder={placeholder ?? 'Digite um gasto, receita ou dúvida financeira...'}
            className="max-h-40 min-h-[36px] flex-1 resize-none bg-transparent py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none disabled:opacity-60"
          />

          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={!canSend}
            aria-label="Enviar mensagem"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <SendHorizontal className="h-4 w-4" />
            )}
          </button>
        </div>

        <p className="mt-1.5 text-center text-[11px] text-slate-500">
          Enter para enviar · Shift+Enter para nova linha · Imagens ou áudios até 15 MB
        </p>
      </div>
    </div>
  );
}
