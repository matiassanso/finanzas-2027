import {
  SPREADSHEET_URL,
  AUTHORIZED_ORIGIN,
  MONTH_SHEETS,
  getGoogleClientId,
  saveGoogleClientId,
  isClientIdConfigured,
} from './config.js';
import {
  initGoogleAuth,
  resetGoogleAuth,
  getAccessToken,
  hasValidAccessToken,
  revokeAccessToken,
} from './googleAuth.js';
import {
  fetchConfig,
  fetchMonthData,
  fetchFreshNextRow,
  writeMovement,
  fetchCuotas,
  updateCuotaStatus,
  buildMovementRowValues,
  sheetNameForDate,
} from './sheetsApi.js';
import { initFormValidation, initDialogLightDismissFallback } from './validation.js';

const ARS_FORMATTER = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const TIPO_LABELS = {
  gasto_caja: 'Gasto Caja',
  gasto_tarjeta: 'Gasto Tarjeta',
  ingreso: 'Ingreso',
};

const state = {
  activeMonth: getInitialMonthSheet(),
  activeView: 'carga',
  cuotaFilter: 'Pendiente',
  config: {
    categories: [],
    paymentMethods: [],
    fixedExpenses: [],
  },
  monthData: null,
  cuotas: [],
  pendingConfirmAction: null,
  busy: false,
};

function getInitialMonthSheet() {
  const now = new Date();
  if (now.getFullYear() === 2027) {
    return MONTH_SHEETS[now.getMonth()];
  }
  return MONTH_SHEETS[0];
}

function getDefaultDateForMonth(sheetName) {
  const now = new Date();
  const idx = MONTH_SHEETS.indexOf(sheetName);
  if (idx === -1) return '2027-01-01';
  if (now.getFullYear() === 2027 && now.getMonth() === idx) {
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `2027-${mm}-${dd}`;
  }
  const mm = String(idx + 1).padStart(2, '0');
  return `2027-${mm}-01`;
}

function formatArs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return ARS_FORMATTER.format(value);
  }
  const text = String(value ?? '').trim();
  return text || '—';
}

// ===== DOM refs =====
const el = {
  headerSheetLink: document.getElementById('header-sheet-link'),
  monthSelect: document.getElementById('month-select'),
  btnSync: document.getElementById('btn-sync'),
  syncIcon: document.getElementById('sync-icon'),
  btnSettings: document.getElementById('btn-settings'),
  btnSignout: document.getElementById('btn-signout'),
  btnSignin: document.getElementById('btn-signin'),

  alertBanner: document.getElementById('alert-banner'),
  alertBannerText: document.getElementById('alert-banner-text'),
  alertReauthBtn: document.getElementById('alert-reauth-btn'),
  alertDismissBtn: document.getElementById('alert-dismiss-btn'),

  authPanel: document.getElementById('auth-panel'),
  authConfigDetails: document.getElementById('auth-config-details'),
  authConfigBadge: document.getElementById('auth-config-badge'),
  inlineClientIdForm: document.getElementById('inline-client-id-form'),
  inlineClientIdInput: document.getElementById('inline-client-id'),
  btnCopyOriginInline: document.getElementById('btn-copy-origin-inline'),

  appPanel: document.getElementById('app-panel'),
  kpiSaldoReal: document.getElementById('kpi-saldo-real'),
  kpiDeudaTarjeta: document.getElementById('kpi-deuda-tarjeta'),
  kpiDeudaOtros: document.getElementById('kpi-deuda-otros'),
  metaIngresos: document.getElementById('meta-ingresos'),
  metaCaja: document.getElementById('meta-caja'),
  metaTarjeta: document.getElementById('meta-tarjeta'),
  capacityPill: document.getElementById('capacity-pill'),
  targetRowHint: document.getElementById('target-row-hint'),

  sectionBtns: Array.from(document.querySelectorAll('.section-btn')),
  viewCarga: document.getElementById('view-carga'),
  viewMovimientos: document.getElementById('view-movimientos'),
  viewCuotas: document.getElementById('view-cuotas'),

  movementForm: document.getElementById('movement-form'),
  inputFecha: document.getElementById('input-fecha'),
  inputMonto: document.getElementById('input-monto'),
  inputCategoria: document.getElementById('input-categoria'),
  inputDetalle: document.getElementById('input-detalle'),
  detalleSuggestions: document.getElementById('detalle-suggestions'),
  methodsLegend: document.getElementById('methods-legend'),
  methodsPills: document.getElementById('methods-pills'),
  metodoError: document.getElementById('metodo-error'),
  btnSubmitMovement: document.getElementById('btn-submit-movement'),
  fixedChips: document.getElementById('fixed-chips'),

  movimientosSubtitle: document.getElementById('movimientos-subtitle'),
  movimientosContainer: document.getElementById('movimientos-container'),

  cuotaFilterBtns: Array.from(document.querySelectorAll('[data-cuota-filter]')),
  cuotasPendingTotal: document.getElementById('cuotas-pending-total'),
  cuotasContainer: document.getElementById('cuotas-container'),

  confirmDialog: document.getElementById('confirm-dialog'),
  confirmTitle: document.getElementById('confirm-title'),
  confirmDesc: document.getElementById('confirm-desc'),
  confirmList: document.getElementById('confirm-list'),
  confirmCancelBtn: document.getElementById('confirm-cancel-btn'),
  confirmOkBtn: document.getElementById('confirm-ok-btn'),

  settingsDialog: document.getElementById('settings-dialog'),
  settingsForm: document.getElementById('settings-form'),
  settingsClientIdInput: document.getElementById('settings-client-id'),
  settingsCloseBtn: document.getElementById('settings-close-btn'),
  btnCopyOriginModal: document.getElementById('btn-copy-origin-modal'),

  toastContainer: document.getElementById('toast-container'),
};

