export interface UserIdentity {
  channel: string;
  username: string | null;
  created_at: string | null;
}

export interface AuthUser {
  id: string;
  name: string | null;
  email: string | null;
  created_at: string | null;
  telegram_linked?: boolean;
  identities?: UserIdentity[];
}

export interface AuthTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: AuthUser;
}

export interface AuthChallengeResponse {
  challenge_id: string;
  expires_in: number;
  cooldown_seconds: number;
  detail: string;
}
