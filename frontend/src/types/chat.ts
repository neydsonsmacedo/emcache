export type ChatRole = 'user' | 'assistant';

export type ChatInputType = 'text' | 'audio' | 'image';

export interface ChatActionMeta {
  tool: string;
  ok: boolean;
}

export interface ChatTransactionMeta {
  id: string;
  status: string;
  dados_faltantes?: string[];
  tipo?: string;
  valor?: number | string;
  descricao?: string | null;
  categoria?: string | null;
  data?: string | null;
}

export interface ChatMessageMetadata {
  actions?: ChatActionMeta[];
  transaction?: ChatTransactionMeta | null;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  input_type?: ChatInputType;
  metadata?: ChatMessageMetadata | null;
  created_at: string;
  // Local UI-only fields for optimistic rendering of attachments/transcripts
  attachmentName?: string;
  attachmentKind?: 'image' | 'audio';
  previewUrl?: string;
  transcript?: string | null;
  isError?: boolean;
}

export interface ChatHistoryResponse {
  session_id: string;
  pending_transaction_id: string | null;
  messages: ChatMessage[];
}

export interface ChatSendResponse {
  reply: string;
  session_id: string;
  input_type: ChatInputType;
  transcript: string | null;
  transaction: ChatTransactionMeta | null;
  actions: ChatActionMeta[];
}
