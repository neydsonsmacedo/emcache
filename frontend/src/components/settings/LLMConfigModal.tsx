import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, X } from 'lucide-react';
import type {
  LLMConfig,
  LLMConfigCreatePayload,
  LLMConfigUpdatePayload,
} from '../../types/llm';

interface LLMConfigModalProps {
  open: boolean;
  editingConfig: LLMConfig | null;
  onClose: () => void;
  onSave: (
    payload: LLMConfigCreatePayload | LLMConfigUpdatePayload,
    configId?: string,
  ) => Promise<void>;
}

const PROVIDER_PRESETS: Array<{ value: string; label: string; defaultBaseUrl: string }> = [
  { value: 'openai', label: 'OpenAI', defaultBaseUrl: 'https://api.openai.com/v1' },
  { value: 'openrouter', label: 'OpenRouter', defaultBaseUrl: 'https://openrouter.ai/api/v1' },
  { value: 'groq', label: 'Groq', defaultBaseUrl: 'https://api.groq.com/openai/v1' },
  {
    value: 'google',
    label: 'Google Gemini (OpenAI compat)',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  },
  { value: 'deepseek', label: 'DeepSeek', defaultBaseUrl: 'https://api.deepseek.com/v1' },
  { value: 'custom', label: 'Outro (OpenAI-compatible)', defaultBaseUrl: '' },
];

export function LLMConfigModal({
  open,
  editingConfig,
  onClose,
  onSave,
}: LLMConfigModalProps) {
  const isEditing = Boolean(editingConfig);

  const [name, setName] = useState('');
  const [provider, setProvider] = useState('openai');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [apiKey, setApiKey] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [chatModel, setChatModel] = useState('');
  const [visionModel, setVisionModel] = useState('');
  const [transcriptionModel, setTranscriptionModel] = useState('');
  const [priority, setPriority] = useState('1');
  const [isActive, setIsActive] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setShowApiKey(false);
    setApiKey('');

    if (editingConfig) {
      setName(editingConfig.name);
      setProvider(editingConfig.provider);
      setBaseUrl(editingConfig.base_url);
      setChatModel(editingConfig.chat_model);
      setVisionModel(editingConfig.vision_model ?? '');
      setTranscriptionModel(editingConfig.transcription_model ?? '');
      setPriority(String(editingConfig.priority));
      setIsActive(editingConfig.is_active);
    } else {
      setName('');
      setProvider('openai');
      setBaseUrl('https://api.openai.com/v1');
      setChatModel('');
      setVisionModel('');
      setTranscriptionModel('');
      setPriority('1');
      setIsActive(true);
    }
  }, [open, editingConfig]);

  if (!open) return null;

  const handleProviderChange = (nextProvider: string) => {
    setProvider(nextProvider);
    if (!isEditing) {
      const preset = PROVIDER_PRESETS.find((p) => p.value === nextProvider);
      if (preset && preset.defaultBaseUrl) {
        setBaseUrl(preset.defaultBaseUrl);
      }
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const parsedPriority = Number(priority);
    if (!Number.isInteger(parsedPriority) || parsedPriority < 1 || parsedPriority > 100) {
      setFormError('A prioridade deve ser um número inteiro entre 1 e 100.');
      return;
    }

    if (!isEditing && !apiKey.trim()) {
      setFormError('A API Key é obrigatória para criar uma nova configuração.');
      return;
    }

    setSubmitting(true);
    try {
      if (isEditing && editingConfig) {
        const payload: LLMConfigUpdatePayload = {
          name: name.trim(),
          provider: provider.trim().toLowerCase(),
          base_url: baseUrl.trim(),
          chat_model: chatModel.trim(),
          vision_model: visionModel.trim() || null,
          transcription_model: transcriptionModel.trim() || null,
          priority: parsedPriority,
          is_active: isActive,
        };
        if (apiKey.trim()) {
          payload.api_key = apiKey.trim();
        }
        await onSave(payload, editingConfig.id);
      } else {
        const payload: LLMConfigCreatePayload = {
          name: name.trim(),
          provider: provider.trim().toLowerCase(),
          base_url: baseUrl.trim(),
          api_key: apiKey.trim(),
          chat_model: chatModel.trim(),
          vision_model: visionModel.trim() || null,
          transcription_model: transcriptionModel.trim() || null,
          priority: parsedPriority,
          is_active: isActive,
        };
        await onSave(payload);
      }
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao salvar configuração de LLM.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <h2 className="text-lg font-semibold text-white">
            {isEditing ? 'Editar provedor de LLM' : 'Novo provedor de LLM'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label="Fechar modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          {formError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Nome identificador *
              </label>
              <input
                type="text"
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: OpenAI Principal"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Provedor *</label>
              <select
                value={
                  PROVIDER_PRESETS.some((p) => p.value === provider) ? provider : 'custom'
                }
                onChange={(e) => handleProviderChange(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              >
                {PROVIDER_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Base URL *</label>
            <input
              type="url"
              required
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.openai.com/v1"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Informe uma URL HTTPS pública compatível com a API OpenAI.
            </p>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-slate-300">
                API Key {isEditing ? '(opcional)' : '*'}
              </label>
              {isEditing && editingConfig && (
                <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                  <KeyRound className="h-3 w-3 text-emerald-400" />
                  Atual: {editingConfig.api_key_masked}
                </span>
              )}
            </div>
            <div className="relative">
              <input
                type={showApiKey ? 'text' : 'password'}
                required={!isEditing}
                autoComplete="new-password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  isEditing
                    ? 'Deixe em branco para manter a chave atual'
                    : 'sk-...'
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2 pl-3 pr-10 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                aria-label={showApiKey ? 'Ocultar chave' : 'Mostrar chave'}
              >
                {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              A chave é criptografada no servidor e nunca retorna em texto claro para o navegador.
            </p>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Modelo de Chat *
            </label>
            <input
              type="text"
              required
              value={chatModel}
              onChange={(e) => setChatModel(e.target.value)}
              placeholder="Ex.: gpt-4o-mini"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Modelo de Visão (opcional)
              </label>
              <input
                type="text"
                value={visionModel}
                onChange={(e) => setVisionModel(e.target.value)}
                placeholder="Ex.: gpt-4o"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Modelo de Transcrição (opcional)
              </label>
              <input
                type="text"
                value={transcriptionModel}
                onChange={(e) => setTranscriptionModel(e.target.value)}
                placeholder="Ex.: whisper-1"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:items-end">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Prioridade (1 = maior)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                required
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-200">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
              />
              Provedor ativo na cadeia de fallback
            </label>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 transition hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {submitting ? 'Salvando...' : isEditing ? 'Salvar alterações' : 'Adicionar provedor'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