let movementFormValidator;
let inlineClientValidator;
let settingsClientValidator;

// ===== Notifications & Alerts =====
function showAlert(message, { variant = 'error', showReauth = false } = {}) {
  el.alertBannerText.textContent = message;
  el.alertBanner.classList.toggle('is-warn', variant === 'warn');
  el.alertReauthBtn.hidden = !showReauth;
  el.alertBanner.hidden = false;
}

function clearAlert() {
  el.alertBanner.hidden = true;
  el.alertBannerText.textContent = '';
  el.alertReauthBtn.hidden = true;
}

function showToast(message, variant = 'success') {
  const toast = document.createElement('div');
  toast.className = `toast is-${variant}`;
  toast.textContent = message;
  el.toastContainer.appendChild(toast);
  window.setTimeout(() => {
    toast.remove();
  }, 4200);
}

function setSyncSpinning(spinning) {
  el.syncIcon.classList.toggle('spin', spinning);
  el.btnSync.disabled = spinning;
}

// ===== Auth UI & Client ID Config =====
function syncClientIdUI() {
  const currentId = getGoogleClientId();
  const configured = isClientIdConfigured(currentId);

  el.authConfigBadge.textContent = configured ? 'Configurado' : 'Pendiente';
  el.authConfigBadge.classList.toggle('is-ready', configured);
  el.authConfigDetails.open = !configured;

  const displayValue = configured ? currentId : '';
  el.inlineClientIdInput.value = displayValue;
  el.settingsClientIdInput.value = displayValue;
}

function applyClientId(rawValue) {
  const value = String(rawValue ?? '').trim();
  if (!isClientIdConfigured(value)) {
    return false;
  }
  saveGoogleClientId(value);
  resetGoogleAuth();
  initGoogleAuth(value);
  syncClientIdUI();
  clearAlert();
  showToast('Client ID guardado. Ya podés iniciar sesión con Google.');
  return true;
}

function showSignedOutUI() {
  el.authPanel.hidden = false;
  el.appPanel.hidden = true;
  el.monthSelect.hidden = true;
  el.btnSync.hidden = true;
  el.btnSignout.hidden = true;
  clearFinancialView();
}

function clearFinancialView() {
  el.kpiSaldoReal.textContent = '—';
  el.kpiDeudaTarjeta.textContent = '—';
  el.kpiDeudaOtros.textContent = '—';
  el.metaIngresos.textContent = '—';
  el.metaCaja.textContent = '—';
  el.metaTarjeta.textContent = '—';
  el.capacityPill.textContent = '— / 48 filas';
  el.movimientosContainer.innerHTML = '';
  el.cuotasContainer.innerHTML = '';
  el.fixedChips.innerHTML = '';
}

function showSignedInUI() {
  el.authPanel.hidden = true;
  el.appPanel.hidden = false;
  el.monthSelect.hidden = false;
  el.btnSync.hidden = false;
  el.btnSignout.hidden = false;
}

