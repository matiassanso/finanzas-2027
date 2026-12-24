import {
  SPREADSHEET_ID,
  MONTH_SHEETS,
  CONFIG_SHEET_NAME,
  CUOTAS_SHEET_NAME,
} from './config.js';
import { fetchWorkspaceApi } from './googleAuth.js';

const SHEETS_BASE = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(SPREADSHEET_ID)}`;

export const FIRST_MOVEMENT_ROW = 3;
export const LAST_MOVEMENT_ROW = 50;

export function escapeSheetName(title) {
  return `'${String(title).replace(/'/g, "''")}'`;
}

export function a1Range(sheetTitle, range) {
  return `${escapeSheetName(sheetTitle)}!${range}`;
}

export function sheetNameForDate(isoDate) {
  if (typeof isoDate !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  if (year !== 2027 || monthIdx < 0 || monthIdx > 11) return null;
  return MONTH_SHEETS[monthIdx];
}

export function isRowEmpty(row) {
  if (!Array.isArray(row) || row.length === 0) return true;
  for (let i = 0; i < 7; i += 1) {
    const val = row[i];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return false;
    }
  }
  return true;
}

/**
 * Encuentra la primera fila vacía en A:G dentro del rango [startRow, maxRow].
 * Nunca se debe usar `:append` en FINANZAS 2027 porque las fórmulas (M3:M9, H50:J50)
 * cubren estrictamente las filas 3 a 50.
 */
export function findNextAvailableRow(rowsAtoG = [], startRow = FIRST_MOVEMENT_ROW, maxRow = LAST_MOVEMENT_ROW) {
  const capacity = maxRow - startRow + 1;
  for (let offset = 0; offset < capacity; offset += 1) {
    if (isRowEmpty(rowsAtoG[offset])) {
      return startRow + offset;
    }
  }
  return null;
}

/**
 * Construye exactamente 7 valores para columnas A:G:
 * A: Fecha (ISO YYYY-MM-DD)
 * B: Categoría
 * C: Detalle
 * D: Medio Pago
 * E: INGRESOS
 * F: GASTO (CAJA)
 * G: GASTO (TARJETA)
 */
export function buildMovementRowValues({ fecha, categoria, detalle, medioPago, tipo, monto }) {
  const numericAmount = Number(monto);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    throw new Error('El monto debe ser un número positivo mayor a 0.');
  }
  const roundedAmount = Math.round(numericAmount * 100) / 100;

  let ingreso = '';
  let gastoCaja = '';
  let gastoTarjeta = '';

  if (tipo === 'ingreso') {
    ingreso = roundedAmount;
  } else if (tipo === 'gasto_caja') {
    gastoCaja = roundedAmount;
  } else if (tipo === 'gasto_tarjeta') {
    gastoTarjeta = roundedAmount;
  } else {
    throw new Error(`Tipo de movimiento no válido: ${tipo}`);
  }

  return [
    String(fecha ?? '').trim(),
    String(categoria ?? '').trim(),
    String(detalle ?? '').trim(),
    String(medioPago ?? '').trim(),
    ingreso,
    gastoCaja,
    gastoTarjeta,
  ];
}

