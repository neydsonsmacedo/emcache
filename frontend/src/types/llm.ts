export interface LLMConfig {
  id: string;
  user_id: string;
  name: string;
  provider: string;
  base_url: string;
  api_key_last4: string;
  api_key_masked: string;
  chat_model: string;
  vision_model: string | null;
  transcription_model: string | null;
  priority: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface LLMConfigCreatePayload {
  name: string;
  provider: string;
  base_url: string;
  api_key: string;
  chat_model: string;
  vision_model?: string | null;
  transcription_model?: string | null;
  priority: number;
  is_active: boolean;
}

export interface LLMConfigUpdatePayload {
  name?: string;
  provider?: string;
  base_url?: string;
  api_key?: string;
  chat_model?: string;
  vision_model?: string | null;
  transcription_model?: string | null;
  priority?: number;
  is_active?: boolean;
}

export interface LLMStatus {
  has_chat: boolean;
  has_vision: boolean;
  has_transcription: boolean;
  active_count: number;
}

export interface LLMTestResult {
  ok: boolean;
  latency_ms: number;
  error: string | null;
}

export type LLMMetricsGranularity = 'day' | 'week' | 'month';

export interface LLMMetricsSummary {
  llm_calls: number;
  runs_with_calls: number;
  error_calls: number;
  fallback_calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  avg_latency_ms: number | null;
  p95_latency_ms: number | null;
  runs: number;
  failed_runs: number;
  fallback_runs: number;
  avg_run_latency_ms: number | null;
  p95_run_latency_ms: number | null;
  avg_llm_calls_per_run: number | null;
  avg_tool_calls_per_run: number | null;
  call_error_rate: number;
  call_fallback_rate: number;
  run_failure_rate: number;
  run_fallback_rate: number;
}

export interface LLMMetricsDailyBucket {
  bucket: string;
  llm_calls: number;
  error_calls: number;
  fallback_calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  avg_latency_ms: number | null;
  p95_latency_ms: number | null;
}

export interface LLMMetricsByModel {
  provider: string;
  model: string;
  operation: string;
  llm_calls: number;
  error_calls: number;
  fallback_calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  avg_latency_ms: number | null;
  p95_latency_ms: number | null;
}

export interface LLMMetricsToolUsage {
  tool_name: string;
  uses: number;
}
