export interface PluggyConnectSuccessPayload {
  item?: {
    id: string;
    status?: string;
    connector?: {
      id?: number;
      name?: string;
    };
  };
  id?: string;
}

export interface PluggyConnectErrorPayload {
  message?: string;
  code?: string;
  data?: unknown;
}

export interface PluggyConnectOptions {
  connectToken: string;
  includeSandbox?: boolean;
  onSuccess?: (payload: PluggyConnectSuccessPayload) => void;
  onError?: (error: PluggyConnectErrorPayload) => void;
  onClose?: () => void;
  onEvent?: (eventName: string, payload?: unknown) => void;
}

export interface PluggyConnectInstance {
  init: () => void;
  destroy?: () => void;
}

declare global {
  interface Window {
    PluggyConnect?: new (options: PluggyConnectOptions) => PluggyConnectInstance;
  }
}
