const PLUGGY_CONNECT_CDN_URL = 'https://cdn.pluggy.ai/pluggy-connect/latest/pluggy-connect.js';

let scriptLoadPromise: Promise<NonNullable<Window['PluggyConnect']>> | null = null;

export function loadPluggyConnect(): Promise<NonNullable<Window['PluggyConnect']>> {
  if (typeof window !== 'undefined' && window.PluggyConnect) {
    return Promise.resolve(window.PluggyConnect);
  }

  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  scriptLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${PLUGGY_CONNECT_CDN_URL}"]`,
    );

    if (existing) {
      existing.addEventListener('load', () => {
        if (window.PluggyConnect) {
          resolve(window.PluggyConnect);
        } else {
          scriptLoadPromise = null;
          reject(new Error('PluggyConnect não foi inicializado pelo script.'));
        }
      });
      existing.addEventListener('error', () => {
        scriptLoadPromise = null;
        reject(new Error('Falha ao carregar o widget Pluggy Connect.'));
      });
      return;
    }

    const script = document.createElement('script');
    script.src = PLUGGY_CONNECT_CDN_URL;
    script.async = true;
    script.onload = () => {
      if (window.PluggyConnect) {
        resolve(window.PluggyConnect);
      } else {
        scriptLoadPromise = null;
        reject(new Error('PluggyConnect não foi inicializado pelo script.'));
      }
    };
    script.onerror = () => {
      scriptLoadPromise = null;
      reject(
        new Error(
          'Não foi possível carregar o widget Pluggy Connect. Verifique sua conexão ou bloqueadores de conteúdo.',
        ),
      );
    };
    document.head.appendChild(script);
  });

  return scriptLoadPromise;
}