function handleApiError(err, fallbackMsg = 'Ocurrió un error al comunicarse con Google Sheets.') {
  const msg = err?.message || fallbackMsg;
  if (err?.status === 401 || msg.includes('401 Unauthorized')) {
    showSignedOutUI();
    showAlert(
      'Tu sesión de Google venció. Volvé a iniciar sesión para seguir cargando datos.',
      { variant: 'error', showReauth: true }
    );
    return;
  }
  if (msg === 'Not authenticated' || msg.includes('popup_closed') || msg.includes('interaction_required')) {
    return;
  }
  showAlert(msg, { variant: 'error', showReauth: false });
}

async function handleSignInClick() {
  clearAlert();
  const clientId = getGoogleClientId();
  if (!isClientIdConfigured(clientId)) {
    el.authConfigDetails.open = true;
    el.inlineClientIdInput.focus();
    showAlert(
      'Primero pegá tu Google OAuth Client ID público en la sección de configuración de abajo.',
      { variant: 'warn' }
    );
    return;
  }

  el.btnSignin.disabled = true;
  el.alertReauthBtn.disabled = true;
  try {
    initGoogleAuth(clientId);
    await getAccessToken({ interactive: true });
    showSignedInUI();
    await loadAllData({ interactive: false });
  } catch (err) {
    const message = err?.message || 'No se pudo iniciar sesión con Google.';
    showAlert(message, { variant: 'error' });
  } finally {
    el.btnSignin.disabled = false;
    el.alertReauthBtn.disabled = false;
  }
}

function handleSignOutClick() {
  revokeAccessToken();
  state.monthData = null;
  state.cuotas = [];
  clearAlert();
  showSignedOutUI();
  showToast('Sesión cerrada correctamente.');
}

// ===== Data Loading & Rendering =====
async function loadAllData(options = { interactive: false }) {
  setSyncSpinning(true);
  try {
    const [config, monthData, cuotas] = await Promise.all([
      fetchConfig(options),
      fetchMonthData(state.activeMonth, options),
      fetchCuotas(options),
    ]);
    state.config = config;
    state.monthData = monthData;
    state.cuotas = cuotas;

    renderConfig();
    renderMonthData();
    renderCuotas();
    clearAlert();
  } catch (err) {
    handleApiError(err, 'No se pudieron cargar los datos desde FINANZAS 2027.');
  } finally {
    setSyncSpinning(false);
  }
}

async function loadMonthOnly(sheetName) {
  setSyncSpinning(true);
  try {
    state.monthData = await fetchMonthData(sheetName, { interactive: false });
    renderMonthData();
    clearAlert();
  } catch (err) {
    handleApiError(err, `No se pudo leer la pestaña ${sheetName}.`);
  } finally {
    setSyncSpinning(false);
  }
}

function renderConfig() {
  // Categorías
  const prevCat = el.inputCategoria.value;
  el.inputCategoria.innerHTML = '';
  const placeholderOpt = document.createElement('option');
  placeholderOpt.value = '';
  placeholderOpt.textContent = 'Seleccioná una categoría…';
  el.inputCategoria.appendChild(placeholderOpt);

  for (const cat of state.config.categories) {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    el.inputCategoria.appendChild(opt);
  }
  if (prevCat && state.config.categories.includes(prevCat)) {
    el.inputCategoria.value = prevCat;
  }

  // Medios de Pago
  const prevMethod = getSelectedPaymentMethod();
  el.methodsPills.innerHTML = '';
  state.config.paymentMethods.forEach((method, idx) => {
    const wrap = document.createElement('div');
    wrap.className = 'method-pill';

    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'medioPago';
    input.id = `method-${idx}`;
    input.value = method;
    if (prevMethod ? prevMethod === method : idx === 0) {
      input.checked = true;
    }

    const label = document.createElement('label');
    label.htmlFor = input.id;
    label.textContent = method;

    wrap.append(input, label);
    el.methodsPills.appendChild(wrap);
  });

  // Gastos Fijos rápidos
  el.fixedChips.innerHTML = '';
  if (!state.config.fixedExpenses.length) {
    const p = document.createElement('p');
    p.className = 'empty-state';
    p.textContent = 'No se encontraron gastos fijos en CONFIG!E2:F.';
    el.fixedChips.appendChild(p);
    return;
  }

  for (const item of state.config.fixedExpenses) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fixed-chip';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'fixed-chip-name';
    nameSpan.textContent = item.detalle;

    const amtSpan = document.createElement('span');
    amtSpan.className = 'fixed-chip-amount';
    amtSpan.textContent = formatArs(item.monto);

    btn.append(nameSpan, amtSpan);
    btn.addEventListener('click', () => applyFixedExpense(item));
    el.fixedChips.appendChild(btn);
  }
}

