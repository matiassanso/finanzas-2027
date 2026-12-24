export const SPREADSHEET_ID = '1HEjc_YyXkRX1hoVCCNaQ47tA7IPIr-1WNnGZ9LCHOPE';
export const SPREADSHEET_URL = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit`;

// Reemplazá este valor con tu OAuth Client ID público (*.apps.googleusercontent.com)
// si querés que quede fijo en todos tus dispositivos sin pegarlo manualmente.
export const DEFAULT_GOOGLE_CLIENT_ID =
  '141254943004-jqd7t1ppfh3voh51ea2ultrbh54tnf9h.apps.googleusercontent.com';

export const AUTHORIZED_ORIGIN = 'https://matiassanso.github.io';

export const MONTH_SHEETS = [
  'ENERO 2027',
  'FEBRERO 2027',
  'MARZO 2027',
  'ABRIL 2027',
  'MAYO 2027',
  'JUNIO 2027',
  'JULIO 2027',
  'AGOSTO 2027',
  'SEPTIEMBRE 2027',
  'OCTUBRE 2027',
  'NOVIEMBRE 2027',
  'DICIEMBRE 2027',
];

export const CONFIG_SHEET_NAME = 'CONFIG';
export const CUOTAS_SHEET_NAME = 'CUOTAS 2027';

// Solo se almacena el Client ID público de OAuth (NUNCA tokens ni secretos).
export const CLIENT_ID_STORAGE_KEY = 'finanzas2027_public_client_id';

export function isClientIdConfigured(id) {
  if (typeof id !== 'string') return false;
  const trimmed = id.trim();
  return (
    trimmed.length > 0 &&
    !trimmed.startsWith('YOUR_CLIENT_ID') &&
    trimmed.endsWith('.apps.googleusercontent.com')
  );
}

export function getGoogleClientId() {
  try {
    const stored = globalThis.localStorage?.getItem(CLIENT_ID_STORAGE_KEY);
    if (isClientIdConfigured(stored)) return stored.trim();
  } catch {
    // localStorage no disponible en este contexto
  }
  return DEFAULT_GOOGLE_CLIENT_ID;
}

export function saveGoogleClientId(clientId) {
  const trimmed = String(clientId ?? '').trim();
  try {
    if (!trimmed) {
      globalThis.localStorage?.removeItem(CLIENT_ID_STORAGE_KEY);
    } else {
      globalThis.localStorage?.setItem(CLIENT_ID_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignorar errores de cuota o modo privado restringido
  }
  return trimmed;
}
