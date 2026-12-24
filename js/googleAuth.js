import { getGoogleClientId, isClientIdConfigured } from './config.js';

// Alcance mínimo necesario: acceso únicamente a Google Sheets (sin scope global de Drive).
export const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

const DEFAULT_EXPIRY_S = 3599;
const EXPIRY_BUFFER_S = 300;
const AUTH_TIMEOUT_MS = 60_000;

let tokenClient = null;
let initializedClientId = null;
let inFlightRequest = null;
let authInitialized = false;

// Caché estrictamente en memoria: NUNCA usar localStorage, sessionStorage, IndexedDB ni cookies.
let cachedAccessToken = null;
let tokenExpiryTime = null;
let pendingResolve = null;
let pendingReject = null;

function resolveClientId(overrideId) {
  if (typeof overrideId === 'string' && overrideId.trim()) {
    return overrideId.trim();
  }
  return getGoogleClientId();
}

export function setAccessToken(token, expiresInSeconds = DEFAULT_EXPIRY_S) {
  cachedAccessToken = token;
  tokenExpiryTime = Date.now() + Math.max(60, expiresInSeconds - EXPIRY_BUFFER_S) * 1000;
}

export function resetGoogleAuth() {
  clearAccessToken();
  tokenClient = null;
  initializedClientId = null;
  authInitialized = false;
}

export function initGoogleAuth(clientId = resolveClientId()) {
  if (typeof window === 'undefined' || !window.google?.accounts?.oauth2) {
    return false;
  }
  if (!isClientIdConfigured(clientId)) {
    return false;
  }
  if (authInitialized && initializedClientId === clientId && tokenClient) {
    return true;
  }

  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: SCOPES.join(' '),
    callback: (res) => {
      const resolve = pendingResolve;
      const reject = pendingReject;
      pendingResolve = null;
      pendingReject = null;

      if (res.error) {
        reject?.(new Error(res.error_description || res.error));
        return;
      }
      if (!res.access_token) {
        reject?.(new Error('Google no devolvió un token de acceso válido.'));
        return;
      }
      if (!resolve) return;
      setAccessToken(res.access_token, res.expires_in || DEFAULT_EXPIRY_S);
      resolve(res.access_token);
    },
    error_callback: (err) => {
      const reject = pendingReject;
      pendingResolve = null;
      pendingReject = null;
      const code = err?.type || 'popup_closed_or_blocked';
      const detail =
        code === 'popup_closed'
          ? 'Se cerró la ventana de inicio de sesión antes de completar la autorización.'
          : code === 'popup_failed_to_open'
            ? 'El navegador bloqueó la ventana emergente de Google. Permití popups para este sitio.'
            : err?.message || code;
      reject?.(new Error(detail));
    },
  });

  initializedClientId = clientId;
  authInitialized = true;
  return true;
}

export function hasValidAccessToken() {
  return Boolean(cachedAccessToken && tokenExpiryTime && Date.now() < tokenExpiryTime);
}

export function clearAccessToken() {
  cachedAccessToken = null;
  tokenExpiryTime = null;
  const reject = pendingReject;
  pendingResolve = null;
  pendingReject = null;
  inFlightRequest = null;
  reject?.(new Error('Sesión cerrada.'));
}

export function revokeAccessToken() {
  const token = cachedAccessToken;
  clearAccessToken();
  if (token && typeof window !== 'undefined' && window.google?.accounts?.oauth2) {
    window.google.accounts.oauth2.revoke(token, () => {});
  }
}

export async function getAccessToken(options = { interactive: true }) {
  if (hasValidAccessToken() && cachedAccessToken) {
    return cachedAccessToken;
  }
  if (!options.interactive) {
    throw new Error('Not authenticated');
  }

  const clientId = resolveClientId();
  if (!isClientIdConfigured(clientId)) {
    throw new Error(
      'Falta configurar tu Google OAuth Client ID público (*.apps.googleusercontent.com).'
    );
  }

  if (!authInitialized || initializedClientId !== clientId) {
    initGoogleAuth(clientId);
  }
  if (!tokenClient) {
    throw new Error(
      'No se pudo inicializar Google Identity Services. Verificá tu conexión y recargá la página.'
    );
  }
  if (inFlightRequest) {
    return inFlightRequest;
  }

  const client = tokenClient;
  inFlightRequest = new Promise((resolve, reject) => {
    const tid = window.setTimeout(() => {
      if (!pendingReject) return;
      pendingResolve = null;
      pendingReject = null;
      inFlightRequest = null;
      reject(new Error('timeout: La ventana de autorización de Google tardó demasiado.'));
    }, AUTH_TIMEOUT_MS);

    pendingResolve = (token) => {
      window.clearTimeout(tid);
      inFlightRequest = null;
      resolve(token);
    };
    pendingReject = (err) => {
      window.clearTimeout(tid);
      inFlightRequest = null;
      reject(err);
    };

    try {
      client.requestAccessToken(
        options.prompt !== undefined ? { prompt: options.prompt } : {}
      );
    } catch (err) {
      window.clearTimeout(tid);
      pendingResolve = null;
      pendingReject = null;
      inFlightRequest = null;
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });

  return inFlightRequest;
}

export async function fetchWorkspaceApi(url, init = {}, options = { interactive: true }) {
  const token = await getAccessToken({ interactive: options.interactive });
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    clearAccessToken();
    const err = new Error('401 Unauthorized: Tu sesión de Google venció. Volvé a iniciar sesión.');
    err.status = 401;
    throw err;
  }
  if (!res.ok) {
    let bodyText = '';
    try {
      const data = await res.json();
      bodyText = data?.error?.message || JSON.stringify(data);
    } catch {
      bodyText = (await res.text()) || res.statusText;
    }
    const err = new Error(`Error de Google Sheets API (${res.status}): ${bodyText}`);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? undefined : res.json();
}