function guessCategoryForFixedExpense(detalle) {
  const normalized = detalle.toLowerCase();
  const categories = state.config.categories;

  const findExactOrPartial = (keywords) =>
    categories.find((c) => keywords.some((kw) => c.toLowerCase().includes(kw)));

  if (normalized.includes('gimnas')) return findExactOrPartial(['gimnas']);
  if (normalized.includes('claro') || normalized.includes('tel')) {
    return findExactOrPartial(['telefon', 'celul']);
  }
  if (normalized.includes('deezer') || normalized.includes('google')) {
    return findExactOrPartial(['gastos personales', 'personales', 'suscrip']);
  }
  return findExactOrPartial([normalized]) || findExactOrPartial(['gastos personales']) || '';
}

function applyFixedExpense(item) {
  const tipoInput = el.movementForm.querySelector('input[name="tipo"][value="gasto_caja"]');
  if (tipoInput) tipoInput.checked = true;
  updateFormForTipo('gasto_caja');

  el.inputFecha.value = el.inputFecha.value || getDefaultDateForMonth(state.activeMonth);
  el.inputMonto.value = item.monto > 0 ? item.monto.toFixed(2) : '';
  el.inputDetalle.value = item.detalle;

  const matchedCat = guessCategoryForFixedExpense(item.detalle);
  if (matchedCat) {
    el.inputCategoria.value = matchedCat;
  }

  el.inputMonto.focus();
  el.movementForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
  showToast(`Precargado: ${item.detalle}. Elegí el medio de pago y confirmá.`);
}

function renderMonthData() {
  const data = state.monthData;
  if (!data) return;

  el.kpiSaldoReal.textContent = data.summary.saldoRealActual || data.closing.saldoReal || '—';
  el.kpiDeudaTarjeta.textContent = data.closing.deudaTarjeta || '—';
  el.kpiDeudaOtros.textContent = data.closing.deudaOtros || '—';

  el.metaIngresos.textContent = data.summary.ingresosTotales || '—';
  el.metaCaja.textContent = data.summary.gastosCaja || '—';
  el.metaTarjeta.textContent = data.summary.nuevaDeudaTarjeta || '—';

  el.capacityPill.textContent = `${data.occupiedCount} / ${data.capacity} filas`;
  el.capacityPill.classList.toggle('is-full', data.nextAvailableRow === null);
  el.capacityPill.classList.toggle(
    'is-near-full',
    data.nextAvailableRow !== null && data.occupiedCount >= 40
  );

  if (data.nextAvailableRow === null) {
    el.targetRowHint.textContent = `${data.sheetName} alcanzó el límite de 48 filas con fórmulas (3–50).`;
    el.btnSubmitMovement.disabled = true;
  } else {
    el.targetRowHint.textContent = `Próxima fila libre: ${data.sheetName} · Fila ${data.nextAvailableRow} (A:G)`;
    el.btnSubmitMovement.disabled = false;
  }

  // Sugerencias de detalle
  el.detalleSuggestions.innerHTML = '';
  for (const s of data.suggestions) {
    const opt = document.createElement('option');
    opt.value = s;
    el.detalleSuggestions.appendChild(opt);
  }

  // Tabla de movimientos (más reciente arriba)
  el.movimientosSubtitle.textContent = `${data.sheetName} · ${data.occupiedCount} registro${data.occupiedCount === 1 ? '' : 's'}`;
  el.movimientosContainer.innerHTML = '';

  if (!data.movements.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = `Todavía no hay movimientos cargados en ${data.sheetName}.`;
    el.movimientosContainer.appendChild(empty);
    return;
  }

  const wrapper = document.createElement('div');
  wrapper.className = 'table-wrapper';
  wrapper.tabIndex = 0;
  wrapper.setAttribute('role', 'region');
  wrapper.setAttribute('aria-labelledby', 'movimientos-caption');

  const table = document.createElement('table');
  table.className = 'data-table table-movimientos';

  const caption = document.createElement('caption');
  caption.id = 'movimientos-caption';
  caption.textContent = `Movimientos registrados en ${data.sheetName} (filas 3–50)`;
  table.appendChild(caption);

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const colTitle of ['Fecha', 'Categoría', 'Detalle', 'Medio', 'Monto', 'Saldo Real']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = colTitle;
    if (colTitle === 'Monto' || colTitle === 'Saldo Real') {
      th.className = 'col-num';
    }
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  const ordered = [...data.movements].reverse();

  for (const m of ordered) {
    const tr = document.createElement('tr');

    const thFecha = document.createElement('th');
    thFecha.scope = 'row';
    thFecha.className = 'mono';
    thFecha.textContent = m.fecha || `Fila ${m.rowNumber}`;

    const tdCat = document.createElement('td');
    tdCat.textContent = m.categoria || '—';

    const tdDet = document.createElement('td');
    tdDet.textContent = m.detalle || '—';

    const tdMedio = document.createElement('td');
    tdMedio.textContent = m.medioPago || '—';

    const tdMonto = document.createElement('td');
    tdMonto.className = 'col-num';
    if (m.ingreso) {
      tdMonto.classList.add('amount-ingreso');
      tdMonto.textContent = `+${m.ingreso}`;
    } else if (m.gastoTarjeta) {
      tdMonto.classList.add('amount-tarjeta');
      tdMonto.textContent = `T: ${m.gastoTarjeta}`;
    } else if (m.gastoCaja) {
      tdMonto.classList.add('amount-caja');
      tdMonto.textContent = `-${m.gastoCaja}`;
    } else {
      tdMonto.textContent = '—';
    }

    const tdSaldo = document.createElement('td');
    tdSaldo.className = 'col-num';
    tdSaldo.textContent = m.saldoReal || '—';

    tr.append(thFecha, tdCat, tdDet, tdMedio, tdMonto, tdSaldo);
    tbody.appendChild(tr);
  }

  table.appendChild(tbody);
  wrapper.appendChild(table);
  el.movimientosContainer.appendChild(wrapper);
}