export function parseLocalizedNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (typeof raw !== 'string') return 0;
  const cleaned = raw.replace(/[^0-9,.\-]/g, '').trim();
  if (!cleaned) return 0;

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  let normalized = cleaned;

  if (lastComma > lastDot) {
    // Formato estilo es-AR: 1.234,56
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma && lastComma !== -1) {
    // Formato estilo en-US: 1,234.56
    normalized = cleaned.replace(/,/g, '');
  } else if (lastComma !== -1 && lastDot === -1) {
    normalized = cleaned.replace(',', '.');
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function fetchSpreadsheetMeta(options = { interactive: true }) {
  return fetchWorkspaceApi(
    `${SHEETS_BASE}?fields=properties.title,sheets.properties(sheetId,title,index)`,
    {},
    options
  );
}

export async function fetchConfig(options = { interactive: true }) {
  const ranges = [
    a1Range(CONFIG_SHEET_NAME, 'A2:A30'),
    a1Range(CONFIG_SHEET_NAME, 'C2:C30'),
    a1Range(CONFIG_SHEET_NAME, 'E2:F30'),
  ];
  const params = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
  const data = await fetchWorkspaceApi(
    `${SHEETS_BASE}/values:batchGet?${params}&valueRenderOption=UNFORMATTED_VALUE`,
    {},
    options
  );

  const valueRanges = data?.valueRanges || [];
  const rawCategories = valueRanges[0]?.values || [];
  const rawMethods = valueRanges[1]?.values || [];
  const rawFixed = valueRanges[2]?.values || [];

  const categories = rawCategories
    .map((r) => String(r?.[0] ?? '').trim())
    .filter((name) => name && name.toLowerCase() !== 'saldo');

  const paymentMethods = rawMethods
    .map((r) => String(r?.[0] ?? '').trim())
    .filter(Boolean);

  const fixedExpenses = rawFixed
    .filter((r) => r?.[0] && String(r[0]).trim() !== '')
    .map((r) => ({
      detalle: String(r[0]).trim(),
      monto: parseLocalizedNumber(r[1]),
    }));

  return { categories, paymentMethods, fixedExpenses };
}

export async function fetchMonthData(sheetName, options = { interactive: true }) {
  const ranges = [
    a1Range(sheetName, 'A3:J50'),
    a1Range(sheetName, 'L3:M9'),
    a1Range(sheetName, 'H50:J50'),
    a1Range(sheetName, 'H2:J2'),
  ];
  const params = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
  const data = await fetchWorkspaceApi(
    `${SHEETS_BASE}/values:batchGet?${params}&valueRenderOption=FORMATTED_VALUE`,
    {},
    options
  );

  const valueRanges = data?.valueRanges || [];
  const rawRows = valueRanges[0]?.values || [];
  const rawSummary = valueRanges[1]?.values || [];
  const rawClosing = valueRanges[2]?.values?.[0] || [];
  const rawOpening = valueRanges[3]?.values?.[0] || [];

  const movements = [];
  const suggestionsSet = new Set();
  let occupiedCount = 0;

  for (let i = 0; i < LAST_MOVEMENT_ROW - FIRST_MOVEMENT_ROW + 1; i += 1) {
    const row = rawRows[i] || [];
    const rowNumber = FIRST_MOVEMENT_ROW + i;
    if (!isRowEmpty(row)) {
      occupiedCount += 1;
      const detalle = String(row[2] ?? '').trim();
      if (detalle) suggestionsSet.add(detalle);
      movements.push({
        rowNumber,
        fecha: String(row[0] ?? '').trim(),
        categoria: String(row[1] ?? '').trim(),
        detalle,
        medioPago: String(row[3] ?? '').trim(),
        ingreso: String(row[4] ?? '').trim(),
        gastoCaja: String(row[5] ?? '').trim(),
        gastoTarjeta: String(row[6] ?? '').trim(),
        saldoReal: String(row[7] ?? '').trim(),
        deudaTarjeta: String(row[8] ?? '').trim(),
        deudaOtros: String(row[9] ?? '').trim(),
      });
    }
  }

  const summaryMap = {};
  for (const row of rawSummary) {
    const label = String(row?.[0] ?? '').trim();
    const value = String(row?.[1] ?? '').trim();
    if (label) summaryMap[label] = value;
  }

  const nextAvailableRow = findNextAvailableRow(rawRows, FIRST_MOVEMENT_ROW, LAST_MOVEMENT_ROW);

  return {
    sheetName,
    rawRows,
    movements,
    suggestions: Array.from(suggestionsSet),
    occupiedCount,
    capacity: LAST_MOVEMENT_ROW - FIRST_MOVEMENT_ROW + 1,
    nextAvailableRow,
    summary: {
      ingresosTotales: summaryMap['Ingresos Totales'] || '',
      ingresosPropios: summaryMap['Ingresos Propios (sin préstamos)'] || '',
      gastosCaja: summaryMap['Gastos de Caja'] || '',
      pagoDeudasAnteriores: summaryMap['Pago Deudas Anteriores'] || '',
      nuevaDeudaTarjeta: summaryMap['Nueva Deuda Tarjeta'] || '',
      nuevaDeudaOtros: summaryMap['Nueva Deuda Otros'] || '',
      saldoRealActual: summaryMap['Saldo Real Actual'] || String(rawClosing[0] ?? '').trim(),
    },
    closing: {
      saldoReal: String(rawClosing[0] ?? '').trim(),
      deudaTarjeta: String(rawClosing[1] ?? '').trim(),
      deudaOtros: String(rawClosing[2] ?? '').trim(),
    },
    opening: {
      saldoReal: String(rawOpening[0] ?? '').trim(),
      deudaTarjeta: String(rawOpening[1] ?? '').trim(),
      deudaOtros: String(rawOpening[2] ?? '').trim(),
    },
  };
}

/**
 * Re-lee A3:G50 justo antes de confirmar/escribir para evitar pisar filas cargadas desde otro dispositivo.
 */
export async function fetchFreshNextRow(sheetName, options = { interactive: true }) {
  const range = encodeURIComponent(a1Range(sheetName, `A${FIRST_MOVEMENT_ROW}:G${LAST_MOVEMENT_ROW}`));
  const data = await fetchWorkspaceApi(
    `${SHEETS_BASE}/values/${range}?valueRenderOption=FORMATTED_VALUE`,
    {},
    options
  );
  return findNextAvailableRow(data?.values || [], FIRST_MOVEMENT_ROW, LAST_MOVEMENT_ROW);
}

export async function writeMovement(sheetName, rowNumber, values, options = { interactive: true }) {
  if (rowNumber < FIRST_MOVEMENT_ROW || rowNumber > LAST_MOVEMENT_ROW) {
    throw new Error(
      `Fila fuera del rango de fórmulas (${FIRST_MOVEMENT_ROW}–${LAST_MOVEMENT_ROW}).`
    );
  }
  const rangeStr = a1Range(sheetName, `A${rowNumber}:G${rowNumber}`);
  const url = `${SHEETS_BASE}/values/${encodeURIComponent(rangeStr)}?valueInputOption=USER_ENTERED`;
  return fetchWorkspaceApi(
    url,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: rangeStr,
        majorDimension: 'ROWS',
        values: [values],
      }),
    },
    options
  );
}

