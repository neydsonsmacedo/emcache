export interface PluggyItem {
  pluggy_item_id: string;
  user_id: string | null;
  institution_id: string | null;
  institution_name: string | null;
  institution_override: boolean;
  connector_id: number | null;
  connector_name: string | null;
  status: string;
  execution_status: string | null;
  client_user_id: string | null;
  last_updated_at: string | null;
  next_auto_sync_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PluggyAccount {
  pluggy_account_id: string;
  pluggy_item_id: string;
  user_id: string | null;
  institution_id: string | null;
  institution_name: string | null;
  connector_name: string | null;
  type: string;
  subtype: string | null;
  name: string;
  number: string | null;
  balance_cents: number;
  currency_code: string;
  credit_limit_cents: number | null;
  available_credit_limit_cents: number | null;
  updated_at: string;
}

export interface PluggyConnectTokenResponse {
  accessToken: string;
}

export interface PluggyRegisterItemResponse {
  item_id: string;
  status: string | null;
  connector: string | null;
  accounts_found: number;
  sync_started: boolean;
}

export interface PluggySyncResponse {
  item_id?: string;
  status?: string;
  accounts_synced?: number;
  transactions_synced?: number;
  [key: string]: unknown;
}

export interface PluggyRefreshResponse {
  item_id?: string;
  status?: string;
  synced?: boolean;
  [key: string]: unknown;
}