function renderCuotas() {
  const filter = state.cuotaFilter;
  const pendingItems = state.cuotas.filter(
    (item) => item.estado.toLowerCase() !== 'pagado'
  );
  const pendingSum = pendingItems.reduce((acc, item) => acc + item.valorNumeric, 0);
  el.cuotasPendingTotal.textContent = formatArs(pendingSum);

  const visible = state.cuotas.filter((item) => {
    if (filter === 'Todas') return true;
    const isPaid = item.estado.toLowerCase() === 'pagado';
    return filter === 'Pagado' ? isPaid : !isPaid;
  });

  el.cuotasContainer.innerHTML = '';
  if (!visible.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent =
      filter === 'Todas'
        ? 'No hay cuotas registradas en CUOTAS 2027.'
        : `No hay cuotas con estado "${filter}".`;
    el.cuotasContainer.appendChild(empty);
    return;
  }

  const wrapper = document.createElement('div');
  wrapper.className = 'table-wrapper';
  wrapper.tabIndex = 0;
  wrapper.setAttribute('role', 'region');
  wrapper.setAttribute('aria-labelledby', 'cuotas-caption');

  const table = document.createElement('table');
  table.className = 'data-table table-cuotas';

  const caption = document.createElement('caption');
  caption.id = 'cuotas-caption';
  caption.textContent = `Listado de cuotas (${visible.length})`;
  table.appendChild(caption);

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const colTitle of ['Compra', 'Cuota', 'Valor', 'Vencimiento', 'Estado', 'Acción']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = colTitle;
    if (colTitle === 'Valor') th.className = 'col-num';
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  for (const item of visible) {
    const isPaid = item.estado.toLowerCase() === 'pagado';
    const nextStatus = isPaid ? 'Pendiente' : 'Pagado';

    const tr = document.createElement('tr');

    const thCompra = document.createElement('th');
    thCompra.scope = 'row';
    thCompra.textContent = item.compra || '—';

    const tdCuota = document.createElement('td');
    tdCuota.className = 'mono';
    tdCuota.textContent = item.cuota || '—';

    const tdValor = document.createElement('td');
    tdValor.className = 'col-num';
    tdValor.textContent = item.valorFormatted || formatArs(item.valorNumeric);

    const tdVenc = document.createElement('td');
    tdVenc.textContent = item.vencimiento || '—';

    const tdEstado = document.createElement('td');
    const pill = document.createElement('span');
    pill.className = `status-pill ${isPaid ? 'is-pagado' : 'is-pendiente'}`;
    pill.textContent = item.estado || 'Pendiente';
    tdEstado.appendChild(pill);

    const tdAccion = document.createElement('td');
    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = `btn-small ${isPaid ? '' : 'is-accent'}`;
    actionBtn.textContent = isPaid ? 'Pasar a pendiente' : 'Marcar pagado';
    actionBtn.addEventListener('click', () => {
      openConfirmDialog({
        title: 'Confirmar cambio de cuota',
        description: 'Se actualizará únicamente la columna de estado en tu planilla.',
        confirmLabel: 'Confirmar cambio',
        rows: [
          ['Acción', `Cambiar estado a ${nextStatus}`],
          ['Hoja / Celda', `CUOTAS 2027 · E${item.rowNumber}`],
          ['Compra', `${item.compra}${item.cuota ? ` (${item.cuota})` : ''}`],
          ['Valor', item.valorFormatted || formatArs(item.valorNumeric)],
          ['Filas afectadas', '1'],
        ],
        onConfirm: async () => {
          await updateCuotaStatus(item.rowNumber, nextStatus, { interactive: false });
          showToast(`Cuota actualizada a ${nextStatus} (fila ${item.rowNumber}).`);
          state.cuotas = await fetchCuotas({ interactive: false });
          renderCuotas();
        },
      });
    });
    tdAccion.appendChild(actionBtn);

    tr.append(thCompra, tdCuota, tdValor, tdVenc, tdEstado, tdAccion);
    tbody.appendChild(tr);
  }

  table.appendChild(tbody);
  wrapper.appendChild(table);
  el.cuotasContainer.appendChild(wrapper);
}