export async function fetchCuotas(options = { interactive: true }) {
  const range = encodeURIComponent(a1Range(CUOTAS_SHEET_NAME, 'A2:E200'));
  const data = await fetchWorkspaceApi(
    `${SHEETS_BASE}/values/${range}?valueRenderOption=FORMATTED_VALUE`,
    {},
    options
  );
  const rows = data?.values || [];
  const items = [];

  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i] || [];
    const compra = String(r[0] ?? '').trim();
    const cuota = String(r[1] ?? '').trim();
    const valorRaw = String(r[2] ?? '').trim();
    const vencimiento = String(r[3] ?? '').trim();
    const estado = String(r[4] ?? '').trim();

    if (!compra && !cuota && !valorRaw && !vencimiento) continue;
    items.push({
      rowNumber: 2 + i,
      compra,
      cuota,
      valorFormatted: valorRaw,
      valorNumeric: parseLocalizedNumber(valorRaw),
      vencimiento,
      estado: estado || 'Pendiente',
    });
  }

  return items;
}

export async function updateCuotaStatus(rowNumber, newStatus, options = { interactive: true }) {
  if (rowNumber < 2) {
    throw new Error('Número de fila inválido para CUOTAS 2027.');
  }
  const rangeStr = a1Range(CUOTAS_SHEET_NAME, `E${rowNumber}`);
  const url = `${SHEETS_BASE}/values/${encodeURIComponent(rangeStr)}?valueInputOption=USER_ENTERED`;
  return fetchWorkspaceApi(
    url,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: rangeStr,
        majorDimension: 'ROWS',
        values: [[newStatus]],
      }),
    },
    options
  );
}
