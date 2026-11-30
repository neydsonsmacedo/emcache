import { apiClient } from './client';
import type { ChatHistoryResponse, ChatSendResponse } from '../types/chat';

export const MAX_CHAT_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB (alinhado ao back-end)

export function isAcceptedChatMediaMime(mimeType: string): 'image' | 'audio' | null {
  const mime = mimeType.split(';')[0].trim().toLowerCase();
  if (mime.startsWith('image/')) {
    return 'image';
  }
  if (mime.startsWith('audio/') || mime === 'video/ogg' || mime === 'application/ogg') {
    return 'audio';
  }
  return null;
}

export function validateChatAttachment(file: File): {
  kind: 'image' | 'audio';
} {
  const kind = isAcceptedChatMediaMime(file.type);
  if (!kind) {
    throw new Error('Formato não suportado. Envie uma imagem ou arquivo de áudio.');
  }
  if (file.size === 0) {
    throw new Error('O arquivo selecionado está vazio.');
  }
  if (file.size > MAX_CHAT_UPLOAD_BYTES) {
    throw new Error('Arquivo muito grande. O limite máximo é 15 MB.');
  }
  return { kind };
}

export async function fetchChatHistory(params?: {
  sessionId?: string | null;
  limit?: number;
}): Promise<ChatHistoryResponse> {
  const search = new URLSearchParams();
  if (params?.sessionId) {
    search.set('session_id', params.sessionId);
  }
  if (params?.limit) {
    search.set('limit', String(params.limit));
  }
  const query = search.toString();
  return apiClient.get<ChatHistoryResponse>(`/api/chat/history${query ? `?${query}` : ''}`);
}

export interface SendChatMessagePayload {
  message?: string;
  sessionId?: string | null;
  file?: File | Blob | null;
  fileName?: string;
}

export async function sendChatMessage(
  payload: SendChatMessagePayload,
): Promise<ChatSendResponse> {
  const formData = new FormData();

  if (payload.message && payload.message.trim()) {
    formData.append('message', payload.message.trim());
  }
  if (payload.sessionId) {
    formData.append('session_id', payload.sessionId);
  }
  if (payload.file) {
    const fallbackName =
      payload.file instanceof File
        ? payload.file.name
        : `gravacao-${Date.now()}.webm`;
    const fileName = payload.fileName || fallbackName || 'anexo';
    formData.append('file', payload.file, fileName);
  }

  return apiClient.post<ChatSendResponse>('/api/chat', formData);
}