// ===== Form Helpers =====
function getSelectedTipo() {
  const checked = el.movementForm.querySelector('input[name="tipo"]:checked');
  return checked ? checked.value : 'gasto_caja';
}

function getSelectedPaymentMethod() {
  const checked = el.methodsPills.querySelector('input[name="medioPago"]:checked');
  return checked ? checked.value : '';
}

function selectPaymentMethodByName(targetName) {
  const lower = targetName.toLowerCase();
  const match = Array.from(el.methodsPills.querySelectorAll('input[name="medioPago"]')).find(
    (input) => input.value.toLowerCase() === lower
  );
  if (match) match.checked = true;
}

function updateFormForTipo(tipo) {
  el.metodoError.style.display = 'none';
  if (tipo === 'gasto_tarjeta') {
    el.methodsLegend.textContent = 'Medio de Pago';
    selectPaymentMethodByName('Credito');
  } else if (tipo === 'ingreso') {
    el.methodsLegend.textContent = 'Medio de Pago (opcional)';
  } else {
    el.methodsLegend.textContent = 'Medio de Pago';
    if (getSelectedPaymentMethod().toLowerCase() === 'credito') {
      const nonCredit = Array.from(el.methodsPills.querySelectorAll('input[name="medioPago"]')).find(
        (input) => input.value.toLowerCase() !== 'credito'
      );
      if (nonCredit) nonCredit.checked = true;
    }
  }
}

