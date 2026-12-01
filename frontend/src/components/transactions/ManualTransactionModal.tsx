import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, X } from 'lucide-react';
import type {
  EntryType,
  Institution,
  ManualTransaction,
  ManualTransactionPayload,
} from '../../types/finance';
import { centsToInputString, parseBRLInputToCents } from '../../utils/format';

const CATEGORY_SUGGESTIONS = [
  'Alimentação',
  'Transporte',
  'Moradia',
  'Lazer',
  'Saúde',
  'Educação',
  'Compras',
  'Serviços',
  'Outros',
];

const PAYMENT_TYPE_OPTIONS = ['Crédito', 'Débito', 'Pix', 'Dinheiro', 'Transferência'];

interface ManualTransactionModalProps {
  open: boolean;
  editing: ManualTransaction | null;
  institutions: Institution[];
  onClose: () => void;
  onSubmit: (payload: ManualTransactionPayload, editingId?: string) => Promise<void>;
}

export function ManualTransactionModal({
  open,
  editing,
  institutions,
  onClose,
  onSubmit,
}: ManualTransactionModalProps) {
  const [data, setData] = useState('');
  const [valorInput, setValorInput] = useState('');
  const [type, setType] = useState<EntryType>('DEBIT');
  const [categoria, setCategoria] = useState('');
  const [tipoTransacao, setTipoTransacao] = useState('');
  const [institutionId, setInstitutionId] = useState('');
  const [origem, setOrigem] = useState('');
  const [resumoItem, setResumoItem] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editing) {
      setData(editing.data ?? '');
      setValorInput(centsToInputString(editing.valor));
      setType(editing.type ?? 'DEBIT');
      setCategoria(editing.categoria ?? '');
      setTipoTransacao(editing.tipo_transacao ?? '');
      setInstitutionId(editing.institution_id ?? '');
      setOrigem(editing.origem ?? '');
      setResumoItem(
        editing.resumo_item && editing.resumo_item !== 'nao_definido' ? editing.resumo_item : '',
      );
    } else {
      const today = new Date().toISOString().slice(0, 10);
      setData(today);
      setValorInput('');
      setType('DEBIT');
      setCategoria('');
      setTipoTransacao('Pix');
      setInstitutionId('');
      setOrigem('');
      setResumoItem('');
    }
  }, [open, editing]);

  if (!open) {
    return null;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    let valorCents: number | null = null;
    if (valorInput.trim()) {
      valorCents = parseBRLInputToCents(valorInput);
      if (valorCents === null) {
        setError('Informe um valor válido em reais (ex.: 45,90).');
        return;
      }
    }

    const payload: ManualTransactionPayload = {
      data: data.trim() || null,
      valor_cents: valorCents,
      type,
      categoria: categoria.trim() || null,
      tipo_transacao: tipoTransacao.trim() || null,
      institution_id: institutionId || null,
      origem: origem.trim() || null,
      resumo_item: resumoItem.trim() || null,
      canal_entrada: 'manual',
    };

    setSaving(true);
    try {
      await onSubmit(payload, editing?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar lançamento.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-tx-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 id="manual-tx-modal-title" className="text-base font-semibold text-white">
              {editing ? 'Editar Lançamento Manual' : 'Novo Lançamento Manual'}
            </h2>
            <p className="text-xs text-slate-400">
              Campos vazios mantêm o lançamento como pendente até serem preenchidos.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Fechar modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Tipo</label>
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-950 p-1 ring-1 ring-slate-800">
                <button
                  type="button"
                  onClick={() => setType('DEBIT')}
                  className={`rounded-lg py-1.5 text-xs font-medium transition ${
                    type === 'DEBIT'
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Despesa
                </button>
                <button
                  type="button"
                  onClick={() => setType('CREDIT')}
                  className={`rounded-lg py-1.5 text-xs font-medium transition ${
                    type === 'CREDIT'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Receita
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="tx-date" className="mb-1 block text-xs font-medium text-slate-300">
                Data
              </label>
              <input
                id="tx-date"
                type="date"
                value={data}
                onChange={(e) => setData(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="tx-value" className="mb-1 block text-xs font-medium text-slate-300">
                Valor (R$)
              </label>
              <input
                id="tx-value"
                type="text"
                inputMode="decimal"
                placeholder="Ex.: 45,90"
                value={valorInput}
                onChange={(e) => setValorInput(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="tx-category" className="mb-1 block text-xs font-medium text-slate-300">
                Categoria
              </label>
              <input
                id="tx-category"
                list="category-suggestions"
                placeholder="Ex.: Alimentação"
                value={categoria}
                onChange={(e) => setCategoria(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
              <datalist id="category-suggestions">
                {CATEGORY_SUGGESTIONS.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="tx-payment" className="mb-1 block text-xs font-medium text-slate-300">
                Meio de pagamento
              </label>
              <select
                id="tx-payment"
                value={tipoTransacao}
                onChange={(e) => setTipoTransacao(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="">Selecionar...</option>
                {PAYMENT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="tx-institution"
                className="mb-1 block text-xs font-medium text-slate-300"
              >
                Instituição
              </label>
              <select
                id="tx-institution"
                value={institutionId}
                onChange={(e) => setInstitutionId(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="">Selecionar...</option>
                {institutions.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!institutionId && (
            <div>
              <label htmlFor="tx-origem" className="mb-1 block text-xs font-medium text-slate-300">
                Origem / Banco (texto livre, opcional)
              </label>
              <input
                id="tx-origem"
                type="text"
                placeholder="Ex.: Nubank, Carteira, VR..."
                value={origem}
                onChange={(e) => setOrigem(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label htmlFor="tx-resumo" className="mb-1 block text-xs font-medium text-slate-300">
              Descrição / Item
            </label>
            <input
              id="tx-resumo"
              type="text"
              placeholder="Ex.: Almoço restaurante, Uber para o trabalho..."
              value={resumoItem}
              onChange={(e) => setResumoItem(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 bg-slate-800/70 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {editing ? 'Salvar alterações' : 'Criar lançamento'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