async function handleMovementSubmit(event) {
  event.preventDefault();
  if (state.busy) return;

  if (!el.movementForm.checkValidity()) {
    el.movementForm.reportValidity();
    return;
  }

  const tipo = getSelectedTipo();
  const fecha = el.inputFecha.value;
  const monto = Number(el.inputMonto.value);
  const categoria = el.inputCategoria.value;
  const detalle = el.inputDetalle.value.trim();
  let medioPago = getSelectedPaymentMethod();

  if (tipo !== 'ingreso' && !medioPago) {
    el.metodoError.style.display = 'block';
    return;
  }
  el.metodoError.style.display = 'none';

  const dateMonthSheet = sheetNameForDate(fecha);
  const targetSheet = dateMonthSheet || state.activeMonth;

  if (!dateMonthSheet) {
    showAlert(
      `La fecha elegida no pertenece a 2027. Se cargará en la pestaña seleccionada (${state.activeMonth}).`,
      { variant: 'warn' }
    );
  }

  el.btnSubmitMovement.disabled = true;
  try {
    const nextRow = await fetchFreshNextRow(targetSheet, { interactive: false });
    if (nextRow === null) {
      showAlert(
        `La pestaña ${targetSheet} ya tiene ocupadas las 48 filas con fórmulas (3 a 50). No se escribió ningún dato para no romper tus resúmenes.`,
        { variant: 'error' }
      );
      return;
    }

    const rowValues = buildMovementRowValues({
      fecha,
      categoria,
      detalle,
      medioPago,
      tipo,
      monto,
    });

    openConfirmDialog({
      title: 'Confirmar movimiento',
      description: 'Se escribirá únicamente el rango A:G sin tocar tus fórmulas de saldo.',
      confirmLabel: 'Confirmar y guardar',
      rows: [
        ['Acción', `Cargar ${TIPO_LABELS[tipo]}`],
        ['Hoja / Rango', `${targetSheet} · A${nextRow}:G${nextRow}`],
        ['Fecha', fecha],
        ['Categoría', categoria],
        ['Detalle', detalle],
        ['Medio Pago', medioPago || '(vacío)'],
        ['Monto', formatArs(monto)],
        ['Filas afectadas', '1'],
      ],
      onConfirm: async () => {
        await writeMovement(targetSheet, nextRow, rowValues, { interactive: false });
        showToast(`Guardado en ${targetSheet} · Fila ${nextRow}.`);

        // Mantener fecha y tipo para cargas rápidas seguidas
        el.inputMonto.value = '';
        el.inputDetalle.value = '';
        movementFormValidator.resetState();

        if (targetSheet !== state.activeMonth) {
          state.activeMonth = targetSheet;
          el.monthSelect.value = targetSheet;
        }
        await loadMonthOnly(state.activeMonth);
      },
    });
  } catch (err) {
    handleApiError(err, 'No se pudo preparar el movimiento.');
  } finally {
    el.btnSubmitMovement.disabled = false;
  }
}

// ===== Confirmation Dialog =====
function openConfirmDialog({ title, description, rows, confirmLabel, onConfirm }) {
  el.confirmTitle.textContent = title;
  el.confirmDesc.textContent = description;
  el.confirmOkBtn.textContent = confirmLabel || 'Confirmar y guardar';
  el.confirmOkBtn.disabled = false;

  el.confirmList.innerHTML = '';
  for (const [label, value] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    el.confirmList.append(dt, dd);
  }

  state.pendingConfirmAction = onConfirm;
  el.confirmDialog.showModal();
}

async function handleConfirmOk() {
  const action = state.pendingConfirmAction;
  if (!action || state.busy) return;
  state.busy = true;
  el.confirmOkBtn.disabled = true;
  const origLabel = el.confirmOkBtn.textContent;
  el.confirmOkBtn.textContent = 'Guardando…';

  try {
    await action();
    state.pendingConfirmAction = null;
    el.confirmDialog.close();
  } catch (err) {
    el.confirmDialog.close();
    handleApiError(err, 'No se pudo guardar en Google Sheets.');
  } finally {
    state.busy = false;
    el.confirmOkBtn.disabled = false;
    el.confirmOkBtn.textContent = origLabel;
  }
}

// ===== View Switching =====
function setActiveView(viewName) {
  state.activeView = viewName;
  el.viewCarga.hidden = viewName !== 'carga';
  el.viewMovimientos.hidden = viewName !== 'movimientos';
  el.viewCuotas.hidden = viewName !== 'cuotas';

  for (const btn of el.sectionBtns) {
    if (btn.dataset.view === viewName) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  }
}

async function copyOriginText() {
  try {
    await navigator.clipboard.writeText(AUTHORIZED_ORIGIN);
    showToast('Origen copiado: ' + AUTHORIZED_ORIGIN);
  } catch {
    showToast('Copiá manualmente: ' + AUTHORIZED_ORIGIN, 'error');
  }
}

// ===== Init =====
function populateMonthSelect() {
  el.monthSelect.innerHTML = '';
  for (const sheet of MONTH_SHEETS) {
    const opt = document.createElement('option');
    opt.value = sheet;
    opt.textContent = sheet;
    if (sheet === state.activeMonth) opt.selected = true;
    el.monthSelect.appendChild(opt);
  }
}

function bindEvents() {
  el.headerSheetLink.href = SPREADSHEET_URL;

  el.btnSignin.addEventListener('click', handleSignInClick);
  el.alertReauthBtn.addEventListener('click', handleSignInClick);
  el.btnSignout.addEventListener('click', handleSignOutClick);
  el.alertDismissBtn.addEventListener('click', clearAlert);

  el.btnSync.addEventListener('click', () => loadAllData({ interactive: false }));

  el.monthSelect.addEventListener('change', async () => {
    state.activeMonth = el.monthSelect.value;
    el.inputFecha.value = getDefaultDateForMonth(state.activeMonth);
    await loadMonthOnly(state.activeMonth);
  });

  el.sectionBtns.forEach((btn) => {
    btn.addEventListener('click', () => setActiveView(btn.dataset.view));
  });

  el.cuotaFilterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.cuotaFilter = btn.dataset.cuotaFilter;
      for (const b of el.cuotaFilterBtns) {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      }
      renderCuotas();
    });
  });

  el.movementForm.addEventListener('change', (e) => {
    if (e.target.name === 'tipo') {
      updateFormForTipo(e.target.value);
    }
    if (e.target.name === 'medioPago') {
      el.metodoError.style.display = 'none';
    }
  });

  el.movementForm.addEventListener('submit', handleMovementSubmit);
  el.movementForm.addEventListener('reset', () => {
    window.setTimeout(() => {
      el.inputFecha.value = getDefaultDateForMonth(state.activeMonth);
      el.metodoError.style.display = 'none';
      updateFormForTipo(getSelectedTipo());
    });
  });

  // Modals
  initDialogLightDismissFallback(el.confirmDialog);
  initDialogLightDismissFallback(el.settingsDialog);

  el.confirmCancelBtn.addEventListener('click', () => {
    state.pendingConfirmAction = null;
    el.confirmDialog.close();
  });
  el.confirmOkBtn.addEventListener('click', handleConfirmOk);
  el.confirmDialog.addEventListener('close', () => {
    state.pendingConfirmAction = null;
  });

  el.btnSettings.addEventListener('click', () => {
    syncClientIdUI();
    el.settingsDialog.showModal();
  });
  el.settingsCloseBtn.addEventListener('click', () => el.settingsDialog.close());

  el.btnCopyOriginInline.addEventListener('click', copyOriginText);
  el.btnCopyOriginModal.addEventListener('click', copyOriginText);

  el.inlineClientIdForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = el.inlineClientIdInput.value.trim();
    if (!applyClientId(raw)) {
      el.inlineClientIdInput.setCustomValidity('Ingresá un Client ID válido terminado en .apps.googleusercontent.com.');
      el.inlineClientIdInput.checkValidity();
      el.inlineClientIdInput.classList.add('user-invalid-fallback');
      el.inlineClientIdInput.setAttribute('aria-invalid', 'true');
      el.inlineClientIdInput.focus();
      el.inlineClientIdInput.setCustomValidity('');
      return;
    }
    inlineClientValidator.resetState();
  });

  el.settingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = el.settingsClientIdInput.value.trim();
    if (!applyClientId(raw)) {
      el.settingsClientIdInput.setCustomValidity('Ingresá un Client ID válido terminado en .apps.googleusercontent.com.');
      el.settingsClientIdInput.checkValidity();
      el.settingsClientIdInput.classList.add('user-invalid-fallback');
      el.settingsClientIdInput.setAttribute('aria-invalid', 'true');
      el.settingsClientIdInput.focus();
      el.settingsClientIdInput.setCustomValidity('');
      return;
    }
    settingsClientValidator.resetState();
    el.settingsDialog.close();
  });
}

function waitForGsiAndInit() {
  if (window.google?.accounts?.oauth2) {
    initGoogleAuth(getGoogleClientId());
    return;
  }
  let attempts = 0;
  const timer = window.setInterval(() => {
    attempts += 1;
    if (window.google?.accounts?.oauth2) {
      initGoogleAuth(getGoogleClientId());
      window.clearInterval(timer);
    } else if (attempts >= 40) {
      window.clearInterval(timer);
    }
  }, 250);
}

function bootstrap() {
  populateMonthSelect();
  el.inputFecha.value = getDefaultDateForMonth(state.activeMonth);

  movementFormValidator = initFormValidation(el.movementForm);
  inlineClientValidator = initFormValidation(el.inlineClientIdForm);
  settingsClientValidator = initFormValidation(el.settingsForm);

  syncClientIdUI();
  bindEvents();
  waitForGsiAndInit();

  if (hasValidAccessToken()) {
    showSignedInUI();
    loadAllData({ interactive: false });
  } else {
    showSignedOutUI();
  }
}

bootstrap();
