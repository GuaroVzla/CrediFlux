'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Shield, Key, Lock, User, Users, Smartphone, DollarSign, Menu,
  TrendingUp, AlertTriangle, CheckCircle, Clock, Calendar, History,
  CreditCard, Search, Plus, Trash2, Edit3, Eye, EyeOff, FileText,
  Upload, Sparkles, RefreshCw, LogOut, Sun, Moon, ArrowUpRight,
  ArrowDownRight, Check, X, ChevronRight, ChevronDown, ChevronUp, PieChart,
  ShoppingBag, Building, ShieldCheck, Phone, MapPin, Award, UserPlus,
  Wallet, Ban,
  HelpCircle, AlertCircle, Briefcase, Save, Coins, Landmark,
  Link2, Copy, ArrowLeftRight
} from 'lucide-react';
import { getTrustLevelConfig, computeClientTrust } from '@/modules/trust/service.js';
import useDebouncedValue from '@/hooks/useDebouncedValue.js';
import usePaginationController from '@/hooks/usePaginationController.js';
import PaginationControls from '@/components/ui/PaginationControls.jsx';
import dynamic from 'next/dynamic';

// Los modales sólo se necesitan al abrir un financiamiento: cargarlos de forma
// diferida reduce el JavaScript de la primera carga del dashboard.
const LoanEditModal = dynamic(() => import('@/components/loans/LoanEditModal'), { ssr: false });
const LoanCreateModal = dynamic(() => import('@/components/loans/LoanCreateModal'), { ssr: false });
import { checkIsExpired, calculateLicenseProgress } from '@/modules/license/service.js';
import {
  getProductMargin,
  getAutoSalePrice,
  PRODUCT_INSTALLMENT_TERMS,
  computeInstallmentSalePrice,
  getProductInstallmentPlans,
  isCashProduct,
} from '@/modules/products/pricing.js';
import {
  PAYMENT_FREQUENCIES,
  PAYMENT_WEEKDAYS,
  normalizePaymentSchedule,
  validatePaymentSchedule,
} from '@/modules/products/payment-schedule';
import { fmtUsd, fmtBs } from '@/shared/lib/format.js';
import { todayLocalIso } from '@/shared/lib/local-date.js';
import { formatDni, formatPhone } from '@/shared/lib/contact-masks.js';
import { resolveApprovedClient } from '@/shared/lib/client-preselection.js';
import { computeVisualSignature } from '@/shared/lib/visual-signature-client.js';
import {
  computeAbono,
  computeCashCapitalPayment,
  computeCashInterestOnlyPayment,
  computeProductFreeAbono,
  pendingBalance,
} from '@/modules/loans/abono';
import { computeInstallmentPayment } from '@/modules/loans/installment';
import { computeLoanProgress } from '@/modules/loans/progress';
import {
  loanFinancedUsd,
  paymentRealizedProfitUsd,
  paymentRecoveredCapitalUsd,
} from '@/modules/payments/profit';
import { buildInstallmentLedger } from '@/modules/payments/installment-ledger';
import { hasPaymentReportsChanged } from '@/modules/payments/reports-diff';
import { computeDashboardMetrics } from '@/modules/dashboard/metrics';

const PATTERN_FALLBACK_IMAGE = '/uploads/sample-voucher.svg';

/** Etiquetas visibles para los reportes de pago recibidos por el enlace público. */
const PAYMENT_REPORT_TYPE_LABELS = {
  cuota: 'Pago de cuota',
  abono: 'Abono',
  interest_only: 'Pago de intereses',
  capital: 'Abono a capital',
};

/** Resumen legible de la programación de pago configurada en un producto. */
function productPaymentScheduleSummary(product) {
  const frequency = product?.paymentFrequency;
  if (frequency === 'semanal') {
    const weekday = PAYMENT_WEEKDAYS.find((day) => day.value === Number(product?.paymentWeekday));
    return { label: 'Semanal', detail: weekday?.label || 'Sin día' };
  }
  if (frequency === 'quincenal') {
    const days = Array.isArray(product?.paymentDays) ? product.paymentDays : [];
    return {
      label: 'Quincenal',
      detail: days.length >= 2 ? `Días ${days[0]} y ${days[1]}` : 'Sin días',
    };
  }
  if (frequency === 'mensual') {
    const days = Array.isArray(product?.paymentDays) ? product.paymentDays : [];
    return { label: 'Mensual', detail: days.length >= 1 ? `Día ${days[0]}` : 'Sin día' };
  }
  return null;
}

/** Estado inicial del modal de baja de financiamientos (selección de motivo + confirmación). */
const emptyDeleteLoanModal = () => ({
  open: false,
  loan: null,
  processing: false,
  step: 'choose',
  reason: null
});

/** Estado inicial del modal de registro manual (creación o edición). */
const createEmptyManualRecord = () => ({
  open: false,
  saving: false,
  mode: 'create',
  id: null,
  type: 'compra',
  bankOrigin: '',
  reference: '',
  amountBs: '',
  amountUsdt: '',
  feeBs: '',
  date: todayLocalIso()
});

/** Opciones del formulario de cambios (origen y cuenta destino). */
const CHANGE_FUND_OPTIONS = ['USD Fiat', 'USDT', 'Zelle', 'Zinli', 'Wally', 'PayPal', 'Airtm', 'Bybit', 'Crypto Pay'];
/** Porcentajes de ganancia permitidos en un cambio. */
const CHANGE_PERCENTAGE_OPTIONS = ['1%', '1.5%', '2%', '2.5%', '3%', '3.5%', '4%', '4.5%', '5%', '5.5%', '6%', '6.5%'];
const parseChangePercentage = (value) => {
  const parsed = Number(String(value || '').replace('%', '').trim());
  return Number.isFinite(parsed) ? parsed : 0;
};
const createEmptyChangeForm = () => ({ origin: '', destination: '', amount: '', percentage: '' });
/** Ganancia neta y total de un cambio a partir del monto y el porcentaje. */
const computeChangeValues = (amount, percentage) => {
  const base = Number(amount);
  const pct = parseChangePercentage(percentage);
  if (!Number.isFinite(base) || base <= 0 || pct <= 0) return { profit: 0, total: 0 };
  const profit = Number(((base * pct) / 100).toFixed(2));
  return { profit, total: Number((base + profit).toFixed(2)) };
};

/** Capital P2P: fondo de trabajo registrado para operar; el KPI suma estos montos. */
const CAPITAL_P2P_CHANNEL = 'capital_p2p';
const createEmptyCapitalP2PForm = () => ({ amount: '', date: todayLocalIso(), note: '' });

const getIsoWeekKey = (date = new Date()) => {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
};

const getIsoWeekRange = (weekValue) => {
  const match = String(weekValue || '').match(/^(\d{4})-W(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - jan4Day + 1 + (week - 1) * 7);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  const fmt = (d) => d.toISOString().slice(0, 10);
  return { start: fmt(monday), end: fmt(sunday) };
};

/** Imagen de patrón con sustitución automática si la URL falla o expira. */
const PatternImage = React.memo(function PatternImage({ src, alt, className = '', wrapperClassName = '' }) {
  const [displaySrc, setDisplaySrc] = useState(src || PATTERN_FALLBACK_IMAGE);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setDisplaySrc(src || PATTERN_FALLBACK_IMAGE);
    setFailed(false);
  }, [src]);

  return (
    <div className={`relative ${wrapperClassName}`}>
      <img
        src={displaySrc}
        alt={alt}
        className={className}
        onError={() => {
          if (!failed && displaySrc !== PATTERN_FALLBACK_IMAGE) {
            setFailed(true);
            setDisplaySrc(PATTERN_FALLBACK_IMAGE);
          }
        }}
      />
      {failed && (
        <span className="absolute bottom-1 left-1 rounded bg-slate-950/85 px-1.5 py-0.5 text-xs text-amber-400 border border-amber-500/30">
          Imagen no disponible
        </span>
      )}
    </div>
  );
});

/** Préstamo activo: excluye completados y dados de baja (archivados/lista negra). */
const isActiveLoan = (l) => Boolean(l) && !l.archived && l.status !== 'completado' && l.status !== 'archivado';

/** El proxy firma el inicio de sesión en cf_session_start (24 h absoluto). */
const SESSION_START_COOKIE = 'cf_session_start';
const ABSOLUTE_TIMEOUT_MS = 24 * 60 * 60 * 1000;

function getInitialSessionStart() {
  if (typeof window === 'undefined') return Date.now();
  try {
    const value = Number(window.localStorage.getItem('session_start'));
    if (Number.isFinite(value) && value > 0 && Date.now() - value < ABSOLUTE_TIMEOUT_MS) return value;
  } catch (e) {}
  return Date.now();
}

function getServerSessionStart() {
  if (typeof document === 'undefined') return null;
  try {
    const match = document.cookie.match(/(?:^|;\s*)cf_session_start=([^;]+)/);
    if (!match) return null;
    const value = Number(decodeURIComponent(match[1]).split('.')[0]);
    return Number.isFinite(value) && value > 0 && Date.now() - value < ABSOLUTE_TIMEOUT_MS ? value : null;
  } catch (e) {
    return null;
  }
}

const PURGE_TARGET_KEYS = [
  'payments',
  'loans',
  'clients',
  'products',
  'ecommerce',
  'capital'
];

const PURGE_TARGET_OPTIONS = [
  ['payments', 'Historial de financiamientos (pagos)'],
  ['loans', 'Eliminar financiamientos'],
  ['clients', 'Clientes'],
  ['products', 'Productos'],
  ['ecommerce', 'Registro cronológico de transacciones de e-commerce'],
  ['capital', 'Capital operativo (montos e historial de aportes y retiros)']
];

const EMPTY_PURGE_TARGETS = Object.fromEntries(PURGE_TARGET_KEYS.map((key) => [key, false]));

/* Accesibilidad de modales: el foco queda atrapado dentro del diálogo visible
 * y vuelve al disparador cuando se cierra. */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getVisibleModal() {
  if (typeof document === 'undefined') return null;
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]'));
  return dialogs.filter((el) => el.getClientRects().length > 0).pop() || null;
}

function getFocusableElements(container) {
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getClientRects().length > 0 && !el.hasAttribute('disabled')
  );
}

export default function CrediFluxApp() {
  // Authentication & Session
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  // Session lifecycle state
  const [sessionStart, setSessionStart] = useState(getInitialSessionStart);
  const [idleTimeout, setIdleTimeout] = useState(30 * 60 * 1000); // 30 minutos en ms
  const [absoluteTimeout, setAbsoluteTimeout] = useState(24 * 60 * 60 * 1000); // 24 horas en ms
  const [loginInput, setLoginInput] = useState({ username: '', password: '' });
  const [authError, setAuthError] = useState('');
  const [themeDark, setThemeDark] = useState(true);

  // Active Tab: 'dashboard' | 'loans' | 'clients' | 'products' | 'ecommerce' | 'settings'
  const [activeTab, setActiveTab] = useState('dashboard');
  const [loading, setLoading] = useState(true);

  // Dashboard: filtros cronológicos
  const [dashPeriodMode, setDashPeriodMode] = useState('month'); // 'month' | 'year' | 'range'
  const [dashMonth, setDashMonth] = useState(new Date().toISOString().slice(0, 7)); // YYYY-MM
  const [dashYear, setDashYear] = useState(String(new Date().getFullYear()));
  const [dashDateFrom, setDashDateFrom] = useState('');
  const [dashDateTo, setDashDateTo] = useState('');

  // Core Data States
  const [clients, setClients] = useState([]);
  const [products, setProducts] = useState([]);
  const [loans, setLoans] = useState([]);
  const [payments, setPayments] = useState([]);
  const [ecommerceData, setEcommerceData] = useState({ summary: {}, transactions: [] });

  // Solicitudes enviadas desde el enlace público. Se muestran en el KPI
  // "Cobros vencidos y solicitudes" y generan una notificación al llegar.
  const [leads, setLeads] = useState([]);
  const [leadBusyId, setLeadBusyId] = useState(null);
  const [shareCopied, setShareCopied] = useState(false);
  const previousPendingCountRef = useRef(null);
  const pendingLeads = leads.filter(l => l && l.status === 'pendiente');
  const pendingLeadCount = pendingLeads.length;

  // Reportes de pago enviados desde el enlace público /pago. Conviven en la
  // misma bandeja que las solicitudes, pero se distinguen visualmente.
  const [paymentReports, setPaymentReports] = useState([]);
  const [paymentReportBusyId, setPaymentReportBusyId] = useState(null);
  const [receiptPreview, setReceiptPreview] = useState({ open: false, url: '', title: '' });
  const pendingPaymentReports = paymentReports.filter(r => r && r.status === 'pendiente');
  const pendingPaymentReportCount = pendingPaymentReports.length;

  // Capital (Aportes y Retiros)
  const [capitalModal, setCapitalModal] = useState({ open: false, tab: 'movimiento', type: 'APORTE_CAPITAL', amount: '', notes: '', loading: false });
  const [capitalMovements, setCapitalMovements] = useState([]);
  const [capitalSummary, setCapitalSummary] = useState({aportes: 0, retiros: 0, netCapital: 0, count: 0 });
  const [settings, setSettings] = useState({});
  const [adminUsersList, setAdminUsersList] = useState([]);
  // La clave revelada se muestra tras un clic y se oculta al volver a hacer clic
  // (o automáticamente después de unos segundos).
  const [revealedPassword, setRevealedPassword] = useState(null);
  const passwordRequestIdRef = useRef(0);
  const passwordHideTimerRef = useRef(null);
  const hidePasswordRef = useRef(null);
  const [receiptPatterns, setReceiptPatterns] = useState([]);

  // Modal para Cargar/Editar Patrón de Comprobante (Admin)
  const [patternModal, setPatternModal] = useState(false);
  const [editingPatternId, setEditingPatternId] = useState(null);
  const [patternForm, setPatternForm] = useState({
    bankName: '',
    referenceFormat: '',
    keywords: '',
    notes: '',
    isActive: true,
    file: null,
    filePreview: null,
    processing: false
  });
  const patternFileInputRef = useRef(null);
  const importSettingsInputRef = useRef(null);

  // Parámetros Avanzados del Motor OCR (Endpoints, Modelos Seleccionados y Umbrales)
  const [ocrAdvancedOpen, setOcrAdvancedOpen] = useState(false);
  const [ocrEndpointsForm, setOcrEndpointsForm] = useState({
    openai: 'https://api.openai.com/v1/chat/completions',
    gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
    ocrspace: 'https://api.ocr.space/parse/image',
    tesseract: 'local'
  });
  const [ocrModelsForm, setOcrModelsForm] = useState({
    openai: 'gpt-4o-mini',
    gemini: 'gemini-1.5-flash',
    ocrspace: 'Engine2',
    tesseract: 'spa+eng'
  });
  const [ocrThresholdsForm, setOcrThresholdsForm] = useState({
    ocrConfidenceMin: 0.8,
    strictBankMatch: false,
    requireReferenceMatch: true
  });

  // Modals
  const [clientModal, setClientModal] = useState({ open: false, data: null });
  const [productModal, setProductModal] = useState({ open: false, data: null });
  const [productFormCost, setProductFormCost] = useState('');
  const [productFormIsUsdt, setProductFormIsUsdt] = useState(false);
  const [productFormIsCash, setProductFormIsCash] = useState(false);
  const [productFormRates, setProductFormRates] = useState({ '2': '0', '3': '0', '4': '0', '5': '0', '6': '0' });
  const [productFormPaymentFrequency, setProductFormPaymentFrequency] = useState('');
  const [productFormPaymentWeekday, setProductFormPaymentWeekday] = useState('');
  const [productFormPaymentDays, setProductFormPaymentDays] = useState(['', '']);

  useEffect(() => {
    if (!productModal.open) return;
    const purchase = productModal.data?.metadata?.purchase;
    const isUsdtPurchase = purchase?.currency === 'USDT' && Number(purchase?.originalCost) > 0;
    setProductFormIsUsdt(isUsdtPurchase);
    setProductFormCost(
      isUsdtPurchase
        ? String(purchase.originalCost)
        : (productModal.data?.costPrice != null ? String(productModal.data.costPrice) : '')
    );
    // La bandera persistida es la fuente única; `isCashProduct` sólo contempla
    // productos legacy donde el efectivo se deducía del nombre o la categoría.
    setProductFormIsCash(isCashProduct(productModal.data));
    setProductFormRates({
      '2': String(productModal.data?.installmentRates?.['2'] ?? 0),
      '3': String(productModal.data?.installmentRates?.['3'] ?? 0),
      '4': String(productModal.data?.installmentRates?.['4'] ?? 0),
      '5': String(productModal.data?.installmentRates?.['5'] ?? 0),
      '6': String(productModal.data?.installmentRates?.['6'] ?? 0),
    });
    setProductFormPaymentFrequency(productModal.data?.paymentFrequency || '');
    setProductFormPaymentWeekday(
      productModal.data?.paymentWeekday != null ? String(productModal.data.paymentWeekday) : ''
    );
    const savedDays = Array.isArray(productModal.data?.paymentDays) ? productModal.data.paymentDays : [];
    setProductFormPaymentDays([
      savedDays[0] != null ? String(savedDays[0]) : '',
      savedDays[1] != null ? String(savedDays[1]) : '',
    ]);
  }, [productModal.open, productModal.data]);
  const [loanModal, setLoanModal] = useState({ open: false, data: null });
  const [loanSaving, setLoanSaving] = useState(false);
  const [leadLinkModal, setLeadLinkModal] = useState({ open: false, solicitudUrl: '', pagoUrl: '', loading: false, copied: '', error: '' });
  const [quickPayModal, setQuickPayModal] = useState({ open: false, loan: null });
  const [quickPayMode, setQuickPayMode] = useState('cuota');
  const [cashPaymentType, setCashPaymentType] = useState('capital');
  const [quickPayAmount, setQuickPayAmount] = useState('');
  const [quickPayInstallment, setQuickPayInstallment] = useState('');
  const [quickPaySaving, setQuickPaySaving] = useState(false);
  const [expandedLoanId, setExpandedLoanId] = useState(null);
  const [viewHistoryClient, setViewHistoryClient] = useState(null);
  const [notification, setNotification] = useState(null);
  const toastTimerRef = useRef(null);

  // Admin New User Modal (Formulario de Registro Exclusivo de Admin)
  const [newUserModal, setNewUserModal] = useState(false);
  const [newUserForm, setNewUserForm] = useState({
    name: '',
    username: '',
    password: '',
    address: '',
    phone: '',
    licenseDurationMonths: 1,
    assignedLicenseKey: ''
  });

  // Admin Edit User Modal
  const [editUserModal, setEditUserModal] = useState({ open: false, user: null });
  const [purgeModal, setPurgeModal] = useState({
    open: false,
    user: null,
    targets: { ...EMPTY_PURGE_TARGETS },
    filter: { period: 'all', day: '', month: '', year: '', until: '' },
    processing: false
  });

  const purgeTargetSelection = PURGE_TARGET_KEYS.map((key) => Boolean(purgeModal.targets?.[key]));
  const allPurgeTargetsSelected = purgeTargetSelection.every(Boolean);
  const somePurgeTargetsSelected = purgeTargetSelection.some(Boolean);
  const selectAllPurgeRef = useRef(null);

  useEffect(() => {
    if (selectAllPurgeRef.current) {
      selectAllPurgeRef.current.indeterminate = somePurgeTargetsSelected && !allPurgeTargetsSelected;
    }
  }, [somePurgeTargetsSelected, allPurgeTargetsSelected, purgeModal.open]);

  // End-user license renewal form
  const [renewLicenseKey, setRenewLicenseKey] = useState('');

  // Motor IA de Ajustes: proveedor OCR seleccionado, credenciales por proveedor y resultado de prueba
  const [ocrProvider, setOcrProvider] = useState('openai');
  // Sólo contiene lo que el admin escribe en esta sesión. El servidor nunca
  // devuelve API Keys en claro: aquí se guardan máscaras para mostrar estado.
  const [ocrProviderKeys, setOcrProviderKeys] = useState({
    openai: '',
    gemini: '',
    ocrspace: '',
    tesseract: ''
  });
  const [ocrKeyHints, setOcrKeyHints] = useState({
    openai: '',
    gemini: '',
    ocrspace: '',
    tesseract: ''
  });
  const [ocrClearKey, setOcrClearKey] = useState(null);
  const [ocrConnectionTest, setOcrConnectionTest] = useState({ status: 'idle', message: '' });
  const [testingConnection, setTestingConnection] = useState(false);

  // E-Commerce OCR Upload Form State
  const [ocrForm, setOcrForm] = useState({
    type: 'venta_usdt',
    date: todayLocalIso(),
    dateTouched: false,
    file: null,
    filePreview: null,
    processing: false,
    ocrExtracted: null,
    operationRate: '',
    feeBs: '',
    amountUsd: '',
    isPagoMovil: false
  });

  // Registro manual de transacciones (creación y edición, sin comprobante OCR)
  const [manualRecord, setManualRecord] = useState(createEmptyManualRecord);

  // Origen del último comprobante analizado por el OCR (banco | binance | desconocido).
  const ocrDetectedSource = String(ocrForm.ocrExtracted?.origenComprobante || 'desconocido').toLowerCase();
  // Monto USD pendiente: sólo se exige mientras haya un comprobante por registrar.
  const ocrAmountUsdMissing = Boolean(ocrForm.file) && ocrDetectedSource === 'banco' && !(Number(ocrForm.amountUsd) > 0);

  // Transactions table filters & sort
  const [txSearch, setTxSearch] = useState('');
  const [txTypeFilter, setTxTypeFilter] = useState('todos');
  const [txStartDate, setTxStartDate] = useState(() => todayLocalIso());
  const [txEndDate, setTxEndDate] = useState(() => todayLocalIso());
  const [txQuickEdit, setTxQuickEdit] = useState({ open: false, saving: false, id: null, type: 'compra', amountUSD: '' });
  const [txSortField, setTxSortField] = useState('date');
  const [txSortDir, setTxSortDir] = useState('desc');

  // Calculations module
  const [calcPeriod, setCalcPeriod] = useState('month');
  const [calcDate, setCalcDate] = useState(todayLocalIso().slice(0, 7));
  const fileInputRef = useRef(null);
  const amountUsdInputRef = useRef(null);

  // Cambios (e-commerce): registro de operaciones con ganancia por porcentaje
  const [changeModal, setChangeModal] = useState({ open: false });
  const [changeForm, setChangeForm] = useState(createEmptyChangeForm);
  const [changeSaving, setChangeSaving] = useState(false);
  const [showChangeHistory, setShowChangeHistory] = useState(false);
  const [changeHistoryStart, setChangeHistoryStart] = useState('');
  const [changeHistoryEnd, setChangeHistoryEnd] = useState('');
  const [changeHistorySearch, setChangeHistorySearch] = useState('');
  const [changeHistorySort, setChangeHistorySort] = useState({ field: 'date', dir: 'desc' });
  const [changeDeletingId, setChangeDeletingId] = useState(null);
  const changeFormValues = computeChangeValues(changeForm.amount, changeForm.percentage);

  // Capital P2P (e-commerce): fondo registrado y editable; alimenta su KPI.
  const [capitalP2PModal, setCapitalP2PModal] = useState({ open: false, mode: 'create', id: null });
  const [capitalP2PForm, setCapitalP2PForm] = useState(createEmptyCapitalP2PForm);
  const [capitalP2PSaving, setCapitalP2PSaving] = useState(false);
  const [capitalP2PDeletingId, setCapitalP2PDeletingId] = useState(null);

  // Search & Filter
  const [clientSearch, setClientSearch] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [productSort, setProductSort] = useState({ field: 'name', dir: 'asc' });
  const [debtorStatusFilter, setDebtorStatusFilter] = useState('todos');
  const [loanSearch, setLoanSearch] = useState('');
  const [loanSort, setLoanSort] = useState({ field: 'clientName', dir: 'asc' });
  const [historyModal, setHistoryModal] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  // Historial con paginación y ventana temporal server-side. La carga inicial
  // del dashboard sigue trayendo `payments` completo para los KPIs; el modal
  // consulta sólo la página visible.
  const [historyWindow, setHistoryWindow] = useState('all');
  const [historyServerPage, setHistoryServerPage] = useState(1);
  const [historyReload, setHistoryReload] = useState(0);
  const [historyServer, setHistoryServer] = useState({ loading: false, error: false, data: null });
  const [loanStatsFilter, setLoanStatsFilter] = useState(() => {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const today = now.toISOString().slice(0, 10);
    return { mode: 'month', day: today, month: ym, year: String(now.getFullYear()), from: today, to: today };
  });
  const [deleteLoanModal, setDeleteLoanModal] = useState(emptyDeleteLoanModal);
  const [blacklist, setBlacklist] = useState([]);
  const [blacklistModal, setBlacklistModal] = useState(false);
  const [blacklistSearch, setBlacklistSearch] = useState('');
  const [restoringBlacklistId, setRestoringBlacklistId] = useState(null);

  // Tasas de cambio: BCV (oficial, dolarapi.com) y promedio P2P de Binance (VES/USDT)
  const [dolarRates, setDolarRates] = useState({
    oficial: null,
    p2pAverage: null,
    p2pBuy: null,
    p2pSell: null,
    p2pUpdatedAt: null,
    loading: false,
    error: false
  });

  // Búsquedas con debounce: el input responde al instante, los filtros costosos
  // se recalculan 250 ms después de que el usuario deje de escribir.
  const debouncedLoanSearch = useDebouncedValue(loanSearch);
  const debouncedClientSearch = useDebouncedValue(clientSearch);
  const debouncedProductSearch = useDebouncedValue(productSearch);
  const debouncedTxSearch = useDebouncedValue(txSearch);
  const debouncedHistorySearch = useDebouncedValue(historySearch);
  const debouncedBlacklistSearch = useDebouncedValue(blacklistSearch);

  // Paginación client-side (los totales para KPIs/chips se siguen calculando
  // sobre los arrays completos).
  const capitalPagingController = usePaginationController(8);
  // El reset incluye todos los filtros que reducen la lista, no solo la búsqueda:
  // de lo contrario la página quedaría fuera de rango al filtrar por estado/tipo.
  const loanPagingController = usePaginationController(10, `${debouncedLoanSearch}|${debtorStatusFilter}`);
  const clientPagingController = usePaginationController(10, debouncedClientSearch);
  const productPagingController = usePaginationController(10, debouncedProductSearch);
  const txPagingController = usePaginationController(10, `${debouncedTxSearch}|${txTypeFilter}|${txStartDate}|${txEndDate}`);
  const historyPagingController = usePaginationController(10, debouncedHistorySearch);
  const blacklistPagingController = usePaginationController(10, debouncedBlacklistSearch);
  const patternPagingController = usePaginationController(10);
  const capitalPaging = capitalPagingController.slice(capitalMovements);
  const patternPaging = patternPagingController.slice(receiptPatterns);

  // Historial de pagos: página y búsqueda se resuelven en el servidor.
  useEffect(() => {
    if (!historyModal) return undefined;
    const controller = new AbortController();
    const params = new URLSearchParams({
      page: String(historyServerPage),
      pageSize: '10',
    });
    const term = debouncedHistorySearch.trim();
    if (term) params.set('search', term);
    if (historyWindow !== 'all') params.set('months', String(historyWindow));

    setHistoryServer(prev => ({ ...prev, loading: true, error: false }));
    fetch(`/api/payments?${params.toString()}`, {
      headers: { 'x-user-id': currentUser?.id || '' },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(res => res.json())
      .then(data => {
        if (!data?.success) throw new Error(data?.error || 'No se pudo cargar el historial');
        setHistoryServer({ loading: false, error: false, data });
      })
      .catch(error => {
        if (error?.name === 'AbortError') return;
        setHistoryServer({ loading: false, error: true, data: null });
      });

    return () => controller.abort();
  }, [historyModal, debouncedHistorySearch, historyWindow, historyServerPage, historyReload, currentUser?.id]);

  // Contact support info for expired license
  const SUPPORT_CONTACT_TEXT = "Licencia del sistema caducada, favor comunicarse con el administrador del sistema. Informacion de contacto: telefono: +584126770824 correo: Oswaldoserrano18@gmail.com";

  // Show Toast Notification. Se cancela el timer anterior para que un aviso
  // nuevo no sea borrado por el aviso precedente, y se limpia al desmontar.
  const notify = useCallback((msg, type = 'success') => {
    setNotification({ msg, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setNotification(null);
      toastTimerRef.current = null;
    }, 5000);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  // Notificación del sistema: se dispara cuando llegan solicitudes nuevas
  // (el primer conteo sólo inicializa la referencia para no avisar al cargar).
  useEffect(() => {
    const previous = previousPendingCountRef.current;
    previousPendingCountRef.current = pendingLeadCount;
    if (previous === null || pendingLeadCount <= previous) return;
    const delta = pendingLeadCount - previous;
    notify(`${delta} nueva${delta > 1 ? 's' : ''} solicitud${delta > 1 ? 'es' : ''} de financiamiento pendiente${delta > 1 ? 's' : ''}. Revisa el dashboard.`);
  }, [pendingLeadCount, notify]);

  // ---------- Vista previa de clave: clic para mostrar / clic para ocultar ----------
  // No usamos AbortController: en Next 16 abortar una petición mientras el proxy/middleware
  // está activo provoca un ECONNRESET/uncaughtException en el servidor de desarrollo.
  // Las respuestas obsoletas se descartan con un token secuencial y la clave se
  // oculta sola a los 15 segundos para no dejarla expuesta en pantalla.
  const PASSWORD_REVEAL_MS = 15000;

  const hidePassword = () => {
    passwordRequestIdRef.current += 1;
    if (passwordHideTimerRef.current) {
      clearTimeout(passwordHideTimerRef.current);
      passwordHideTimerRef.current = null;
    }
    setRevealedPassword(null);
  };
  hidePasswordRef.current = hidePassword;

  const togglePassword = async (user) => {
    const isCurrentlyShown = revealedPassword?.userId === user.id && revealedPassword.password;
    if (isCurrentlyShown) {
      hidePassword();
      return;
    }

    hidePassword();
    const requestId = passwordRequestIdRef.current;
    setRevealedPassword({ userId: user.id, password: null, loading: true, reason: null });
    try {
      const res = await fetch('/api/admin/reveal-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser?.id || ''
        },
        body: JSON.stringify({ userId: user.id }),
        cache: 'no-store'
      });
      const data = await res.json().catch(() => ({}));
      // Si hizo clic en otro usuario o volvió a ocultar, ignoramos la respuesta.
      if (passwordRequestIdRef.current !== requestId) return;
      if (res.ok && data.success && data.available && data.password) {
        setRevealedPassword({ userId: user.id, password: data.password, loading: false, reason: null });
        passwordHideTimerRef.current = setTimeout(() => {
          passwordHideTimerRef.current = null;
          hidePasswordRef.current?.();
        }, PASSWORD_REVEAL_MS);
      } else {
        const reason = data.code === 'PREVIEW_UNAVAILABLE' ? 'unavailable' : (data.reason || 'hash');
        setRevealedPassword({ userId: user.id, password: null, loading: false, reason });
      }
    } catch {
      if (passwordRequestIdRef.current !== requestId) return;
      setRevealedPassword({ userId: user.id, password: null, loading: false, reason: 'error' });
    }
  };

  useEffect(() => {
    const release = () => hidePasswordRef.current?.();
    const releaseIfHidden = () => { if (document.hidden) release(); };
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', releaseIfHidden);
    return () => {
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', releaseIfHidden);
      if (passwordHideTimerRef.current) clearTimeout(passwordHideTimerRef.current);
      hidePasswordRef.current?.();
    };
  }, []);

  // Accesibilidad de modales: Escape cierra, Tab queda atrapado dentro del
  // diálogo visible y el foco vuelve al disparador al cerrar.
  const modalTriggerRef = useRef(null);
  const modalOpenRef = useRef(false);

  useEffect(() => {
    const handleKeydown = (event) => {
      if (event.key === 'Escape') {
        if (receiptPreview.open) { setReceiptPreview({ open: false, url: '', title: '' }); return; }
        if (capitalModal.open) { setCapitalModal(prev => ({ ...prev, open: false })); return; }
        if (newUserModal) { setNewUserModal(false); return; }
        if (editUserModal.open) { setEditUserModal({ open: false, user: null }); return; }
        if (historyModal) { setHistoryModal(false); return; }
        if (deleteLoanModal.open) { setDeleteLoanModal(emptyDeleteLoanModal()); return; }
        if (blacklistModal) { setBlacklistModal(false); return; }
        if (clientModal.open) { setClientModal({ open: false, data: null }); return; }
        if (loanModal.open) { setLoanModal({ open: false, data: null }); return; }
        if (leadLinkModal.open) { setLeadLinkModal({ open: false, solicitudUrl: '', pagoUrl: '', loading: false, copied: '', error: '' }); return; }
        if (quickPayModal.open) {
          setQuickPayModal({ open: false, loan: null });
          setQuickPayAmount('');
          setQuickPayInstallment('');
          return;
        }
        if (productModal.open) { setProductModal({ open: false, data: null }); return; }
        if (patternModal) { setPatternModal(false); return; }
        if (purgeModal.open) { setPurgeModal(prev => ({ ...prev, open: false })); return; }
        if (viewHistoryClient) { setViewHistoryClient(null); return; }
        if (manualRecord.open) { setManualRecord(createEmptyManualRecord()); return; }
        if (changeModal.open) { setChangeModal({ open: false }); return; }
        if (showChangeHistory) { setShowChangeHistory(false); return; }
        if (txQuickEdit.open) { setTxQuickEdit(prev => ({ ...prev, open: false, saving: false })); return; }
        return;
      }

      if (event.key !== 'Tab') return;
      const modal = getVisibleModal();
      if (!modal) return;
      const focusables = getFocusableElements(modal);
      if (focusables.length === 0) {
        event.preventDefault();
        modal.focus?.();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (!modal.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    // Al abrir el primer diálogo se recuerda el disparador; al cerrar el
    // último se devuelve el foco allí (o se ignora si ya no existe).
    const visibleModal = getVisibleModal();
    if (visibleModal) {
      if (!modalOpenRef.current) {
        modalOpenRef.current = true;
        modalTriggerRef.current = document.activeElement;
        if (!visibleModal.contains(document.activeElement)) {
          const [firstFocusable] = getFocusableElements(visibleModal);
          (firstFocusable || visibleModal).focus?.();
        }
      }
    } else if (modalOpenRef.current) {
      modalOpenRef.current = false;
      const trigger = modalTriggerRef.current;
      modalTriggerRef.current = null;
      if (trigger && trigger.isConnected) trigger.focus?.();
    }

    window.addEventListener('keydown', handleKeydown);
    return () => window.removeEventListener('keydown', handleKeydown);
  }, [
    capitalModal.open, newUserModal, editUserModal.open, historyModal,
    deleteLoanModal.open, blacklistModal, clientModal.open, loanModal.open,
    leadLinkModal.open, quickPayModal.open, productModal.open, patternModal, purgeModal.open,
    viewHistoryClient, manualRecord.open, receiptPreview.open,
    changeModal.open, showChangeHistory, txQuickEdit.open
  ]);

  // Escucha solicitudes creadas desde el formulario público (/solicitar) en
  // otra pestaña para reflejarlas inmediatamente en el KPI sin recargar.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.BroadcastChannel === 'undefined') return;
    const bc = new window.BroadcastChannel('crediflux-leads');
    bc.onmessage = (event) => {
      if (event.data?.type === 'lead-created' && event.data?.lead) {
        // El formulario difunde el ID ya persistido. Si el dashboard ya cargó
        // esa solicitud, no duplicarla: un ID fantasma daría 404 al aprobar.
        const incomingId = String(event.data.lead.id || '');
        setLeads(prev => (
          !incomingId || prev.some(l => String(l.id) === incomingId)
            ? prev
            : [...prev, event.data.lead]
        ));
      }
    };
    return () => bc.close();
  }, []);

  // --- Session lifecycle -------------------------------------------------
  const idleTimerRef = useRef(null);
  const absoluteTimerRef = useRef(null);

  // Single logout implementation. Declared before the session effect so the
  // timers can call it safely (no temporal-dead-zone reference).
  const handleLogout = useCallback(async (reason = 'user-initiated') => {
    let serverLogoutOk = false;
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' })
      });
      serverLogoutOk = res.ok && Boolean((await res.json().catch(() => ({})))?.success);
    } catch (e) {}

    try {
      ['crediflux_token', 'crediflux_user', 'ricardo_token', 'ricardo_user',
        'session_start', 'idle_timeout', 'absolute_timeout'
      ].forEach(key => localStorage.removeItem(key));
      document.cookie = `${SESSION_START_COOKIE}=; path=/; max-age=0`;
      document.cookie = 'cf_last_activity=; path=/; max-age=0';
    } catch (e) {}

    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    if (absoluteTimerRef.current) clearTimeout(absoluteTimerRef.current);
    idleTimerRef.current = null;
    absoluteTimerRef.current = null;

    setIsAuthenticated(false);
    setCurrentUser(null);
    notify(
      serverLogoutOk
        ? 'Sesión cerrada correctamente'
        : 'Sesión cerrada en este equipo, pero el servidor no pudo confirmarla. Vuelve a intentarlo si compartes el dispositivo.',
      serverLogoutOk ? 'success' : 'error'
    );
  }, [notify]);

  // El proxy es la autoridad del reloj de sesión: su cookie firmada sobrevive a
  // recargas y a login en otra pestaña (localStorage puede estar vacío).
  useEffect(() => {
    if (!isAuthenticated) return;
    const serverStart = getServerSessionStart();
    if (serverStart && serverStart !== sessionStart) setSessionStart(serverStart);
  }, [isAuthenticated, sessionStart]);

  // Idle timeout (30 min) + absolute timeout (24 h) from session start.
  useEffect(() => {
    if (!isAuthenticated) return undefined;

    const logout = (reason) => handleLogout(reason);

    const resetIdleTimer = () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(() => logout('idle-timeout'), idleTimeout);
    };

    const remainingAbsolute = absoluteTimeout - (Date.now() - sessionStart);
    if (remainingAbsolute <= 0) {
      logout('absolute-timeout');
      return undefined;
    }
    absoluteTimerRef.current = setTimeout(() => logout('absolute-timeout'), remainingAbsolute);

    const activityEvents = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'];
    activityEvents.forEach(event =>
      window.addEventListener(event, resetIdleTimer, { passive: true })
    );
    resetIdleTimer();

    return () => {
      activityEvents.forEach(event => window.removeEventListener(event, resetIdleTimer));
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      if (absoluteTimerRef.current) clearTimeout(absoluteTimerRef.current);
    };
  }, [isAuthenticated, sessionStart, idleTimeout, absoluteTimeout, handleLogout]);

  // Preferencia de tema: persiste la elección y respeta la del sistema.
  // El login es siempre oscuro (.login-screen), así que no aplicamos el tema
  // guardado hasta que haya sesión: evitar que `:root:not(.dark)` remapeé
  // colores de la pantalla de acceso según el SO/navegador del usuario.
  useEffect(() => {
    if (!isAuthenticated) {
      document.documentElement.classList.add('dark');
      setThemeDark(true);
      return;
    }
    try {
      const stored = localStorage.getItem('crediflux_theme');
      const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
      const nextDark = stored ? stored === 'dark' : Boolean(prefersDark);
      setThemeDark(nextDark);
      document.documentElement.classList.toggle('dark', nextDark);
    } catch (e) {}
  }, [isAuthenticated]);

  // Toggle Dark/Light Theme
  const toggleTheme = () => {
    setThemeDark(prev => {
      const next = !prev;
      if (next) {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
      try { localStorage.setItem('crediflux_theme', next ? 'dark' : 'light'); } catch (e) {}
      return next;
    });
  };

  // Inicializa y valida la sesión contra Supabase (cookie httpOnly gestionada por @supabase/ssr).
  useEffect(() => {
    const bootstrapSession = async () => {
      // Restore the absolute-session clock from a previous tab reload.
      try {
        const storedStart = Number(localStorage.getItem('session_start'));
        if (Number.isFinite(storedStart) && storedStart > 0) setSessionStart(storedStart);
      } catch (e) {}

      const savedUser = localStorage.getItem('crediflux_user') || localStorage.getItem('ricardo_user');
      if (savedUser) {
        try {
          const parsedUser = JSON.parse(savedUser);
          setCurrentUser(parsedUser);
        } catch (e) {}
      }

      try {
        const res = await fetch('/api/auth', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));

        // 401 = la cookie de sesión no existe o expiró: se cierra la sesión local.
        if (res.status === 401) {
          localStorage.removeItem('crediflux_token');
          localStorage.removeItem('crediflux_user');
          localStorage.removeItem('ricardo_token');
          localStorage.removeItem('ricardo_user');
          setCurrentUser(null);
          setIsAuthenticated(false);
          return;
        }

        if (res.ok && data.success && data.user) {
          localStorage.setItem('crediflux_user', JSON.stringify(data.user));
          setCurrentUser(data.user);
          setIsAuthenticated(true);
          fetchAllData();
          return;
        }

        // 503 o error transitorio (Supabase aún no configurado, red caída):
        // se conserva la sesión local para no expulsar al usuario.
        if (savedUser) {
          setIsAuthenticated(true);
          fetchAllData();
        }
      } catch (e) {
        // Sin conexión: se conserva la sesión local solo para visualización.
        if (savedUser) {
          setIsAuthenticated(true);
          fetchAllData();
        }
      }
    };
    bootstrapSession();
  }, []);

  // Tasas de cambio: BCV oficial (dolarapi.com) + promedio ponderado P2P de Binance (VES/USDT)
  // El endpoint /api/binance-p2p cachea en servidor 3 minutos; forceP2P evita la caché (botón refrescar).
  const fetchDolarRates = async (options = {}) => {
    const forceP2P = Boolean(options.forceP2P);
    setDolarRates(prev => ({ ...prev, loading: true, error: false }));

    const [oficialResult, p2pResult] = await Promise.allSettled([
      fetch('https://ve.dolarapi.com/v1/dolares/oficial').then(r => r.json()),
      fetch(`/api/binance-p2p${forceP2P ? '?force=1' : ''}`, { cache: 'no-store' }).then(r => r.json())
    ]);

    setDolarRates(prev => {
      const next = { ...prev, loading: false, error: false };

      if (oficialResult.status === 'fulfilled') {
        const oficial = Number(oficialResult.value?.promedio);
        if (Number.isFinite(oficial) && oficial > 0) next.oficial = oficial;
      } else {
        next.error = true;
      }

      if (p2pResult.status === 'fulfilled' && p2pResult.value?.success) {
        const p2p = p2pResult.value;
        const average = Number(p2p.average);
        if (Number.isFinite(average) && average > 0) {
          next.p2pAverage = average;
          next.p2pBuy = Number(p2p.buy?.price) || null;
          next.p2pSell = Number(p2p.sell?.price) || null;
          next.p2pUpdatedAt = p2p.updatedAt || null;
        }
      } else {
        // Se conservan las últimas tasas P2P conocidas ante fallos transitorios de Binance
        next.error = true;
      }

      return next;
    });

    // Histórico de tasas BCV / Binance P2P en Supabase (RLS por usuario).
    if (isAuthenticated) {
      const officialRate = oficialResult.status === 'fulfilled' ? Number(oficialResult.value?.promedio) : NaN;
      const p2pPayload = p2pResult.status === 'fulfilled' ? p2pResult.value : null;
      const fetchedAt = new Date().toISOString();

      if (Number.isFinite(officialRate) && officialRate > 0) {
        fetch('/api/exchange-rates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source: 'bcv', rate: officialRate, fetchedAt })
        }).catch(() => {});
      }

      const p2pAverage = Number(p2pPayload?.average);
      if (p2pPayload?.success && Number.isFinite(p2pAverage) && p2pAverage > 0) {
        fetch('/api/exchange-rates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            source: 'binance_p2p',
            rate: p2pAverage,
            buyRate: Number(p2pPayload.buy?.price) || null,
            sellRate: Number(p2pPayload.sell?.price) || null,
            fetchedAt: p2pPayload.updatedAt || fetchedAt,
            raw: p2pPayload
          })
        }).catch(() => {});
      }
    }
  };

  // Actualización automática de tasas cada 5 minutos mientras la sesión esté activa.
  // El endpoint P2P cachea 3 minutos en servidor, por lo que no se satura la API pública.
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    const interval = setInterval(() => { fetchDolarRates(); }, 5 * 60 * 1000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  // Fetch all modules data from backend
  const fetchAllData = async (options = {}) => {
    setLoading(true);
    fetchDolarRates({ forceP2P: Boolean(options.forceP2P) });
    try {
      const savedUser = localStorage.getItem('crediflux_user') || localStorage.getItem('ricardo_user');
      const userId = savedUser ? JSON.parse(savedUser).id : '';

      const headers = { 'x-user-id': userId };

      // Una sola petición para los 7 módulos (una sola lectura del estado en el
      // servidor). Si el endpoint agregado falla, se mantiene el comportamiento
      // legado de 7 peticiones para no romper la sincronización.
      let resClients, resProducts, resLoans, resPayments, resEcom, resSettings, resCapital, resLeads, resPaymentReports;
      try {
        const resDashboard = await fetch('/api/dashboard', { headers, cache: 'no-store' });
        const dashboard = await resDashboard.json();
        if (!dashboard.success) throw new Error(dashboard.error || 'Dashboard no disponible');
        resLeads = dashboard.leads;
        resPaymentReports = dashboard.paymentReports;
        resClients = dashboard.clients;
        resProducts = dashboard.products;
        resLoans = dashboard.loans;
        resPayments = dashboard.payments;
        resEcom = dashboard.ecommerce;
        resSettings = dashboard.settings;
        resCapital = dashboard.capitalMovements;
      } catch (dashboardError) {
        [resClients, resProducts, resLoans, resPayments, resEcom, resSettings, resCapital, resPaymentReports] = await Promise.all([
          fetch('/api/clients', { headers, cache: 'no-store' }).then(r => r.json()),
          fetch('/api/products', { headers, cache: 'no-store' }).then(r => r.json()),
          fetch('/api/loans', { headers, cache: 'no-store' }).then(r => r.json()),
          fetch('/api/payments', { headers, cache: 'no-store' }).then(r => r.json()),
          fetch('/api/ecommerce', { headers, cache: 'no-store' }).then(r => r.json()),
          fetch('/api/settings', { headers, cache: 'no-store' }).then(r => r.json()),
          fetch('/api/capital-movements', { headers, cache: 'no-store' }).then(r => r.json()),
          fetch('/api/payment-reports', { headers, cache: 'no-store' }).then(r => r.json())
        ]);
      }

      if (resClients.success) {
        setClients(resClients.clients);
        setBlacklist(resClients.blacklist || []);
      }
      if (resProducts.success) {
        setProducts((resProducts.products || []).map(p => {
          const cost = Number(p.costPrice) || 0;
          let margin = Number(p.profitMarginPercent);
          if (!Number.isFinite(margin)) {
            margin = cost > 0 && Number(p.salePrice) > 0
              ? Number((((Number(p.salePrice) - cost) / cost) * 100).toFixed(1))
              : 30;
          }
          const sale = Number(p.salePrice) > 0
            ? Number(p.salePrice)
            : Number((cost * (1 + margin / 100)).toFixed(2));
          return {
            ...p,
            costPrice: cost,
            salePrice: sale,
            profitMarginPercent: margin,
            manualSalePrice: Boolean(p.manualSalePrice)
          };
        }));
      }
      if (resLoans.success) setLoans(resLoans.loans);
      if (resLeads?.success) setLeads(resLeads.leads || []);
      if (resPaymentReports?.success) setPaymentReports(resPaymentReports.paymentReports || []);
      if (resPayments?.success) setPayments(resPayments.payments || []);
      if (resEcom.success) setEcommerceData(resEcom);

      if (resSettings.success) {
        setSettings(resSettings.settings);
        const allowedUiProviders = ['openai', 'gemini', 'ocrspace', 'tesseract'];
        const nextProvider = allowedUiProviders.includes(resSettings.settings?.aiProvider)
          ? resSettings.settings.aiProvider
          : 'openai';
        setOcrProvider(nextProvider);
        const maskedKeys = resSettings.settings?.ocrKeysMasked || {};
        setOcrKeyHints({
          openai: maskedKeys.openai || '',
          gemini: maskedKeys.gemini || '',
          ocrspace: maskedKeys.ocrspace || '',
          tesseract: ''
        });
        setOcrProviderKeys({ openai: '', gemini: '', ocrspace: '', tesseract: '' });
        setOcrClearKey(null);
        if (resSettings.users) {
          setAdminUsersList(resSettings.users);
        }
        if (resSettings.receiptPatterns) {
          setReceiptPatterns(resSettings.receiptPatterns);
        }
        if (resSettings.settings?.ocrEndpoints) {
          setOcrEndpointsForm(prev => ({ ...prev, ...resSettings.settings.ocrEndpoints }));
        }
        if (resSettings.settings?.ocrModels) {
          setOcrModelsForm(prev => ({ ...prev, ...resSettings.settings.ocrModels }));
        }
        if (resSettings.settings?.ocrThresholds) {
          setOcrThresholdsForm(prev => ({
            ...prev,
            ...resSettings.settings.ocrThresholds,
            ocrConfidenceMin: resSettings.settings.ocrConfidenceMin ?? prev.ocrConfidenceMin
          }));
        }
        if (resSettings.currentUserInfo) {
          const updatedUser = {
            ...resSettings.currentUserInfo,
            isExpired: checkIsExpired(resSettings.currentUserInfo)
          };
          setCurrentUser(updatedUser);
          localStorage.setItem('crediflux_user', JSON.stringify(updatedUser));
        }
      }

      // Capital movements summary from API
      if (resCapital.success) {
        setCapitalMovements(resCapital.movements || []);
        setCapitalSummary(resCapital.summary || {aportes: 0, retiros: 0, netCapital: 0, count: 0 });
      }

      // Se devuelve la lista recién cargada para quien necesite resolver un
      // cliente inmediatamente (el state de React aún no se ha actualizado).
      return { clients: Array.isArray(resClients?.clients) ? resClients.clients : [] };
    } catch (err) {
      console.error('Error fetching data:', err);
      notify('Error al sincronizar datos', 'error');
    } finally {
      setLoading(false);
    }
  };

  /**
   * Refresca solo la bandeja de reportes de pago (y el KPI asociado) sin
   * recargar el resto del dashboard. Se usa al recibir avisos en vivo, al
   * volver a la pestaña y en el sondeo periódico de respaldo.
   */
  const refreshPaymentReports = useCallback(async () => {
    try {
      const savedUser = localStorage.getItem('crediflux_user') || localStorage.getItem('ricardo_user');
      const userId = savedUser ? JSON.parse(savedUser).id : '';
      const res = await fetch('/api/payment-reports', {
        cache: 'no-store',
        headers: { 'x-user-id': userId || currentUser?.id || '' }
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        const nextReports = Array.isArray(data.paymentReports) ? data.paymentReports : [];
        // Las URLs firmadas cambian en cada lectura; sin esta comparación el
        // dashboard completo se re-renderizaría cada 20 s aunque no haya cambios.
        setPaymentReports((previous) =>
          hasPaymentReportsChanged(previous, nextReports) ? nextReports : previous,
        );
      }
    } catch (e) {
      // Silencioso: es una actualización de fondo, no debe romper la sesión.
    }
  }, [currentUser?.id]);

  // Escucha en vivo los reportes creados desde /pago en otra pestaña del mismo
  // navegador: el formulario público difunde `payment-report-created`.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.BroadcastChannel === 'undefined') return;
    const bc = new window.BroadcastChannel('crediflux-payment-reports');
    bc.onmessage = (event) => {
      const type = event.data?.type;
      if (type === 'payment-report-created' || type === 'payment-report-resolved') {
        refreshPaymentReports();
      }
    };
    return () => bc.close();
  }, [refreshPaymentReports]);

  // Respaldo para reportes enviados desde otro dispositivo/navegador (donde
  // BroadcastChannel no llega): sondea la bandeja mientras el dashboard está
  // visible y refresca al recuperar el foco de la pestaña.
  useEffect(() => {
    if (!isAuthenticated || typeof window === 'undefined') return undefined;
    const POLL_MS = 20000;
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') refreshPaymentReports();
    };
    const interval = setInterval(refreshIfVisible, POLL_MS);
    document.addEventListener('visibilitychange', refreshIfVisible);
    window.addEventListener('focus', refreshIfVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshIfVisible);
      window.removeEventListener('focus', refreshIfVisible);
    };
  }, [isAuthenticated, refreshPaymentReports]);

  /** Activa o desactiva un producto directamente desde el catálogo. */
  const handleToggleProductActive = async (prod) => {
    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
    const nextActive = prod.isActive === false;
    try {
      const res = await fetch('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-user-id': currentUser.id },
        body: JSON.stringify({ id: prod.id, name: prod.name, isActive: nextActive }),
      });
      const d = await res.json();
      if (d.licenseExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
      if (!res.ok || !d.success) {
        notify(d.error || 'No se pudo cambiar el estado del producto', 'error');
        return;
      }
      notify(nextActive ? 'Producto activado' : 'Producto desactivado');
      fetchAllData();
    } catch (err) {
      notify(err?.message || 'Error de conexión al cambiar el estado', 'error');
    }
  };

  /**
   * Resuelve una solicitud pública desde el dashboard. Al aprobar, el backend
   * crea/reutiliza el cliente y devuelve los datos para abrir el modal de
   * financiamiento ya precargado; la frecuencia la elige el usuario en el modal.
   */
  const buildLeadLoanPayload = (lead, clientId, product) => {
    const isCash = Boolean(product?.isCash)
      || String(product?.category || '').toLowerCase() === 'efectivo'
      || /\befectivo\b/i.test(String(product?.name || ''));
    const principal = Number(lead.principal) > 0 ? Number(lead.principal) : (Number(product?.costPrice) || 0);
    const installmentCount = Number(lead.installmentCount) || 4;
    const interestRate = Number(lead.interestRate) || 0;
    const leadSchedule = normalizePaymentSchedule(
      lead.frequency || lead.metadata?.frequency,
      lead.paymentWeekday ?? lead.metadata?.paymentWeekday,
      lead.paymentDays ?? lead.metadata?.paymentDays
    );
    const productSchedule = normalizePaymentSchedule(
      product?.paymentFrequency,
      product?.paymentWeekday,
      product?.paymentDays
    );
    const schedule = leadSchedule.paymentFrequency ? leadSchedule : productSchedule;
    const frequency = schedule.paymentFrequency || 'quincenal';
    const scheduleError = validatePaymentSchedule(frequency, schedule.paymentWeekday, schedule.paymentDays);
    return {
      clientId,
      type: isCash ? 'dinero' : 'producto',
      productId: lead.productId || '',
      items: lead.productId ? [{ productId: lead.productId, quantity: Number(lead.quantity) || 1 }] : [],
      principal,
      downPayment: Number(lead.downPayment) || 0,
      interestMode: 'percent',
      interestRate,
      interestAmount: 0,
      installmentCount,
      frequency,
      startDate: new Date().toISOString().split('T')[0],
      notes: lead.notes || '',
      ...(scheduleError ? {} : {
        paymentWeekday: schedule.paymentWeekday,
        paymentDays: schedule.paymentDays,
      }),
      leadId: lead.id,
    };
  };

  const handleEditLead = (lead) => {
    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
    const product = (products || []).find(p => String(p.id) === String(lead.productId)) || null;
    const preselectedClient = resolveApprovedClient(null, clients, lead.dni);
    const clientId = preselectedClient?.id || lead.clientId || '';
    const basePayload = buildLeadLoanPayload(lead, clientId, product);
    setLoanModal({
      open: true,
      data: {
        ...basePayload,
        editingLeadId: lead.id,
        interestRateUnlocked: false,
      },
    });
  };

  const handleLeadDecision = async (lead, decision) => {
    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
    if (!lead?.id || leadBusyId) return;
    setLeadBusyId(String(lead.id));
    try {
      const savedUser = localStorage.getItem('crediflux_user') || localStorage.getItem('ricardo_user');
      const userId = savedUser ? JSON.parse(savedUser).id : '';
      const res = await fetch('/api/lead-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-user-id': userId || currentUser?.id || '' },
        body: JSON.stringify({ id: lead.id, decision, dni: lead.dni }),
      });
      const data = await res.json();
      if (data.licenseExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
      if (!res.ok || !data.success) {
        notify(data.error || 'No se pudo resolver la solicitud', 'error');
        return;
      }

      if (decision === 'approve') {
        const product = data.product || (products || []).find(p => String(p.id) === String(lead.productId)) || null;
        const approvedClient = data.client || null;
        const freshData = await fetchAllData();
        const preselectedClient = resolveApprovedClient(approvedClient, freshData?.clients, lead.dni);
        const clientId = preselectedClient?.id || approvedClient?.id || lead.clientId || '';
        const loanPayload = buildLeadLoanPayload(lead, clientId, product);

        const loanRes = await fetch('/api/loans', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-user-id': userId || currentUser?.id || '' },
          body: JSON.stringify(loanPayload),
        });
        const loanData = await loanRes.json().catch(() => ({}));
        if (loanData.licenseExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
        if (!loanRes.ok || !loanData.success) {
          notify(loanData.error || 'La solicitud fue aprobada, pero no se pudo generar el financiamiento', 'error');
          await fetchAllData();
          return;
        }
        await fetchAllData();
        notify(loanData.message || 'Solicitud aprobada y financiamiento generado');
        return;
      }

      await fetchAllData();
      notify(data.message || 'Solicitud rechazada y retirada de pendientes.');
    } catch (err) {
      notify(err?.message || 'Error de conexión al resolver la solicitud', 'error');
    } finally {
      setLeadBusyId(null);
    }
  };

  /**
   * Resuelve un reporte de pago enviado desde /pago. Aprobar registra el pago
   * real en la cartera; rechazar sólo retira el reporte de pendientes.
   */
  const handlePaymentReportDecision = async (report, decision) => {
    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
    if (!report?.id || paymentReportBusyId) return;
    setPaymentReportBusyId(String(report.id));
    try {
      const savedUser = localStorage.getItem('crediflux_user') || localStorage.getItem('ricardo_user');
      const userId = savedUser ? JSON.parse(savedUser).id : '';
      const res = await fetch('/api/payment-reports', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-user-id': userId || currentUser?.id || '' },
        body: JSON.stringify({ id: report.id, decision }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.licenseExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
      if (!res.ok || !data.success) {
        notify(data.error || 'No se pudo resolver el reporte de pago', 'error');
        return;
      }
      await fetchAllData();
      // Otras pestañas con el dashboard abierto deben reflejar la decisión.
      if (typeof window !== 'undefined' && typeof window.BroadcastChannel !== 'undefined') {
        const bc = new window.BroadcastChannel('crediflux-payment-reports');
        try {
          bc.postMessage({ type: 'payment-report-resolved', reportId: report.id });
        } finally {
          bc.close();
        }
      }
      notify(data.message || (decision === 'approve'
        ? 'Reporte aprobado y pago registrado.'
        : 'Reporte de pago rechazado.'));
    } catch (err) {
      notify(err?.message || 'Error de conexión al resolver el reporte de pago', 'error');
    } finally {
      setPaymentReportBusyId(null);
    }
  };

  /** Enlace compartible del formulario público. */
  const copyShareLink = async () => {
    try {
      const link = `${window.location.origin}/solicitud`;
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
      } else {
        const input = document.createElement('textarea');
        input.value = link;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setShareCopied(true);
      notify('Enlace del formulario copiado al portapapeles.');
      setTimeout(() => setShareCopied(false), 2500);
    } catch {
      notify('No se pudo copiar el enlace. Cópialo manualmente: /solicitud', 'error');
    }
  };

  /** Enlaces únicos del usuario autenticado: solicitud y reporte de pagos. */
  const openLeadLinkModal = async () => {
    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
    setLeadLinkModal({ open: true, solicitudUrl: '', pagoUrl: '', loading: true, copied: '', error: '' });
    try {
      const savedUser = localStorage.getItem('crediflux_user') || localStorage.getItem('ricardo_user');
      const userId = savedUser ? JSON.parse(savedUser).id : '';
      const res = await fetch('/api/lead-link', {
        cache: 'no-store',
        headers: { 'x-user-id': userId || currentUser?.id || '' }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.path) {
        throw new Error(data.error || 'No se pudo generar tu enlace');
      }
      const tokenMatch = String(data.path).match(/[?&]ref=([^&]+)/);
      const ref = tokenMatch ? tokenMatch[1] : '';
      const solicitudPath = data.shortPath || data.path;
      const pagoPath = data.paymentPath || `/pago${ref ? `?ref=${ref}` : ''}`;
      setLeadLinkModal({
        open: true,
        solicitudUrl: `${window.location.origin}${solicitudPath}`,
        pagoUrl: `${window.location.origin}${pagoPath}`,
        loading: false,
        copied: '',
        error: ''
      });
    } catch (err) {
      setLeadLinkModal(prev => ({
        ...prev,
        loading: false,
        error: err?.message || 'No se pudo generar tu enlace'
      }));
    }
  };

  const copyLeadLink = async (kind = 'solicitud') => {
    const url = kind === 'pago' ? leadLinkModal.pagoUrl : leadLinkModal.solicitudUrl;
    if (!url) return;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const input = document.createElement('textarea');
        input.value = url;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setLeadLinkModal(prev => ({ ...prev, copied: kind }));
      notify(kind === 'pago' ? 'Enlace de pago copiado al portapapeles.' : 'Enlace de solicitud copiado al portapapeles.');
      setTimeout(() => setLeadLinkModal(prev => ({ ...prev, copied: '' })), 2200);
    } catch {
      notify('No se pudo copiar el enlace. Cópialo manualmente desde el cuadro.', 'error');
    }
  };

  // Ordenamiento dinámico de la tabla de productos
  const toggleProductSort = (field) => {
    setProductSort(prev => prev.field === field
      ? { field, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
      : { field, dir: 'asc' });
  };

  // Persiste los cambios inline de la tabla (margen / precio de venta)
  const persistProduct = async (product, patch) => {
    try {
      const payload = {
        id: product.id,
        name: product.name,
        category: product.category,
        costPrice: Number(product.costPrice) || 0,
        stock: Number(product.stock) || 0,
        salePrice: product.salePrice,
        profitMarginPercent: getProductMargin(product),
        manualSalePrice: Boolean(product.manualSalePrice),
        ...patch
      };
      const res = await fetch('/api/products', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser?.id || ''
        },
        body: JSON.stringify(payload)
      });
      const d = await res.json();
      if (d.licenseExpired) {
        notify(SUPPORT_CONTACT_TEXT, 'error');
        return;
      }
      if (d.success && d.product) {
        setProducts(prev => prev.map(p => p.id === d.product.id ? d.product : p));
      } else if (!d.success) {
        notify(d.error || 'No se pudo guardar el producto', 'error');
      }
    } catch (err) {
      console.error('Error saving product:', err);
      notify('Error al guardar producto', 'error');
    }
  };

  // Ajuste del margen con flechas externas al campo (incremento/decremento)
  const stepProductMargin = (product, delta) => {
    const live = products.find(p => p.id === product.id) || product;
    const current = getProductMargin(live);
    const nextMargin = Number(Math.min(100, Math.max(0, current + delta)).toFixed(1));
    if (nextMargin === current) return;
    const cost = Number(live.costPrice) || 0;
    const nextSale = Number((cost * (1 + nextMargin / 100)).toFixed(2));
    setProducts(prev => prev.map(p => p.id === live.id
      ? { ...p, profitMarginPercent: nextMargin, salePrice: nextSale, manualSalePrice: false }
      : p));
    persistProduct(live, { profitMarginPercent: nextMargin, salePrice: nextSale, manualSalePrice: false });
  };

  // Elimina un cliente desde la tabla de registros
  const deleteClient = async (client) => {
    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
    if (!client?.id) return;
    if (!confirm(`¿Eliminar el cliente "${client.name}"? Esta acción no se puede deshacer.`)) return;
    try {
      const res = await fetch(`/api/clients?id=${encodeURIComponent(client.id)}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser?.id || ''
        }
      });
      const d = await res.json();
      if (d.licenseExpired) {
        notify(SUPPORT_CONTACT_TEXT, 'error');
        return;
      }
      if (d.success) {
        notify(d.message || 'Cliente eliminado');
        if (viewHistoryClient?.id === client.id) setViewHistoryClient(null);
        fetchAllData();
      } else {
        notify(d.error || 'Error al eliminar cliente', 'error');
      }
    } catch (err) {
      console.error('Error deleting client:', err);
      notify('Error de red al eliminar cliente', 'error');
    }
  };

  // Elimina un pago del historial y revierte la cuota asociada (actualiza cartera y estadísticas)
  const deletePaymentRecord = async (payment) => {
    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
    if (!payment?.id) return;
    if (!confirm(`¿Eliminar el pago registrado (${payment.clientName || 'cliente'}, $${Number(payment.amount || 0).toFixed(2)})? La cuota asociada volverá a pendiente y los cuadros estadísticos se actualizarán.`)) return;

    try {
      const res = await fetch(`/api/payments?id=${encodeURIComponent(payment.id)}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser?.id || ''
        }
      });
      const d = await res.json();
      if (d.licenseExpired) {
        notify(SUPPORT_CONTACT_TEXT, 'error');
        return;
      }
      if (d.success) {
        notify(d.message || 'Pago eliminado del historial');
        fetchAllData();
        setHistoryReload(prev => prev + 1);
      } else {
        notify(d.error || 'Error al eliminar pago', 'error');
      }
    } catch (err) {
      console.error('Error deleting payment:', err);
      notify('Error de red al eliminar pago', 'error');
    }
  };

  // Ejecuta la baja ya confirmada. El motivo define si se hace una eliminación
  // limpia (error de registro) o la baja por incumplimiento con lista negra.
  const confirmDeleteLoan = async () => {
    const { loan, reason } = deleteLoanModal;
    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
    if (!loan?.id || !reason) return;

    const modeParam = reason === 'registro_error' ? '&mode=error' : '';
    setDeleteLoanModal(prev => ({ ...prev, processing: true }));
    try {
      const res = await fetch(`/api/loans?id=${encodeURIComponent(loan.id)}${modeParam}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser?.id || ''
        }
      });
      const d = await res.json();
      if (d.licenseExpired) {
        notify(SUPPORT_CONTACT_TEXT, 'error');
        setDeleteLoanModal(prev => ({ ...prev, processing: false }));
        return;
      }
      if (d.success) {
        notify(d.message || (reason === 'registro_error'
          ? 'Financiamiento eliminado por error de registro'
          : 'Financiamiento dado de baja'));
        setDeleteLoanModal(emptyDeleteLoanModal());
        if (expandedLoanId === loan.id) setExpandedLoanId(null);
        fetchAllData();
      } else {
        notify(d.error || 'Error al eliminar el financiamiento', 'error');
        setDeleteLoanModal(prev => ({ ...prev, processing: false }));
      }
    } catch (err) {
      console.error('Error deleting loan:', err);
      notify('Error de red al dar de baja el financiamiento', 'error');
      setDeleteLoanModal(prev => ({ ...prev, processing: false }));
    }
  };

  // Reincorpora un cliente desde la Lista Negra a la tabla activa
  const restoreBlacklistedClient = async (entry) => {
    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
    if (!entry?.id) return;
    if (!confirm(`¿Reincorporar a "${entry.name}" a los clientes activos?`)) return;

    setRestoringBlacklistId(entry.id);
    try {
      const res = await fetch('/api/clients', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser?.id || ''
        },
        body: JSON.stringify({ action: 'restore', blacklistId: entry.id })
      });
      const d = await res.json();
      if (d.licenseExpired) {
        notify(SUPPORT_CONTACT_TEXT, 'error');
        return;
      }
      if (d.success) {
        notify(d.message || 'Cliente reincorporado');
        fetchAllData();
      } else {
        notify(d.error || 'Error al reincorporar cliente', 'error');
      }
    } catch (err) {
      console.error('Error restoring client:', err);
      notify('Error de red al reincorporar cliente', 'error');
    } finally {
      setRestoringBlacklistId(null);
    }
  };

  // Login handler (SOLO ACCESO PÚBLICO - SIN REGISTRO)
  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'login',
          username: loginInput.username,
          password: loginInput.password
        })
      });
      const data = await res.json();
      if (data.success) {
        const startedAt = Date.now();
        localStorage.setItem('crediflux_token', data.token);
        localStorage.setItem('crediflux_user', JSON.stringify(data.user));
        localStorage.setItem('session_start', String(startedAt));
        localStorage.removeItem('ricardo_token');
        localStorage.removeItem('ricardo_user');
        setSessionStart(startedAt);
        setCurrentUser(data.user);
        setIsAuthenticated(true);
        notify(`Bienvenido, ${data.user.name}`);
        fetchAllData();
      } else {
        setAuthError(data.error || 'Credenciales inválidas');
      }
    } catch (err) {
      setAuthError('Error de conexión con el servidor');
    }
  };

  // Admin registra un nuevo usuario final con licencia en CrediFlux
  const handleAdminRegisterUser = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser.id
        },
        body: JSON.stringify({
          action: 'register',
          ...newUserForm
        })
      });
      const data = await res.json();
      if (data.success) {
        notify(`¡Usuario final ${data.user.name} registrado con éxito!`);
        setNewUserModal(false);
        setNewUserForm({
          name: '',
          username: '',
          password: '',
          address: '',
          phone: '',
          licenseDurationMonths: 1,
          assignedLicenseKey: ''
        });
        fetchAllData();
      } else {
        notify(data.error || 'Error al registrar usuario', 'error');
      }
    } catch (err) {
      notify('Error al comunicarse con el servidor', 'error');
    }
  };

  // Generar clave de licencia aleatoria previa desde el modal de admin
  const handleAdminGenerateLicense = async (months) => {
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser.id
        },
        body: JSON.stringify({
          action: 'generate_license',
          licenseDurationMonths: months
        })
      });
      const d = await res.json();
      if (d.success) {
        setNewUserForm(prev => ({
          ...prev,
          assignedLicenseKey: d.licenseKey,
          licenseDurationMonths: months
        }));
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Calculate Dashboard KPIs (memoizado: estos arrays alimentan varias pestañas)
  const {
    activeLoans, totalLentActive, totalProjectedProfit, totalCollectedProfit,
    morosoLoans, proximoLoans, activeDebtorsCount, morosoDebtorsCount
  } = useMemo(() => {
    const active = loans.filter(isActiveLoan);
    const morosos = active.filter(l => l.status === 'moroso');
    return {
      activeLoans: active,
      totalLentActive: active.reduce((sum, l) => sum + (l.financedAmount || 0), 0),
      totalProjectedProfit: active.reduce((sum, l) => sum + (l.stats?.projectedProfit || 0), 0),
      totalCollectedProfit: loans.reduce((sum, l) => sum + (l.stats?.paidAmount || 0), 0),
      morosoLoans: morosos,
      proximoLoans: active.filter(l => l.status === 'proximo'),
      activeDebtorsCount: new Set(active.map(l => l.clientId)).size,
      morosoDebtorsCount: new Set(morosos.map(l => l.clientId)).size,
    };
  }, [loans]);

  // Métricas del dashboard memoizadas: sólo se recalculan cuando cambian los
  // datos de origen o el filtro de período, no en cada tecla del resto de la UI.
  const dashboardMetrics = useMemo(() => computeDashboardMetrics({
    loans,
    payments,
    products,
    ecommerceTransactions: ecommerceData?.transactions,
    exchangeRates: ecommerceData?.exchangeRates,
    capitalMovements,
    netCapital: capitalSummary?.netCapital,
    bcvRate: dolarRates?.oficial,
    dashPeriodMode,
    dashMonth,
    dashYear,
    dashDateFrom,
    dashDateTo,
  }), [
    loans, payments, products, ecommerceData?.transactions, ecommerceData?.exchangeRates, capitalMovements,
    capitalSummary?.netCapital, dolarRates?.oficial,
    dashPeriodMode, dashMonth, dashYear, dashDateFrom, dashDateTo,
  ]);

  // File Upload & OCR Handler
  const MAX_OCR_FILE_BYTES = 4 * 1024 * 1024; // Vercel limita el body a 4.5 MB

  const handleFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!String(file.type || '').startsWith('image/')) {
      notify('Selecciona una imagen válida (PNG, JPG o JPEG) del comprobante.', 'error');
      e.target.value = '';
      return;
    }

    if (file.size > MAX_OCR_FILE_BYTES) {
      notify(`La imagen pesa ${(file.size / (1024 * 1024)).toFixed(1)} MB y supera el máximo de 4 MB. Comprímela o recórtala antes de subirla.`, 'error');
      e.target.value = '';
      return;
    }

    setOcrForm(prev => {
      if (prev.filePreview) {
        try { URL.revokeObjectURL(prev.filePreview); } catch {}
      }
      return {
        ...prev,
        file,
        filePreview: URL.createObjectURL(file),
        ocrExtracted: null,
        // La fecha del registro debe ser la del sistema al cargar la imagen, no la del comprobante.
        date: todayLocalIso(),
        dateTouched: false
      };
    });
  };

  const handleProcessOcrAndSave = async (e) => {
    e.preventDefault();
    if (!currentUser) return;

    if (checkIsExpired(currentUser)) {
      notify(SUPPORT_CONTACT_TEXT, 'error');
      return;
    }

    if (!ocrForm.file) {
      notify('Por favor adjunta un comprobante o capture', 'error');
      return;
    }

    // Si el OCR ya identificó una transferencia bancaria, el Monto USD es
    // obligatorio para calcular la Tasa P2P antes de registrar.
    const detectedSource = String(ocrForm.ocrExtracted?.origenComprobante || 'desconocido').toLowerCase();
    if (detectedSource === 'banco' && !(Number(ocrForm.amountUsd) > 0)) {
      notify('Este comprobante es una transferencia bancaria: el Monto USD es obligatorio.', 'error');
      amountUsdInputRef.current?.focus();
      return;
    }

    setOcrForm(prev => ({ ...prev, processing: true }));

    // Evita que el botón quede en "Analizando..." indefinidamente si Vercel
    // corta la función (504) o la red se estanca.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 75000);

    try {
      const formData = new FormData();
      formData.append('type', ocrForm.type); // 'venta_usdt' | 'compra_usdt'
      if (dolarRates?.oficial) {
        formData.append('bcvRate', dolarRates.oficial.toString());
      }
      // La fecha del registro usa la fecha del sistema (al cargar la imagen) o la
      // que el operador ajuste manualmente; nunca la fecha impresa en el comprobante.
      const recordDate = (ocrForm.dateTouched && ocrForm.date) ? ocrForm.date : todayLocalIso();
      formData.append('date', recordDate);
      if (String(ocrForm.operationRate).trim() !== '') {
        formData.append('operationRate', String(ocrForm.operationRate).trim());
      }
      if (String(ocrForm.feeBs).trim() !== '') {
        formData.append('feeBs', String(ocrForm.feeBs).trim());
      }
      if (String(ocrForm.amountUsd).trim() !== '') {
        formData.append('amountUsd', String(ocrForm.amountUsd).trim());
      }
      if (ocrForm.isPagoMovil) {
        formData.append('isPagoMovil', 'true');
      }
      if (ocrForm.file) {
        formData.append('receiptFile', ocrForm.file);
        const visualSignature = await computeVisualSignature(ocrForm.file);
        if (visualSignature) formData.append('visualSignature', JSON.stringify(visualSignature));
      }

      const res = await fetch('/api/ecommerce', {
        method: 'POST',
        headers: {
          'x-user-id': currentUser.id
        },
        body: formData,
        signal: controller.signal
      });

      // Vercel puede devolver HTML/texto plano en 413/504; no asumir JSON.
      const rawBody = await res.text();
      let data = null;
      try {
        data = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        data = null;
      }

      if (!data) {
        const fallback = res.status === 413
          ? 'El comprobante supera el tamaño máximo permitido por el servidor (4 MB). Reduce la imagen e inténtalo de nuevo.'
          : res.status === 504
            ? 'El servidor tardó demasiado en procesar el comprobante. Intenta con una imagen más ligera o cambia el proveedor OCR en Ajustes.'
            : `El servidor no devolvió una respuesta válida (HTTP ${res.status}). Inténtalo de nuevo.`;
        notify(fallback, 'error');
        return;
      }

      if (data.licenseExpired) {
        notify(SUPPORT_CONTACT_TEXT, 'error');
        return;
      }

      if (data.success) {
        notify('¡Comprobante procesado y registrado con éxito!');
        setOcrForm({
          type: 'venta_usdt',
          date: todayLocalIso(),
          dateTouched: false,
          file: null,
          filePreview: null,
          processing: false,
          // Se limpia lo extraído: el comprobante ya quedó registrado y no debe
          // dejar el Monto USD marcado como obligatorio para el próximo escaneo.
          ocrExtracted: null,
          operationRate: '',
          feeBs: '',
          amountUsd: '',
          isPagoMovil: false
        });
        if (fileInputRef.current) fileInputRef.current.value = '';
        fetchAllData();
      } else {
        notify(data.error || 'Error al procesar el comprobante', 'error');
        if (data.ocr?.data) {
          setOcrForm(prev => ({ ...prev, ocrExtracted: data.ocr.data }));
        }
        if (data.code === 'AMOUNT_USD_REQUIRED') {
          amountUsdInputRef.current?.focus();
        }
      }
    } catch (err) {
      console.error(err);
      if (err?.name === 'AbortError') {
        notify('El escaneo OCR superó el tiempo máximo de espera. Intenta con una imagen más ligera o cambia el proveedor OCR en Ajustes.', 'error');
      } else {
        notify('Error de red al procesar el comprobante. Revisa tu conexión e inténtalo de nuevo.', 'error');
      }
    } finally {
      clearTimeout(timeoutId);
      setOcrForm(prev => ({ ...prev, processing: false }));
    }
  };

  // Registro manual: abre el modal en modo creación.
  const openManualRecord = () => {
    setManualRecord({ ...createEmptyManualRecord(), open: true });
  };

  const closeManualRecord = () => {
    setManualRecord(prev => ({ ...prev, open: false, saving: false }));
  };

  // Guarda (crea o edita) un registro manual usando el flujo de persistencia del módulo.
  // El monto USD lo calcula el servidor con la tasa BCV; luego se refrescan los totales.
  const handleManualRecordSubmit = async (e) => {
    e.preventDefault();
    if (!currentUser) return;

    if (checkIsExpired(currentUser)) {
      notify(SUPPORT_CONTACT_TEXT, 'error');
      return;
    }

    const bcvRate = Number(dolarRates?.oficial) || 0;
    if (!(bcvRate > 0)) {
      notify('La tasa BCV aún no está disponible. Espera a que cargue e inténtalo de nuevo.', 'error');
      return;
    }

    const amountBs = Number(manualRecord.amountBs);
    if (!Number.isFinite(amountBs) || amountBs <= 0) {
      notify('Ingresa un monto en Bs válido mayor a cero.', 'error');
      return;
    }

    const amountUsdt = Number(manualRecord.amountUsdt);
    if (!Number.isFinite(amountUsdt) || amountUsdt <= 0) {
      notify('Ingresa un monto en USDT válido mayor a cero.', 'error');
      return;
    }
    // La Tasa P2P de la operación se deriva del monto en Bs y el monto USDT.
    const operationRate = Number((amountBs / amountUsdt).toFixed(4));

    const isEdit = manualRecord.mode === 'edit';
    if (isEdit && !manualRecord.date) {
      notify('Selecciona la fecha del registro.', 'error');
      return;
    }

    setManualRecord(prev => ({ ...prev, saving: true }));

    const payload = {
      type: manualRecord.type,
      bankOrigin: manualRecord.bankOrigin.trim(),
      reference: manualRecord.reference.trim(),
      amountBs,
      bcvRate,
      operationRate,
      feeBs: manualRecord.feeBs,
      date: isEdit ? manualRecord.date : todayLocalIso()
    };

    try {
      let res;
      if (isEdit) {
        res = await fetch('/api/ecommerce', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': currentUser.id
          },
          body: JSON.stringify({ id: manualRecord.id, ...payload })
        });
      } else {
        const formData = new FormData();
        formData.append('manual', 'true');
        Object.entries(payload).forEach(([key, value]) => formData.append(key, String(value)));
        res = await fetch('/api/ecommerce', {
          method: 'POST',
          headers: {
            'x-user-id': currentUser.id
          },
          body: formData
        });
      }

      const data = await res.json().catch(() => null);
      if (data?.licenseExpired) {
        notify(SUPPORT_CONTACT_TEXT, 'error');
        return;
      }
      if (!data?.success) {
        notify(data?.error || (isEdit ? 'No se pudo actualizar el registro manual.' : 'No se pudo guardar el registro manual.'), 'error');
        return;
      }

      notify(isEdit ? 'Registro actualizado correctamente.' : 'Registro manual guardado correctamente.');
      setManualRecord(createEmptyManualRecord());
      fetchAllData();
    } catch (err) {
      console.error(err);
      notify('Error de red al guardar el registro manual. Inténtalo de nuevo.', 'error');
    } finally {
      setManualRecord(prev => ({ ...prev, saving: false }));
    }
  };

  // Edición rápida de una transacción: Tipo (compra/venta) y Monto USD.
  const openTxQuickEdit = (tx) => {
    if (!tx) return;
    const amountUSD = Number(tx.amountUSD !== undefined ? tx.amountUSD : tx.amount) || 0;
    setTxQuickEdit({
      open: true,
      saving: false,
      id: tx.id,
      type: tx.type === 'venta' ? 'venta' : 'compra',
      amountUSD: amountUSD > 0 ? String(amountUSD.toFixed(2)) : ''
    });
  };

  const closeTxQuickEdit = () => {
    setTxQuickEdit(prev => ({ ...prev, open: false, saving: false }));
  };

  const handleTxQuickEditSubmit = async (e) => {
    e.preventDefault();
    if (!currentUser || !txQuickEdit.id) return;
    if (checkIsExpired(currentUser)) {
      notify(SUPPORT_CONTACT_TEXT, 'error');
      return;
    }
    const amountUSD = Number(txQuickEdit.amountUSD);
    if (!Number.isFinite(amountUSD) || amountUSD <= 0) {
      notify('Ingresa un monto USD válido mayor a cero.', 'error');
      return;
    }

    setTxQuickEdit(prev => ({ ...prev, saving: true }));
    try {
      const res = await fetch('/api/ecommerce', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser.id
        },
        body: JSON.stringify({
          id: txQuickEdit.id,
          quickEdit: true,
          type: txQuickEdit.type,
          amountUSD
        })
      });
      const data = await res.json().catch(() => null);
      if (data?.licenseExpired) {
        notify(SUPPORT_CONTACT_TEXT, 'error');
        return;
      }
      if (!data?.success) {
        notify(data?.error || 'No se pudo actualizar la transacción.', 'error');
        return;
      }
      notify('Transacción actualizada correctamente.');
      setTxQuickEdit({ open: false, saving: false, id: null, type: 'compra', amountUSD: '' });
      fetchAllData();
    } catch (err) {
      notify('Error de red al actualizar la transacción. Inténtalo de nuevo.', 'error');
    } finally {
      setTxQuickEdit(prev => ({ ...prev, saving: false }));
    }
  };

  // Eliminar transacción individual de comercio electrónico
  const handleDeleteEcommerceTransaction = async (id) => {
    if (!currentUser) return;
    if (checkIsExpired(currentUser)) {
      notify(SUPPORT_CONTACT_TEXT, 'error');
      return;
    }
    if (!confirm('¿Estás seguro de que deseas eliminar este registro de transacción?')) return;

    try {
      const res = await fetch(`/api/ecommerce?id=${id}`, {
        method: 'DELETE',
        headers: {
          'x-user-id': currentUser.id
        }
      });
      const data = await res.json();
      if (data.licenseExpired) {
        notify(SUPPORT_CONTACT_TEXT, 'error');
        return;
      }
      if (data.success) {
        notify('Transacción eliminada con éxito');
        fetchAllData();
      } else {
        notify(data.error || 'Error al eliminar', 'error');
      }
    } catch (err) {
      notify('Error al comunicarse con el servidor', 'error');
    }
  };

  const handleRegisterChange = async (e) => {
    e?.preventDefault?.();
    if (!currentUser) return;
    if (checkIsExpired(currentUser)) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }

    const origin = String(changeForm.origin || '').trim();
    const destination = String(changeForm.destination || '').trim();
    const amountUSD = Number(changeForm.amount);
    const percentage = parseChangePercentage(changeForm.percentage);

    if (!CHANGE_FUND_OPTIONS.includes(origin)) { notify('Selecciona el origen de los fondos.', 'error'); return; }
    if (!CHANGE_FUND_OPTIONS.includes(destination)) { notify('Selecciona la cuenta destino.', 'error'); return; }
    if (!Number.isFinite(amountUSD) || amountUSD <= 0) { notify('El monto de cambio debe ser mayor a cero.', 'error'); return; }
    if (!CHANGE_PERCENTAGE_OPTIONS.includes(changeForm.percentage)) { notify('Selecciona un porcentaje válido.', 'error'); return; }

    setChangeSaving(true);
    try {
      const fd = new FormData();
      fd.append('change', 'true');
      fd.append('origin', origin);
      fd.append('destination', destination);
      fd.append('amountUSD', String(amountUSD.toFixed(2)));
      fd.append('percentage', String(percentage));
      fd.append('date', todayLocalIso());
      const res = await fetch('/api/ecommerce', {
        method: 'POST',
        headers: { 'x-user-id': currentUser.id },
        body: fd
      });
      const data = await res.json();
      if (data.licenseExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
      if (data.success) {
        notify('Cambio registrado exitosamente');
        setChangeForm(createEmptyChangeForm());
        setChangeModal({ open: false });
        fetchAllData();
      } else {
        notify(data.error || 'Error al registrar el cambio', 'error');
      }
    } catch (err) {
      notify('Error al comunicarse con el servidor', 'error');
    } finally {
      setChangeSaving(false);
    }
  };

  const handleDeleteChange = async (id) => {
    if (!currentUser) return;
    if (checkIsExpired(currentUser)) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
    if (!confirm('¿Eliminar este registro de cambio? El KPI Ganancia Cambios se recalculará.')) return;
    setChangeDeletingId(id);
    try {
      const res = await fetch(`/api/ecommerce?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'x-user-id': currentUser.id }
      });
      const data = await res.json().catch(() => ({}));
      if (data.licenseExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
      if (!res.ok || !data.success) throw new Error(data.error || 'Error al eliminar el cambio');
      notify('Cambio eliminado y KPI actualizado');
      fetchAllData();
    } catch (err) {
      notify(err?.message || 'Error al eliminar el cambio', 'error');
    } finally {
      setChangeDeletingId(null);
    }
  };

  const openCapitalP2PModal = () => {
    setCapitalP2PForm(createEmptyCapitalP2PForm());
    setCapitalP2PModal({ open: true, mode: 'create', id: null });
  };

  const openEditCapitalP2P = (tx) => {
    setCapitalP2PForm({
      amount: String(Number(tx.amountUSD) || ''),
      date: String(tx.date || tx.createdAt || '').slice(0, 10) || todayLocalIso(),
      note: String(tx.metadata?.note || ''),
    });
    setCapitalP2PModal({ open: true, mode: 'edit', id: tx.id });
  };

  const closeCapitalP2PModal = () => {
    setCapitalP2PModal({ open: false, mode: 'create', id: null });
    setCapitalP2PForm(createEmptyCapitalP2PForm());
    setCapitalP2PSaving(false);
  };

  const handleSaveCapitalP2P = async (e) => {
    e?.preventDefault?.();
    if (!currentUser) return;
    if (checkIsExpired(currentUser)) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }

    const amount = Number(capitalP2PForm.amount);
    const date = String(capitalP2PForm.date || '').trim();
    const note = String(capitalP2PForm.note || '').trim();
    if (!Number.isFinite(amount) || amount <= 0) { notify('Ingresa un monto de capital mayor a cero.', 'error'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { notify('Selecciona una fecha válida.', 'error'); return; }

    const isEdit = capitalP2PModal.mode === 'edit' && capitalP2PModal.id;
    setCapitalP2PSaving(true);
    try {
      let res;
      if (isEdit) {
        res = await fetch('/api/ecommerce', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'x-user-id': currentUser.id },
          body: JSON.stringify({ id: capitalP2PModal.id, capitalP2P: true, amountUSD: amount, date, note })
        });
      } else {
        const fd = new FormData();
        fd.append('capitalP2P', 'true');
        fd.append('amountUSD', String(amount.toFixed(2)));
        fd.append('date', date);
        if (note) fd.append('note', note);
        res = await fetch('/api/ecommerce', {
          method: 'POST',
          headers: { 'x-user-id': currentUser.id },
          body: fd
        });
      }
      const data = await res.json().catch(() => ({}));
      if (data.licenseExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
      if (!res.ok || !data.success) throw new Error(data.error || 'Error al guardar el capital P2P');
      notify(isEdit ? 'Capital P2P actualizado' : 'Capital P2P registrado');
      // Mantener el modal abierto para ver el listado actualizado.
      setCapitalP2PModal({ open: true, mode: 'create', id: null });
      setCapitalP2PForm(createEmptyCapitalP2PForm());
      fetchAllData();
    } catch (err) {
      notify(err?.message || 'Error al guardar el capital P2P', 'error');
    } finally {
      setCapitalP2PSaving(false);
    }
  };

  const handleDeleteCapitalP2P = async (id) => {
    if (!currentUser) return;
    if (checkIsExpired(currentUser)) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
    if (!confirm('¿Eliminar este registro de capital P2P? El KPI Capital P2P se recalculará.')) return;
    setCapitalP2PDeletingId(id);
    try {
      const res = await fetch(`/api/ecommerce?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'x-user-id': currentUser.id }
      });
      const data = await res.json().catch(() => ({}));
      if (data.licenseExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
      if (!res.ok || !data.success) throw new Error(data.error || 'Error al eliminar el capital P2P');
      notify('Capital P2P eliminado y KPI actualizado');
      fetchAllData();
    } catch (err) {
      notify(err?.message || 'Error al eliminar el capital P2P', 'error');
    } finally {
      setCapitalP2PDeletingId(null);
    }
  };

  const handleCapitalMovementSave = async () => {
    const { type, amount, notes } = capitalModal;
    if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) {
      notify('Ingresa un monto mayor a 0', 'error');
      return;
    }
    const amountUsdFixed = Math.round(Number(amount) * 100) / 100;
    if (amountUsdFixed <= 0) {
      notify('El monto debe ser mayor a 0 USD', 'error');
      return;
    }
    setCapitalModal(prev => ({ ...prev, loading: true }));
    const sessionUserId = currentUser?.id || (() => {
      try {
        return JSON.parse(localStorage.getItem('crediflux_user') || localStorage.getItem('ricardo_user') || '{}')?.id || '';
      } catch (e) {
        return '';
      }
    })();
    try {
      const resp = await fetch('/api/capital-movements', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': sessionUserId
        },
        body: JSON.stringify({
          type,
          currencyOrigin: 'USD',
          amount: amountUsdFixed,
          notes
        })
      });
      const data = await resp.json();
      if (data.success) {
        notify(type === 'APORTE_CAPITAL' ? '¡Aporte de capital registrado con éxito!' : '¡Retiro de capital procesado con éxito!');
        setCapitalModal(prev => ({ ...prev, open: false, amount: '', notes: '' }));
        fetchAllData();
      } else {
        notify(data.error || 'Error al registrar movimiento de capital', 'error');
      }
    } catch (err) {
      console.error('Error saving capital movement:', err);
      notify('Error de red al guardar movimiento', 'error');
    } finally {
      setCapitalModal(prev => ({ ...prev, loading: false }));
    }
  };

  const handleDeleteCapitalMovement = async (id) => {
    if (!confirm('¿Eliminar este registro de movimiento de capital? Esta acción recalculará el patrimonio neto.')) return;
    try {
      const resp = await fetch(`/api/capital-movements?id=${id}`, {
        method: 'DELETE',
        headers: {
          'x-user-id': currentUser?.id || ''
        }
      });
      const data = await resp.json();
      if (data.success) {
        notify('Movimiento de capital eliminado');
        fetchAllData();
      } else {
        notify(data.error || 'No se pudo eliminar el movimiento', 'error');
      }
    } catch (err) {
      notify('Error al comunicarse con el servidor', 'error');
    }
  };

  const emptyPatternForm = () => ({
    bankName: '',
    referenceFormat: '',
    keywords: '',
    notes: '',
    isActive: true,
    file: null,
    filePreview: null,
    visualSignature: null,
    processing: false
  });

  const resetPatternForm = () => {
    if (patternForm.filePreview?.startsWith('blob:')) URL.revokeObjectURL(patternForm.filePreview);
    setPatternForm(emptyPatternForm());
    setEditingPatternId(null);
    if (patternFileInputRef.current) patternFileInputRef.current.value = '';
  };

  const openPatternModal = (pattern = null) => {
    setEditingPatternId(pattern?.id || null);
    setPatternForm({
      ...emptyPatternForm(),
      bankName: pattern?.bankName || '',
      referenceFormat: pattern?.referenceFormat || '',
      keywords: Array.isArray(pattern?.keywords) ? pattern.keywords.join(', ') : '',
      notes: pattern?.notes || '',
      isActive: pattern ? pattern.isActive !== false : true,
      filePreview: pattern?.imageUrl || null,
      visualSignature: pattern?.extra?.visualSignature || pattern?.visualSignature || null
    });
    if (patternFileInputRef.current) patternFileInputRef.current.value = '';
    setPatternModal(true);
  };

  // Crear o actualizar patrón de comprobante (Admin)
  const handleSaveReceiptPattern = async (e) => {
    e.preventDefault();
    if (!currentUser || currentUser.role !== 'admin') return;
    if (!patternForm.bankName.trim()) {
      notify('El nombre del banco emisor es obligatorio', 'error');
      return;
    }

    const isEditing = Boolean(editingPatternId);
    setPatternForm(prev => ({ ...prev, processing: true }));
    try {
      const visualSignature = patternForm.file
        ? (patternForm.visualSignature || await computeVisualSignature(patternForm.file))
        : patternForm.visualSignature;

      const fd = new FormData();
      fd.append('bankName', patternForm.bankName);
      fd.append('isActive', String(patternForm.isActive));
      if (patternForm.referenceFormat) fd.append('referenceFormat', patternForm.referenceFormat);
      if (patternForm.keywords) fd.append('keywords', patternForm.keywords);
      if (patternForm.notes) fd.append('notes', patternForm.notes);
      if (patternForm.file) fd.append('patternImage', patternForm.file);
      if (visualSignature) fd.append('visualSignature', JSON.stringify(visualSignature));

      const res = await fetch(
        isEditing ? `/api/receipt-patterns?id=${encodeURIComponent(editingPatternId)}` : '/api/receipt-patterns',
        {
          method: isEditing ? 'PATCH' : 'POST',
          headers: {
            'x-user-id': currentUser.id
          },
          body: fd
        }
      );
      const data = await res.json();
      if (data.success) {
        notify(isEditing
          ? 'Patrón de comprobante actualizado'
          : 'Patrón de comprobante registrado para validación cruzada');
        setPatternModal(false);
        resetPatternForm();
        fetchAllData();
      } else {
        notify(data.error || 'Error al guardar patrón', 'error');
        setPatternForm(prev => ({ ...prev, processing: false }));
      }
    } catch (err) {
      notify('Error al conectar con el servidor', 'error');
      setPatternForm(prev => ({ ...prev, processing: false }));
    }
  };

  // Eliminar patrón de comprobante (Admin)
  const handleDeleteReceiptPattern = async (id) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    if (!confirm('¿Deseas eliminar este patrón de validación cruzada?')) return;

    try {
      const res = await fetch(`/api/receipt-patterns?id=${id}`, {
        method: 'DELETE',
        headers: {
          'x-user-id': currentUser.id
        }
      });
      const data = await res.json();
      if (data.success) {
        notify('Patrón eliminado correctamente');
        fetchAllData();
      } else {
        notify(data.error || 'Error al eliminar patrón', 'error');
      }
    } catch (err) {
      notify('Error de red al eliminar', 'error');
    }
  };

  // Quick Pay Modal Handler: abono sobre el saldo + redistribución de cuotas
  const handleRegisterPayment = async (e) => {
    e.preventDefault();
    if (checkIsExpired(currentUser)) {
      notify(SUPPORT_CONTACT_TEXT, 'error');
      return;
    }
    if (quickPaySaving || !quickPayModal.loan) return;

    const amount = Number(quickPayAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      notify('Ingresa un monto mayor que cero', 'error');
      return;
    }
    const isCashPayment = quickPayModal.loan?.type === 'dinero';
    if (!isCashPayment && quickPayMode === 'cuota' && !quickPayInstallment) {
      notify('Selecciona la cuota a pagar', 'error');
      return;
    }

    setQuickPaySaving(true);
    try {
      const res = await fetch('/api/payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser.id
        },
        body: JSON.stringify({
          // En dinero siempre es abono (interés o capital); nunca exige una
          // cuota seleccionada, aunque el cronograma esté agotado.
          mode: isCashPayment ? 'abono' : quickPayMode,
          cashPaymentType: isCashPayment ? cashPaymentType : undefined,
          loanId: quickPayModal.loan.id,
          installmentNumber: !isCashPayment && quickPayMode === 'cuota' ? quickPayInstallment : undefined,
          amount,
          bcvRate: dolarRates?.oficial || undefined
        })
      });
      const data = await res.json();
      if (data.licenseExpired) {
        notify(SUPPORT_CONTACT_TEXT, 'error');
        return;
      }
      if (data.success) {
        notify(data.message || 'Pago registrado correctamente');
        setQuickPayModal({ open: false, loan: null });
        setQuickPayAmount('');
        setQuickPayInstallment('');
        await fetchAllData();
      } else {
        notify(data.error || 'Error al registrar el pago', 'error');
      }
    } catch (err) {
      notify('Error al procesar el pago', 'error');
    } finally {
      setQuickPaySaving(false);
    }
  };

  const isUserExpired = checkIsExpired(currentUser);
  const licenseProgress = calculateLicenseProgress(currentUser);

  // --- RENDER LOGIN SCREEN (ESTRICTAMENTE PRIVADA - SIN REGISTRO PÚBLICO) ---
  if (!isAuthenticated) {
    return (
      <div className="login-screen min-h-screen flex items-center justify-center p-4 bg-gradient-to-br from-[#0b1120] via-[#0f172a] to-[#064e3b]">
        <div className="login-card w-full max-w-md bg-[#111827]/95 backdrop-blur-none sm:backdrop-blur-xl border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl relative overflow-hidden">
          <div className="absolute -top-24 -right-24 w-48 h-48 bg-emerald-500/15 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -bottom-24 -left-24 w-48 h-48 bg-cyan-500/15 rounded-full blur-3xl pointer-events-none" />

          <div className="text-center mb-6">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-gradient-to-tr from-emerald-500 via-teal-500 to-cyan-500 text-white shadow-lg shadow-emerald-500/25 mb-3">
              <Shield className="w-8 h-8" />
            </div>
            <h1 className="text-2xl font-black text-white tracking-tight flex items-center justify-center gap-1.5">
              <span>CREDI</span>
              <span className="bg-gradient-to-r from-emerald-400 via-teal-300 to-cyan-400 bg-clip-text text-transparent">FLUX</span>
            </h1>
            <p className="login-accent text-xs uppercase tracking-widest font-bold mt-0.5">
              Plataforma SaaS Financiera & E-Commerce
            </p>
            <p className="login-muted text-xs mt-1">
              Ingresa tus credenciales autorizadas por el Administrador.
            </p>
          </div>

          {authError && (
            <div className="login-alert login-error mb-5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{authError}</span>
            </div>
          )}

          {/* FORMULARIO ÚNICO DE INICIO DE SESIÓN (Registro público removido) */}
          <form onSubmit={handleLogin} className="relative z-10 space-y-4">
            <div>
              <label htmlFor="login-username" className="login-label block text-xs font-semibold uppercase tracking-wide mb-1.5">
                Usuario
              </label>
              <div className="relative">
                <User className="login-icon w-4 h-4 absolute left-3.5 top-3.5" aria-hidden="true" />
                <input
                  id="login-username"
                  name="username"
                  type="text"
                  required
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="admin o usuario asignado"
                  value={loginInput.username}
                  onChange={(e) => setLoginInput({ ...loginInput, username: e.target.value })}
                  className="login-field w-full pl-10 pr-4 py-2.5 min-h-[44px] border rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-xs"
                suppressHydrationWarning
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" className="login-label block text-xs font-semibold uppercase tracking-wide mb-1.5">
                Clave de Acceso
              </label>
              <div className="relative">
                <Lock className="login-icon w-4 h-4 absolute left-3.5 top-3.5" aria-hidden="true" />
                <input
                  id="login-password"
                  name="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  spellCheck={false}
                  placeholder="Contraseña"
                  value={loginInput.password}
                  onChange={(e) => setLoginInput({ ...loginInput, password: e.target.value })}
                  className="login-field w-full pl-10 pr-4 py-2.5 min-h-[44px] border rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-xs"
                suppressHydrationWarning
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full mt-3 py-3 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-slate-950 font-bold rounded-xl shadow-lg shadow-emerald-500/25 transition-all flex items-center justify-center gap-2 text-xs min-h-[44px] min-w-[44px]"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Iniciar Sesión Segura</span>
            </button>
          </form>

          <div className="mt-8 pt-4 border-t border-slate-800 text-center">
            <span className="login-badge login-accent inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] sm:text-xs font-medium bg-emerald-500/10 border border-emerald-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 motion-safe:animate-pulse" />
              Acceso Restringido • Registro Solo por Administrador
            </span>
          </div>
        </div>
      </div>
    );
  }

  // --- MAIN AUTHENTICATED FINTECH DASHBOARD ---

  // ---- Sistema visual unificado del módulo de Ajustes (paleta de producción) ----
  const settingsCardTheme = themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200';
  const settingsCardCls = `p-5 rounded-3xl border ${settingsCardTheme} shadow-sm`;
  const settingsSubcardTheme = themeDark ? 'bg-slate-800/50 border-slate-700/60' : 'bg-slate-50 border-slate-200';
  const settingsTitleCls = `text-base font-semibold ${themeDark ? 'text-slate-200' : 'text-slate-900'} flex items-center gap-2`;
  const settingsCardTitleCls = `text-sm font-semibold ${themeDark ? 'text-slate-200' : 'text-slate-900'} flex items-center gap-2`;
  const settingsDescCls = 'text-xs text-slate-400 leading-relaxed';
  const settingsLabelCls = 'block text-xs font-medium text-slate-300 mb-1.5';
  const settingsFieldTheme = themeDark
    ? 'bg-slate-800/60 border-slate-700 text-white placeholder:text-slate-400'
    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400';
  const settingsInputCls = `w-full h-10 px-3 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`;

  // Vista previa del registro manual: fecha y tasa P2P (Monto Bs / Monto USDT).
  const manualAmountBsNumber = Number(manualRecord.amountBs);
  const manualAmountUsdtNumber = Number(manualRecord.amountUsdt);
  const manualP2pRate = manualAmountUsdtNumber > 0 && Number.isFinite(manualAmountBsNumber) && manualAmountBsNumber > 0
    ? manualAmountBsNumber / manualAmountUsdtNumber
    : null;
  const settingsTextareaCls = `w-full px-3 py-2 rounded-xl border text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 resize-none ${settingsFieldTheme}`;
  const settingsPrimaryBtnCls = 'h-10 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-sm transition-colors shadow-sm inline-flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed';
  const settingsSecondaryBtnCls = `h-10 px-4 rounded-xl border font-semibold text-sm transition-colors inline-flex items-center justify-center gap-1.5 ${themeDark ? 'bg-slate-800/80 hover:bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-900'}`;
  const settingsDangerBtnCls = 'h-10 px-4 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 font-semibold text-sm transition-colors inline-flex items-center justify-center gap-1.5';
  const settingsHelperCls = 'text-xs text-slate-400 leading-relaxed';
  const settingsTableHeadCls = 'text-xs font-semibold uppercase tracking-wide text-slate-400';
  const settingsTableTheadCls = themeDark ? 'border-slate-700 bg-slate-800' : 'border-slate-300 bg-slate-100';
  const settingsModalCls = themeDark ? 'bg-slate-900 border-slate-700/80' : 'bg-white border-slate-200';
  const settingsModalBorderCls = themeDark ? 'border-slate-800' : 'border-slate-200';
  const settingsTableBtnCls = `h-9 min-h-[36px] px-3 rounded-xl border text-xs font-semibold transition-colors inline-flex items-center justify-center ${themeDark ? 'bg-slate-800/80 hover:bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-900'}`;
  const settingsTableDangerBtnCls = 'h-9 min-h-[36px] px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 text-xs font-semibold transition-colors inline-flex items-center justify-center';

  return (
    <div className={`min-h-screen ${themeDark ? 'bg-slate-950 text-slate-100' : 'bg-[#f8fafc] text-slate-900'} flex flex-col transition-colors duration-200`}>
      {/* Toast Notification */}
      {notification && (
        <div
          role="status"
          aria-live={notification.type === 'error' ? 'assertive' : 'polite'}
          aria-atomic="true"
          className={`fixed left-4 right-4 top-4 z-[100] flex items-center gap-3 px-4 sm:px-5 py-3.5 rounded-2xl shadow-2xl border text-xs font-semibold transition-all w-auto sm:left-auto sm:right-5 sm:top-5 sm:max-w-md max-w-[calc(100vw-2rem)] break-words ${notification.type === 'error'
          ? 'bg-rose-950/95 border-rose-500 text-rose-200'
          : 'bg-emerald-950/95 border-emerald-500 text-emerald-200'
          }`}>
          {notification.type === 'error' ? <AlertTriangle className="w-5 h-5 shrink-0" /> : <CheckCircle className="w-5 h-5 shrink-0" />}
          <span>{notification.msg}</span>
        </div>
      )}

      {/* BANNER DE LICENCIA CADUCADA */}
      {isUserExpired && (
        <div className="bg-rose-600 text-white px-4 py-2.5 text-xs font-medium flex flex-col sm:flex-row items-center justify-between gap-2 shadow-lg">
          <div className="flex items-center gap-2 text-center sm:text-left">
            <AlertCircle className="w-5 h-5 shrink-0 motion-safe:animate-bounce" />
            <span>
              <strong>Licencia del sistema caducada.</strong> Modo solo lectura activo. Para renovar contacte a soporte (+584126770824 | Oswaldoserrano18@gmail.com)
            </span>
          </div>
          <button type="button"
            onClick={() => setActiveTab('settings')}
            className="px-3 py-2 sm:py-1 min-h-[44px] sm:min-h-0 bg-white text-rose-700 font-bold rounded-lg text-xs hover:bg-slate-100 shrink-0"
          >
            Renovar Licencia Aquí
          </button>
        </div>
      )}

      {/* TOPBAR NAVIGATION */}
      <header className={`border-b sticky top-0 z-30 backdrop-blur-md ${themeDark ? 'bg-slate-950/90 border-slate-800/80' : 'bg-white/90 border-slate-200'}`}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-500 via-teal-500 to-cyan-500 flex items-center justify-center text-white shadow-md shadow-emerald-500/25 ring-1 ring-emerald-400/30">
              <Shield className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-1.5 leading-none">
                <span className={`font-black text-base sm:text-xl tracking-tight ${themeDark ? 'text-white' : 'text-slate-900'}`}>CREDI</span>
                <span className={`font-black text-base sm:text-xl tracking-tight ${themeDark ? 'bg-gradient-to-r from-emerald-400 to-cyan-400 bg-clip-text text-transparent' : 'text-emerald-700'}`}>FLUX</span>
                <span className={`hidden sm:inline-flex ml-1 text-xs px-1.5 py-0.5 rounded-full font-bold border ${themeDark ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30' : 'bg-emerald-100 text-emerald-900 border-emerald-300'}`}>PRO</span>
              </div>
              <div className="flex items-center gap-2 mt-1">
                <span className={`w-1.5 h-1.5 rounded-full motion-safe:animate-pulse ${isUserExpired ? 'bg-rose-500' : 'bg-emerald-400'}`}></span>
                <span className="text-xs font-medium text-slate-400 tracking-wide uppercase hidden sm:block max-w-[190px] truncate">
                  {currentUser?.role === 'admin' ? 'Administrador Maestro (Acceso Total)' : isUserExpired ? 'Licencia Caducada' : 'Licencia Activa'}
                </span>
              </div>
            </div>
          </div>

          {/* Top Actions: Tasas BCV + P2P Binance, Refresh, Theme, User badge, Logout */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {/* Widget de tasas: BCV oficial (dolarapi.com) y promedio P2P Binance (VES/USDT) */}
            <div className={`hidden sm:flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-semibold ${themeDark ? 'bg-slate-800/90 border-slate-700/80' : 'bg-slate-100 border-slate-200'
              }`}>
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 motion-safe:animate-pulse"></span>
                <span className="text-xs font-bold text-emerald-400 tracking-wide">USD</span>
              </div>
              <div className="h-3 w-px bg-slate-700/60 hidden sm:block"></div>
              {dolarRates.loading && !dolarRates.oficial && !dolarRates.p2pAverage ? (
                <span className="text-xs text-slate-400 motion-safe:animate-pulse">Cargando...</span>
              ) : (
                <div className="flex items-center gap-2 sm:gap-3 text-xs flex-wrap">
                  {dolarRates.oficial && (
                    <div className="flex items-center gap-1" title="Tasa Dólar Oficial BCV (dolarapi.com)">
                      <span className="text-slate-400 text-xs">BCV:</span>
                      <span className="font-bold text-white font-mono">
                        {dolarRates.oficial.toFixed(2)}
                      </span>
                    </div>
                  )}
                  {dolarRates.p2pAverage && (
                    <div
                      className="flex items-center gap-1"
                      title={`Promedio P2P Binance (VES/USDT)${
                        dolarRates.p2pBuy && dolarRates.p2pSell
                          ? ` · Compra: ${dolarRates.p2pBuy.toFixed(2)} · Venta: ${dolarRates.p2pSell.toFixed(2)}`
                          : ''
                      }${
                        dolarRates.p2pUpdatedAt
                          ? ` · Actualizado: ${new Date(dolarRates.p2pUpdatedAt).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })}`
                          : ''
                      }`}
                    >
                      <span className="text-slate-400 text-xs">P2P:</span>
                      <span className="font-bold text-amber-400 font-mono">
                        {dolarRates.p2pAverage.toFixed(2)}
                      </span>
                    </div>
                  )}
                  {!dolarRates.oficial && !dolarRates.p2pAverage && (
                    <span className="text-xs text-slate-400">BCV · Binance P2P</span>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => fetchAllData({ forceP2P: true })}
              title="Sincronizar datos y tasas (BCV + P2P Binance)"
              className={`hidden sm:inline-flex p-2 rounded-xl border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 focus-visible:ring-offset-slate-950 ${themeDark ? 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white hover:bg-slate-700' : 'bg-slate-100 border-slate-200 text-slate-900 hover:text-slate-900 hover:bg-slate-200'} min-h-[44px] min-w-[44px]}`}
            >
              <RefreshCw className={`w-4 h-4 ${loading || dolarRates.loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              title="Cambiar tema"
              className={`p-2 rounded-xl border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 focus-visible:ring-offset-slate-950 ${themeDark ? 'bg-slate-800 border-slate-700 text-amber-400 hover:bg-slate-700' : 'bg-slate-100 border-slate-200 text-slate-900 hover:bg-slate-200'} min-h-[44px] min-w-[44px]}`}
            >
              {themeDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className={`hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-medium ${currentUser?.role === 'admin'
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
              : themeDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-100 border-slate-200 text-slate-700'
              }`}>
              <User className="w-3.5 h-3.5 text-emerald-400" />
              <span>{currentUser?.name || 'Usuario'}</span>
              {currentUser?.role === 'admin' && (
                <span className="px-1.5 py-0.2 bg-amber-500 text-slate-950 rounded text-xs font-bold">ADMIN</span>
              )}
            </div>

            {/* Hamburger Button - Solo visible en móvil */}
            <button
              id="mobileMenuToggle"
              type="button"
              onClick={() => setMobileMenuOpen(prev => !prev)}
              title="Abrir menú"
              className="sm:hidden flex items-center justify-center p-2 rounded-lg hover:bg-slate-800/50 transition-colors min-h-[44px] min-w-[44px]"
            >
              <Menu className="w-5 h-5 text-emerald-400" />
            </button>

            <button
              type="button"
              onClick={handleLogout}
              title="Cerrar sesión"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:ring-offset-1 focus-visible:ring-offset-slate-950 min-h-[44px] min-w-[44px]"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Salir</span>
            </button>
          </div>
        </div>

        {/* NAVIGATION TABS */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex overflow-x-auto gap-1 border-t border-slate-800/40 no-scrollbar py-1">
          {[
            { id: 'dashboard', label: 'Dashboard General', icon: TrendingUp },
            { id: 'loans', label: 'Financiamientos y Deudas', icon: CreditCard, badge: morosoLoans.length > 0 ? morosoLoans.length : null },
            { id: 'clients', label: 'Clientes', icon: Users },
            { id: 'products', label: 'Productos', icon: Smartphone },
            { id: 'ecommerce', label: 'E-Commerce & OCR IA', icon: ShoppingBag, badge: 'IA' },
            { id: 'settings', label: currentUser?.role === 'admin' ? 'Ajustes Admin (CrediFlux)' : 'Mi Cuenta & Licencia', icon: Lock }
          ].map(tab => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button type="button"
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all ${active
                  ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
                  }`}
              >
                <Icon className={`w-4 h-4 ${active ? 'text-emerald-400' : 'text-slate-400'}`} />
                <span>{tab.label}</span>
                {tab.badge && (
                  <span className={`px-1.5 py-0.5 rounded-full text-xs font-bold ${tab.badge === 'IA' ? 'bg-teal-500/20 text-teal-300' : 'bg-rose-600 text-white'
                    }`}>
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      {/* MOBILE MENU DRAWER */}
      {isAuthenticated && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setMobileMenuOpen(false)}
            className={`fixed inset-0 z-40 bg-slate-950/70 backdrop-blur-sm transition-opacity duration-300 sm:hidden ${mobileMenuOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
          />
          <div
            aria-hidden={!mobileMenuOpen}
            className={`fixed inset-y-0 left-0 z-50 w-[85vw] max-w-[288px] bg-slate-950/95 backdrop-blur-xl shadow-2xl transition-transform duration-300 sm:hidden border-r border-slate-800/50 min-h-screen flex flex-col pt-16 ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full invisible pointer-events-none'}`}
          >
            <button
              type="button"
              aria-label="Cerrar menú"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute top-4 left-4 w-11 h-11 rounded-lg bg-slate-800/50 backdrop-blur flex items-center justify-center text-slate-400 hover:text-emerald-400"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex flex-col pt-6 flex-1 gap-6">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Menú</h2>
              <div className="flex flex-1 flex-col gap-4">
                {[
                  { id: 'dashboard', label: 'Dashboard General', icon: TrendingUp, active: activeTab === 'dashboard' },
                  { id: 'loans', label: 'Financiamientos y Deudas', icon: CreditCard, active: activeTab === 'loans' },
                  { id: 'clients', label: 'Clientes', icon: Users, active: activeTab === 'clients' },
                  { id: 'products', label: 'Productos', icon: Smartphone, active: activeTab === 'products' },
                  { id: 'ecommerce', label: 'E-Commerce & OCR IA', icon: ShoppingBag, active: activeTab === 'ecommerce' },
                  { id: 'settings', label: currentUser?.role === 'admin' ? 'Ajustes Admin' : 'Mi Cuenta', icon: Lock, active: activeTab === 'settings' }
                ].map(nav => {
                  const Icon = nav.icon;
                  return (
                    <button
                      type="button"
                      key={nav.id}
                      onClick={() => {
                        setActiveTab(nav.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex items-center gap-3 rounded-lg px-4 py-3 min-h-[44px] text-sm font-medium transition-colors ${nav.active ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'text-slate-300 hover:text-slate-200 hover:bg-slate-800/40'}`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{nav.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="mt-auto border-t border-slate-800/50 pt-4">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full py-3 bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold rounded-xl transition-all min-h-[44px] min-w-full"
              >
                Cerrar sesión
              </button>
            </div>
          </div>
        </>
      )}

      {/* MAIN VIEW CONTENT CONTAINER */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex-1 w-full">
        <h1 className="sr-only">CrediFlux — Panel de gestión financiera, financiamientos y e-commerce</h1>
        {/* ============================================================== */}
        {/* TAB 1: DASHBOARD GENERAL (RESUMEN FINANCIERO Y OPERATIVO)      */}
        {/* ============================================================== */}
        {activeTab === 'dashboard' && (() => {
          // Cálculos puros extraídos y memoizados en `dashboardMetrics`.
          const {
            bcvRate, toBs, currentMonthKey, currentYearNum, dashPeriodLabel,
            filteredPayments, filteredEcomTxs, filteredLoansMoney,
            monthsOfYear, selectedMonthNum, selectedMonthYear,
            egresoInventarioUsd, egresoComprasEcomUsd, egresoComprasEcomBs,
            egresos, totalEgresosUsd, totalEgresosBs,
            colocacionCapitalEcomUsd, colocacionPrestamosUsd,
            ingresoPagosFinBs, ingresoVentasEcomBs, totalEntradasBs, ingresoPagosFinUsd,
            loansById, capitalPrestamosRecuperadoUsd,
            gananciaFinUsd, gananciaFinBs, ecomVentasUsdPeriodo, ecomVentasBsPeriodo,
            gananciaEcomUsd, gananciaEcomBs, totalGananciasUsd, totalGananciasBs,
            cambiosEcomUsd, cambiosEcomBs, rendimientoUsd, rendimientoBs,
            entradasPeriodoUsd, flujoNetoUsd, roiGlobal, activeLoansKpi, carteraActivaUsd,
            desembolsosPrestamosUsd, recuperacionesCapitalUsd, inventarioUsd,
            comprasEcomAcumuladasUsd, ventasEcomAcumuladasUsd, gananciaEcomAcumuladaUsd,
            operatingCapital, recentCapitalMovements, monthNameFor,
          } = dashboardMetrics;

          const urgentCount = morosoLoans.length + proximoLoans.length;
          const card = `rounded-3xl border ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'} shadow-sm`;
          const periodInputCls = `px-2.5 py-1.5 rounded-lg border text-xs outline-none focus:border-emerald-500 focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 ${themeDark ? 'bg-slate-900 border-slate-700 text-slate-200 focus-visible:ring-offset-slate-950' : 'bg-white border-slate-300 text-slate-900 focus-visible:ring-offset-white'}`;

          return (
          <div className="space-y-6">
            {/* Filtros cronológicos */}
            <div className={`${card} p-4`}>
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-200 tracking-tight">Filtros cronológicos</h2>
                  <p className="text-xs text-slate-400">Segmenta el resumen financiero y los indicadores del dashboard. Período activo: <span className="text-emerald-400 font-medium">{dashPeriodLabel}</span></p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={dashPeriodMode}
                    onChange={(e) => {
                      const m = e.target.value;
                      setDashPeriodMode(m);
                      if (m === 'month' && !dashMonth) setDashMonth(currentMonthKey);
                      if (m === 'year' && !dashYear) setDashYear(currentYearStr);
                    }}
                    className={periodInputCls}
                  >
                    <option value="month">Mes específico</option>
                    <option value="year">Vista anual</option>
                    <option value="range">Rango personalizado</option>
                  </select>

                  {dashPeriodMode === 'month' && (
                    <>
                      <select
                        value={selectedMonthNum}
                        onChange={(e) => setDashMonth(`${selectedMonthYear}-${e.target.value}`)}
                        className={periodInputCls}
                      >
                        {monthsOfYear.map(m => <option key={m.v} value={m.v}>{m.l}</option>)}
                      </select>
                      <select
                        value={selectedMonthYear}
                        onChange={(e) => setDashMonth(`${e.target.value}-${selectedMonthNum}`)}
                        className={periodInputCls}
                        title="Año"
                      >
                        {Array.from({ length: 6 }, (_, i) => String(currentYearNum - 4 + i)).map(y => (
                          <option key={y} value={y}>{y}</option>
                        ))}
                      </select>
                    </>
                  )}

                  {dashPeriodMode === 'year' && (
                    <>
                      <select
                        value={dashYear}
                        onChange={(e) => setDashYear(e.target.value)}
                        className={periodInputCls}
                      >
                        {Array.from({ length: 6 }, (_, i) => String(currentYearNum - 4 + i)).map(y => (
                          <option key={y} value={y}>{y}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => { setDashPeriodMode('year'); setDashYear(currentYearStr); }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-semibold hover:bg-emerald-500/20"
                      >
                        Año actual
                      </button>
                    </>
                  )}

                  {dashPeriodMode === 'range' && (
                    <>
                      <label className="flex items-center gap-1.5 text-xs text-slate-400">
                        <span>Desde</span>
                        <input type="date" value={dashDateFrom} onChange={(e) => setDashDateFrom(e.target.value)} className={periodInputCls} />
                      </label>
                      <label className="flex items-center gap-1.5 text-xs text-slate-400">
                        <span>Hasta</span>
                        <input type="date" value={dashDateTo} onChange={(e) => setDashDateTo(e.target.value)} className={periodInputCls} />
                      </label>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Notificación persistente de solicitudes públicas pendientes */}
            {pendingLeadCount > 0 && (
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                    <UserPlus className="w-6 h-6" />
                  </div>
                  <div>
                    <h4 className="font-semibold text-emerald-200 text-sm">Nuevas solicitudes de financiamiento</h4>
                    <p className="text-slate-400 text-xs">
                      <strong className="text-emerald-400">{pendingLeadCount} solicitud{pendingLeadCount !== 1 ? 'es' : ''} pendiente{pendingLeadCount !== 1 ? 's' : ''}</strong> de{' '}
                      <span className="text-slate-300">Cobros vencidos y solicitudes</span>.
                    </p>
                  </div>
                </div>
                <button type="button"
                  onClick={() => document.getElementById('solicitudes-kpi')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold text-xs transition-all shadow-md min-h-[44px] min-w-[44px]"
                >
                  Ver solicitudes
                </button>
              </div>
            )}

            {/* Alertas urgentes */}
            {urgentCount > 0 && (
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-6 h-6" />
                  </div>
                  <div>
                    <h4 className="font-semibold text-amber-200 text-sm">Alertas de pagos</h4>
                    <p className="text-slate-400 text-xs">
                      <strong className="text-rose-400">{morosoLoans.length} en mora</strong> y{' '}
                      <strong className="text-amber-400">{proximoLoans.length} próximos a vencer</strong> (≤ 72 h).
                    </p>
                  </div>
                </div>
                <button type="button"
                  onClick={() => { setActiveTab('loans'); setDebtorStatusFilter('moroso'); }}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold text-xs transition-all shadow-md min-h-[44px] min-w-[44px]"
                >
                  Ver cartera de cobro
                </button>
              </div>
            )}

            {/* KPIs principales: jerarquía financiera */}
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {/* Capital operativo (caja disponible) */}
              <div className={`${card} p-5`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Capital operativo disponible</p>
                    <h3 className={`mt-1 text-2xl font-extrabold tabular-nums truncate ${operatingCapital.available >= 0 ? 'text-slate-200' : 'text-rose-400'}`}>{fmtUsd(operatingCapital.available)}</h3>
                    <p className="mt-1 text-xs text-slate-400">Patrimonio − préstamos − inventario · e-commerce solo si hay pérdida</p>
                  </div>
                  <span className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-400 shrink-0"><Landmark className="w-5 h-5" /></span>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">Patrimonio {fmtUsd(capitalSummary.netCapital)}</span>
                  <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-500/10 text-rose-300 border border-rose-500/20">Préstamos {fmtUsd(operatingCapital.capitalInLoans)}</span>
                  <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/20">Inventario {fmtUsd(operatingCapital.capitalInInventory)}</span>
                  <span className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${operatingCapital.ecommerceNetProfit < 0 ? 'bg-rose-500/10 text-rose-300 border-rose-500/20' : 'bg-slate-700/40 text-slate-300 border-slate-600/40'}`}>E-commerce {fmtUsd(operatingCapital.ecommerceNetProfit)}</span>
                </div>
              </div>

              {/* Flujo del período */}
              <div className={`${card} p-5`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Flujo del período</p>
                    <h3 className={`mt-1 text-2xl font-extrabold tabular-nums truncate ${flujoNetoUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {flujoNetoUsd >= 0 ? '+' : '−'}{fmtUsd(Math.abs(flujoNetoUsd))}
                    </h3>
                    <p className="mt-1 text-xs text-slate-400">
                      Entradas {fmtUsd(entradasPeriodoUsd)} − Capital recuperado {fmtUsd(capitalPrestamosRecuperadoUsd)} − Egresos {fmtUsd(totalEgresosUsd)}
                    </p>
                  </div>
                  <span className={`p-2.5 rounded-xl shrink-0 ${flujoNetoUsd >= 0 ? 'bg-emerald-500/10 text-emerald-400' : 'bg-rose-500/10 text-rose-400'}`}>
                    {flujoNetoUsd >= 0 ? <ArrowUpRight className="w-5 h-5" /> : <ArrowDownRight className="w-5 h-5" />}
                  </span>
                </div>
                <p className="mt-3 text-xs text-slate-400">
                  {dashPeriodLabel} • el capital devuelto por préstamos en efectivo no se cuenta como ingreso; los egresos siguen siendo solo operativos
                </p>
              </div>

              {/* Rendimiento / Ganancias */}
              <div className={`${card} p-5`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Rendimiento / Ganancias</p>
                    <h3 className={`mt-1 text-2xl font-extrabold tabular-nums truncate ${rendimientoUsd >= 0 ? 'text-teal-400' : 'text-rose-400'}`}>{fmtUsd(rendimientoUsd)}</h3>
                    <p className="mt-1 text-xs text-slate-400">Ganancias netas + cambios del período</p>
                  </div>
                  <span className="p-2.5 rounded-xl bg-teal-500/10 text-teal-400 shrink-0"><TrendingUp className="w-5 h-5" /></span>
                </div>
                <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                  <span>ROI sobre capital</span>
                  <span className={`font-bold tabular-nums ${roiGlobal >= 0 ? 'text-teal-300' : 'text-rose-300'}`}>{roiGlobal.toFixed(2)} %</span>
                </div>
              </div>

              {/* Cartera activa */}
              <div className={`${card} p-5`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Cartera activa</p>
                    <h3 className="mt-1 text-2xl font-extrabold text-slate-200 tabular-nums truncate">{fmtUsd(carteraActivaUsd)}</h3>
                    <p className="mt-1 text-xs text-slate-400">Saldo por cobrar de financiamientos</p>
                  </div>
                  <span className="p-2.5 rounded-xl bg-amber-500/10 text-amber-400 shrink-0"><Wallet className="w-5 h-5" /></span>
                </div>
                <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                  <span>{activeLoansKpi.length} financiamiento(s) activo(s)</span>
                  <button type="button" onClick={() => setActiveTab('loans')} className="font-semibold text-emerald-400 hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded px-1 transition-colors duration-150">Ver cartera →</button>
                </div>
              </div>
            </section>

            {/* Bloque: Resumen financiero */}
            <section className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <h2 className="text-lg font-bold text-slate-200 tracking-tight">Resumen Financiero</h2>
                <span className="text-xs text-slate-400">Período: {dashPeriodLabel} • BCV: {bcvRate ? fmtBs(bcvRate).replace('Bs ', '') + ' Bs/USD' : '—'}</span>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                {/* Salidas */}
                <div className={`${card} p-5`}>
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Solo gastos operativos</p>
                      <h3 className="text-base font-bold text-slate-200">Egresos totales</h3>
                    </div>
                    <span className="p-2 rounded-xl bg-rose-500/10 text-rose-400"><ArrowDownRight className="w-5 h-5" /></span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
                    <div className="p-2.5 rounded-xl bg-slate-800/40 border border-slate-700/50">
                      <p className="text-xs text-slate-400">Total USD</p>
                      <p className="text-lg font-extrabold text-slate-200 tabular-nums">{fmtUsd(totalEgresosUsd)}</p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-800/40 border border-slate-700/50">
                      <p className="text-xs text-slate-400">Total Bs</p>
                      <p className="text-lg font-extrabold text-rose-300 tabular-nums">{fmtBs(totalEgresosBs)}</p>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {egresos.map((item) => (
                      <div key={item.label} className="p-2.5 rounded-xl border border-slate-800/80 bg-slate-950/20">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-medium text-slate-300 leading-snug">{item.label}</p>
                          {item.note && <span className="text-xs px-1.5 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700">{item.note}</span>}
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-200 tabular-nums">{fmtUsd(item.usd)}</span>
                          <span className="text-slate-400 tabular-nums">{fmtBs(item.bs)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 text-xs text-slate-400 leading-relaxed">El capital invertido y los financiamientos otorgados no se incluyen: son recuperables y no representan gasto operativo.</p>
                </div>

                {/* Entradas */}
                <div className={`${card} p-5`}>
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Total de dinero de entrada</p>
                      <h3 className="text-base font-bold text-slate-200">Ingresos totales (Bs)</h3>
                    </div>
                    <span className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400"><ArrowUpRight className="w-5 h-5" /></span>
                  </div>
                  <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 mb-3">
                    <p className="text-xs text-emerald-400/80 uppercase tracking-wide font-semibold">Consolidado en bolívares</p>
                    <p className="mt-1 text-2xl font-extrabold text-slate-200 tabular-nums">{fmtBs(totalEntradasBs)}</p>
                    <p className="text-xs text-slate-400 mt-0.5">Equivalente: {fmtUsd(bcvRate ? totalEntradasBs / bcvRate : 0)} • Pagos USD: {fmtUsd(ingresoPagosFinUsd)}</p>
                  </div>
                  <div className="space-y-2">
                    <div className="p-3 rounded-xl border border-slate-800/80 bg-slate-950/20 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-slate-300">Pagos de financiamientos recibidos</p>
                        <p className="text-xs text-slate-400">Abonos y capitalización ({filteredPayments.length} pago{filteredPayments.length === 1 ? '' : 's'})</p>
                      </div>
                      <p className="text-sm font-bold text-emerald-400 tabular-nums">{fmtBs(ingresoPagosFinBs)}</p>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-800/80 bg-slate-950/20 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-slate-300">Ventas de e-commerce</p>
                        <p className="text-xs text-slate-400">Ingresos registrados en el período</p>
                      </div>
                      <p className="text-sm font-bold text-emerald-400 tabular-nums">{fmtBs(ingresoVentasEcomBs)}</p>
                    </div>
                  </div>
                </div>

                {/* Ganancias */}
                <div className={`${card} p-5`}>
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Rentabilidad</p>
                      <h3 className="text-base font-bold text-slate-200">Total de ganancias netas</h3>
                    </div>
                    <span className="p-2 rounded-xl bg-teal-500/10 text-teal-400"><TrendingUp className="w-5 h-5" /></span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
                    <div className="p-2.5 rounded-xl bg-teal-500/10 border border-teal-500/20">
                      <p className="text-xs text-slate-400">Total USD</p>
                      <p className="text-lg font-extrabold text-teal-400 tabular-nums">{fmtUsd(totalGananciasUsd)}</p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-teal-500/10 border border-teal-500/20">
                      <p className="text-xs text-slate-400">Total Bs</p>
                      <p className="text-lg font-extrabold text-slate-200 tabular-nums">{fmtBs(totalGananciasBs)}</p>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="p-3 rounded-xl border border-slate-800/80 bg-slate-950/20">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-medium text-slate-300">Margen de ganancia de financiamientos</p>
                        <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">Realizada</span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-xs">
                        <span className="font-bold text-emerald-400 tabular-nums">{fmtUsd(gananciaFinUsd)}</span>
                        <span className="text-slate-400 tabular-nums">{fmtBs(gananciaFinBs)}</span>
                      </div>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-800/80 bg-slate-950/20">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-medium text-slate-300">Margen de ganancia de e-commerce</p>
                        <span className="text-xs px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-300 border border-purple-500/20">Ventas − Compras</span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-xs">
                        <span className="font-bold text-purple-300 tabular-nums">{fmtUsd(gananciaEcomUsd)}</span>
                        <span className="text-slate-400 tabular-nums">{fmtBs(gananciaEcomBs)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Bloque: Cobros vencidos, solicitudes y accesos rápidos */}
            <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2" id="solicitudes-kpi">
                <div className={`${card} p-5 h-full`}>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2">
                      <Clock className="w-4 h-4 text-amber-400" />
                      Cobros vencidos y solicitudes
                    </h3>
                    <button type="button" onClick={() => setActiveTab('loans')} className="text-xs font-semibold text-emerald-400 hover:text-emerald-400">
                      Ver financiamientos ({activeLoans.length}) →
                    </button>
                  </div>

                  <div className="space-y-4">
                    {/* Reportes de pago enviados desde el enlace público /pago */}
                    {pendingPaymentReportCount > 0 && (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-bold uppercase tracking-wide text-cyan-400">
                            Reportes de pago ({pendingPaymentReportCount})
                          </p>
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${themeDark ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300' : 'border-cyan-300 bg-cyan-50 text-cyan-800'}`}>
                            Por revisar
                          </span>
                        </div>
                        {pendingPaymentReports.slice(0, 4).map(report => (
                          <div key={report.id} className={`flex flex-col gap-3 rounded-2xl border p-3 sm:flex-row sm:items-center sm:justify-between ${themeDark ? 'border-cyan-500/25 bg-cyan-500/5' : 'border-cyan-200 bg-cyan-50/70'}`}>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${themeDark ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200' : 'border-cyan-300 bg-cyan-100 text-cyan-900'}`}>
                                  Reporte de pago
                                </span>
                                {!report.receiptUrl && (
                                  <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${themeDark ? 'border-amber-500/40 bg-amber-500/15 text-amber-200' : 'border-amber-300 bg-amber-100 text-amber-800'}`}>
                                    Sin comprobante
                                  </span>
                                )}
                                <h5 className={`truncate text-sm font-semibold ${themeDark ? 'text-slate-100' : 'text-slate-900'}`}>
                                  {report.clientName} <span className={`text-xs font-normal ${themeDark ? 'text-slate-400' : 'text-slate-600'}`}>({report.dni})</span>
                                </h5>
                              </div>
                              <p className={`mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs leading-snug ${themeDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                <span className={`font-medium ${themeDark ? 'text-slate-300' : 'text-slate-700'}`}>{report.productName || (report.loanType === 'dinero' ? 'Préstamo de dinero' : 'Financiamiento')}</span>
                                <span aria-hidden="true">•</span>
                                <span>{PAYMENT_REPORT_TYPE_LABELS[report.paymentType] || 'Pago'}</span>
                                <span aria-hidden="true">•</span>
                                <span className="font-bold tabular-nums text-cyan-300">{fmtUsd(report.amount)}</span>
                                {report.paidAmountBs != null && (
                                  <>
                                    <span aria-hidden="true">•</span>
                                    <span className={`font-bold tabular-nums ${themeDark ? 'text-amber-300' : 'text-amber-700'}`}>
                                      Bs {Number(report.paidAmountBs).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                  </>
                                )}
                                {report.reportedDate && (
                                  <>
                                    <span aria-hidden="true">•</span>
                                    <span>{report.reportedDate}</span>
                                  </>
                                )}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button type="button"
                                aria-label={`Ver comprobante de ${report.clientName}`}
                                title={report.receiptUrl ? 'Ver comprobante' : 'Reporte sin comprobante'}
                                disabled={!report.receiptUrl}
                                onClick={() => setReceiptPreview({
                                  open: true,
                                  url: report.receiptUrl || '',
                                  title: `Comprobante de ${report.clientName} · ${fmtUsd(report.amount)}`
                                })}
                                className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-2 text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-40"
                              >
                                <Eye className="h-4 w-4" />
                              </button>
                              <button type="button"
                                disabled={paymentReportBusyId === String(report.id)}
                                onClick={() => handlePaymentReportDecision(report, 'reject')}
                                className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-400 hover:bg-rose-500/20 disabled:opacity-50"
                              >
                                Rechazar
                              </button>
                              <button type="button"
                                disabled={paymentReportBusyId === String(report.id)}
                                onClick={() => handlePaymentReportDecision(report, 'approve')}
                                className="rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-600 disabled:opacity-50"
                              >
                                {paymentReportBusyId === String(report.id) ? 'Procesando…' : 'Aprobar'}
                              </button>
                            </div>
                          </div>
                        ))}
                        {pendingPaymentReportCount > 4 && (
                          <p className="text-center text-xs text-slate-400">y {pendingPaymentReportCount - 4} reportes más…</p>
                        )}
                      </div>
                    )}

                    {/* Solicitudes enviadas desde el enlace público */}
                    {pendingLeadCount > 0 && (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-bold uppercase tracking-wide text-emerald-400">
                            Solicitudes pendientes ({pendingLeadCount})
                          </p>
                          <button type="button" onClick={copyShareLink} className="text-xs font-semibold text-emerald-400 hover:text-emerald-300">
                            {shareCopied ? '¡Enlace copiado!' : 'Copiar enlace del formulario'}
                          </button>
                        </div>
                        {pendingLeads.slice(0, 4).map(lead => (
                          <div key={lead.id} className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-2xl border ${themeDark ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-emerald-50/70 border-emerald-200'}`}>
                            <div className="min-w-0">
                              <h5 className={`font-semibold text-sm truncate ${themeDark ? 'text-slate-100' : 'text-slate-900'}`}>
                                {lead.name} <span className={`font-normal text-xs ${themeDark ? 'text-slate-400' : 'text-slate-600'}`}>({lead.dni})</span>
                              </h5>
                              <p className={`mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs leading-snug ${themeDark ? 'text-slate-400' : 'text-slate-600'}`}>
                                <span className={`font-medium ${themeDark ? 'text-slate-300' : 'text-slate-700'}`}>{lead.productName || 'Producto'}</span>
                                <span aria-hidden="true">•</span>
                                <span>Cantidad: {Number(lead.quantity) || 1}</span>
                                <span aria-hidden="true">•</span>
                                <span className="tabular-nums">{Number(lead.interestRate) || 0}% interés</span>
                                <span aria-hidden="true">•</span>
                                <span className="tabular-nums">{Number(lead.installmentCount) || 0} cuotas</span>
                                <span aria-hidden="true">•</span>
                                <span className={`font-bold tabular-nums ${themeDark ? 'text-emerald-300' : 'text-emerald-700'}`}>
                                  Total esperado: {fmtUsd(lead.totalAmount)}
                                </span>
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button type="button"
                                disabled={leadBusyId === String(lead.id)}
                                onClick={() => handleLeadDecision(lead, 'reject')}
                                className="px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 font-bold text-xs disabled:opacity-50"
                              >
                                Rechazar
                              </button>
                              <button type="button"
                                disabled={leadBusyId === String(lead.id)}
                                onClick={() => handleEditLead(lead)}
                                className="px-3 py-1.5 rounded-xl bg-slate-700/60 hover:bg-slate-700 text-slate-200 border border-slate-600/60 font-bold text-xs disabled:opacity-50"
                              >
                                Editar
                              </button>
                              <button type="button"
                                disabled={leadBusyId === String(lead.id)}
                                onClick={() => handleLeadDecision(lead, 'approve')}
                                className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-xs disabled:opacity-50"
                              >
                                {leadBusyId === String(lead.id) ? 'Procesando…' : 'Aprobar'}
                              </button>
                            </div>
                          </div>
                        ))}
                        {pendingLeadCount > 4 && (
                          <p className="text-xs text-slate-400 text-center">y {pendingLeadCount - 4} solicitudes más…</p>
                        )}
                      </div>
                    )}

                    {urgentCount === 0 && pendingLeadCount === 0 && pendingPaymentReportCount === 0 ? (
                      <div className="text-center py-10 text-slate-400">
                        <CheckCircle className="w-10 h-10 text-emerald-400 mx-auto mb-2 opacity-70" />
                        <p className="text-sm font-medium">Toda la cartera está al día y no hay solicitudes pendientes.</p>
                      </div>
                    ) : urgentCount > 0 ? (
                      <div className="space-y-2.5">
                        {pendingLeadCount > 0 && (
                          <p className="text-xs font-bold uppercase tracking-wide text-amber-400">Cobros vencidos y próximos</p>
                        )}
                        {loans
                          .filter(l => l.status === 'moroso' || l.status === 'proximo')
                          .slice(0, 4)
                          .map(loan => (
                            <div key={loan.id} className="flex items-center justify-between p-3 rounded-2xl bg-slate-800/40 border border-slate-800 hover:border-slate-700 transition-all">
                              <div className="flex items-center gap-3 min-w-0">
                                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${loan.status === 'moroso' ? 'bg-rose-500 motion-safe:animate-pulse' : 'bg-amber-400'}`} />
                                <div className="min-w-0">
                                  <h5 className="font-semibold text-sm text-slate-200 truncate">{loan.clientName}</h5>
                                  <p className="text-xs text-slate-400 truncate">{loan.productName} • Cuota: {fmtUsd(loan.installmentAmount)}</p>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className={`px-2 py-0.5 rounded-full text-xs font-bold border ${loan.status === 'moroso' ? 'bg-rose-500/10 text-rose-400 border-rose-500/20' : 'bg-amber-500/10 text-amber-400 border-amber-500/20'}`}>
                                  {loan.status === 'moroso' ? 'Atrasado' : 'Próximo'}
                                </span>
                                <button type="button"
                                  onClick={() => {
                                    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                                    const firstUnpaid = (loan.installments || []).find(i => !i.paid);
                                    setQuickPayMode('cuota');
                                    setQuickPayInstallment(firstUnpaid ? String(firstUnpaid.number) : '');
                                    setQuickPayAmount(firstUnpaid
                                      ? Number(firstUnpaid.amount).toFixed(2)
                                      : pendingBalance(loan.installments).toFixed(2));
                                    setQuickPayModal({ open: true, loan });
                                  }}
                                  className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-xs"
                                >
                                  Cobrar
                                </button>
                              </div>
                            </div>
                          ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* Accesos rápidos */}
              <div className={`${card} p-5 h-fit`}>
                <h3 className="text-sm font-bold text-slate-200 mb-3 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-400" />
                  Accesos rápidos
                </h3>
                <div className="space-y-2.5">
                  <button type="button"
                    onClick={() => {
                      if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                      setLoanModal({
                        open: true,
                        data: { clientId: '', type: 'producto', productId: '', principal: '', downPayment: 0, interestRate: 15, interestRateUnlocked: false, installmentCount: 4, frequency: 'quincenal', startDate: new Date().toISOString().split('T')[0], notes: '' }
                      });
                    }}
                    className={`w-full flex items-center justify-between p-3 rounded-2xl font-semibold text-xs transition-all border ${themeDark ? 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/20 text-emerald-400' : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-900 shadow-sm'}`}
                  >
                    <span className="flex items-center gap-2"><Plus className="w-4 h-4" />Nuevo financiamiento</span>
                    <ArrowUpRight className="w-4 h-4" />
                  </button>
                  <button type="button"
                    onClick={openLeadLinkModal}
                    className={`w-full flex items-center justify-between p-3 rounded-2xl font-semibold text-xs transition-all border ${themeDark ? 'bg-teal-500/10 hover:bg-teal-500/20 border-teal-500/20 text-teal-300' : 'bg-teal-50 hover:bg-teal-100 border-teal-300 text-teal-950 shadow-sm'}`}
                  >
                    <span className="flex items-center gap-2"><FileText className="w-4 h-4" />Link de solicitud y pago</span>
                    <ArrowUpRight className="w-4 h-4" />
                  </button>
                  <button type="button"
                    onClick={() => { if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; } setClientModal({ open: true, data: null }); }}
                    className={`w-full flex items-center justify-between p-3 rounded-2xl font-semibold text-xs transition-all border ${themeDark ? 'bg-slate-800/80 hover:bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-50 hover:bg-slate-100 border-slate-300 text-slate-800 shadow-sm'}`}
                  >
                    <span className="flex items-center gap-2"><User className="w-4 h-4" />Registrar cliente</span>
                    <ArrowUpRight className="w-4 h-4" />
                  </button>
                  <button type="button"
                    onClick={() => { if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; } setProductModal({ open: true, data: null }); }}
                    className={`w-full flex items-center justify-between p-3 rounded-2xl font-semibold text-xs transition-all border ${themeDark ? 'bg-indigo-500/10 hover:bg-indigo-500/20 border-indigo-500/20 text-indigo-300' : 'bg-indigo-50 hover:bg-indigo-100 border-indigo-300 text-indigo-950 shadow-sm'}`}
                  >
                    <span className="flex items-center gap-2"><Smartphone className="w-4 h-4" />Crear producto</span>
                    <ArrowUpRight className="w-4 h-4" />
                  </button>
                  <button type="button"
                    onClick={() => setActiveTab('ecommerce')}
                    className={`w-full flex items-center justify-between p-3 rounded-2xl font-semibold text-xs transition-all border ${themeDark ? 'bg-teal-500/10 hover:bg-teal-500/20 border-teal-500/20 text-teal-300' : 'bg-teal-50 hover:bg-teal-100 border-teal-300 text-teal-950 shadow-sm'}`}
                  >
                    <span className="flex items-center gap-2"><Upload className="w-4 h-4" />Subir comprobante (OCR)</span>
                    <ArrowUpRight className="w-4 h-4" />
                  </button>
                  <button type="button"
                    onClick={() => setActiveTab('loans')}
                    className={`w-full flex items-center justify-between p-3 rounded-2xl font-semibold text-xs transition-all border ${themeDark ? 'bg-slate-800/80 hover:bg-slate-800 border-slate-700 text-slate-200' : 'bg-slate-50 hover:bg-slate-100 border-slate-300 text-slate-800 shadow-sm'}`}
                  >
                    <span className="flex items-center gap-2"><Wallet className="w-4 h-4" />Registrar abono / cuota</span>
                    <ArrowUpRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </section>

            {/* Bloque: Capital operativo */}
            <section className={`${card} p-5`}>
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-200 tracking-tight flex items-center gap-2">
                    <Coins className="w-5 h-5 text-emerald-400" />
                    Capital operativo
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">Caja disponible tras desembolsos e inventario; e-commerce se descuenta solo si hay pérdida. El patrimonio se mantiene aparte para ROI y retiros.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button"
                    onClick={() => { if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; } setCapitalModal(prev => ({ ...prev, open: true, tab: 'movimiento' })); }}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-xs transition-all shadow-md shadow-emerald-500/20 min-h-[44px] min-w-[44px]"
                    aria-label="Gestionar Capital"
                  >
                    <Coins className="w-4 h-4" /> Gestionar Capital
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl border border-emerald-500/20 bg-emerald-500/5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-emerald-400/80">Capital operativo disponible</p>
                  <p className={`mt-1 text-xl font-extrabold tabular-nums ${operatingCapital.available >= 0 ? 'text-slate-200' : 'text-rose-400'}`}>{fmtUsd(operatingCapital.available)}</p>
                  <p className="text-xs text-slate-400 mt-0.5">Préstamos {fmtUsd(operatingCapital.capitalInLoans)} · Inventario {fmtUsd(operatingCapital.capitalInInventory)} · E-commerce {fmtUsd(operatingCapital.ecommerceNetProfit)}</p>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-800/80 bg-slate-950/20">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Capital invertido neto</p>
                  <p className="mt-1 text-xl font-extrabold text-slate-200 tabular-nums">{fmtUsd(capitalSummary.netCapital)}</p>
                  <p className="text-xs text-slate-400 mt-0.5">{capitalSummary.count} movimiento(s) registrado(s)</p>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-800/80 bg-slate-950/20">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Aportes acumulados</p>
                  <p className="mt-1 text-xl font-extrabold text-emerald-400 tabular-nums">{fmtUsd(capitalSummary.aportes)}</p>
                  <p className="text-xs text-slate-400 mt-0.5">Inyecciones de patrimonio</p>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-800/80 bg-slate-950/20">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Retiros acumulados</p>
                  <p className="mt-1 text-xl font-extrabold text-rose-400 tabular-nums">{fmtUsd(capitalSummary.retiros)}</p>
                  <p className="text-xs text-slate-400 mt-0.5">Desinversiones de capital</p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mt-4">
                <div className="lg:col-span-2 rounded-xl border border-slate-800/80 overflow-hidden">
                  <div className="px-3 py-2 bg-slate-800/40 border-b border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">Movimientos recientes</span>
                    <button type="button" onClick={() => setCapitalModal(prev => ({ ...prev, open: true, tab: 'historial' }))} className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded px-1 transition-colors duration-150">Ver historial completo →</button>
                  </div>
                  {recentCapitalMovements.length === 0 ? (
                    <div className="px-3 py-6 text-center">
                      <p className="text-xs text-slate-400">Aún no hay aportes ni retiros de capital registrados.</p>
                      <button type="button" onClick={() => setCapitalModal(prev => ({ ...prev, open: true, tab: 'movimiento' }))} className="mt-2 text-xs font-semibold text-emerald-400 hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded px-1 transition-colors duration-150">Registrar el primero →</button>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-800/30 text-xs uppercase tracking-wide text-slate-400">
                          <tr>
                            <th className="text-left py-2 px-3">Fecha</th>
                            <th className="text-left py-2 px-3">Mes</th>
                            <th className="text-left py-2 px-3">Tipo</th>
                            <th className="text-right py-2 px-3">Monto USD</th>
                            <th className="text-left py-2 px-3">Moneda</th>
                            <th className="text-left py-2 px-3">Concepto</th>
                          </tr>
                        </thead>
                        <tbody>
                          {recentCapitalMovements.map((m) => (
                            <tr key={m.id} className="border-t border-slate-800/70 hover:bg-slate-800/20">
                              <td className="py-2 px-3 text-slate-300 whitespace-nowrap">{new Date(m.createdAt || 0).toLocaleDateString('es-VE')}</td>
                              <td className="py-2 px-3 text-slate-400 whitespace-nowrap">{monthNameFor(m.createdAt)}</td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                <span className={`px-2 py-0.5 rounded-full text-xs font-bold border ${m.type === 'APORTE_CAPITAL' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-rose-500/10 text-rose-300 border-rose-500/20'}`}>
                                  {m.type === 'APORTE_CAPITAL' ? 'Aporte' : 'Retiro'}
                                </span>
                              </td>
                              <td className={`py-2 px-3 text-right font-semibold tabular-nums whitespace-nowrap ${m.type === 'APORTE_CAPITAL' ? 'text-emerald-400' : 'text-rose-400'}`}>
                                {m.type === 'APORTE_CAPITAL' ? '+' : '−'}{fmtUsd(m.amountUsd)}
                              </td>
                              <td className="py-2 px-3 text-slate-400">{m.currencyOrigin || 'USD'}</td>
                              <td className="py-2 px-3 text-slate-400 truncate" title={m.notes || ''}>{m.notes || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3.5">
                  <h4 className="text-xs font-bold text-amber-500 flex items-center gap-1.5"><AlertCircle className="w-4 h-4" /> No se contabilizan como egresos</h4>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">Salidas recuperables o de patrimonio, informativas para el flujo de caja:</p>
                  <div className="mt-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-300">Capital invertido (aportes − retiros)</span>
                      <span className="font-semibold text-amber-500 tabular-nums">{fmtUsd(colocacionCapitalEcomUsd)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-300">Financiamientos otorgados</span>
                      <span className="font-semibold text-amber-500 tabular-nums">{fmtUsd(colocacionPrestamosUsd)}</span>
                    </div>
                  </div>
                  <p className="mt-2.5 text-xs text-slate-400">Se recuperan vía pagos de cuotas y ventas; no reducen la utilidad operativa.</p>
                </div>
              </div>
            </section>

            {/* Modal: Gestionar Capital */}
            {capitalModal.open && (
              <div
                className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-3 sm:p-6"
                onClick={(e) => { if (e.target === e.currentTarget) setCapitalModal(prev => ({ ...prev, open: false })); }}
                role="dialog"
                aria-modal="true"
                aria-label="Gestionar Capital"
              >
                <div className={`w-full max-w-3xl max-h-[92dvh] overflow-y-auto rounded-2xl border shadow-2xl ${themeDark ? 'bg-slate-950 border-slate-700/80' : 'bg-white border-slate-200'}`}>
                  <div className={`sticky top-0 z-10 flex items-center justify-between gap-3 px-5 py-4 border-b ${themeDark ? 'bg-slate-950 border-slate-800' : 'bg-white border-slate-200'}`}>
                    <div>
                      <h2 className={`text-lg font-bold flex items-center gap-2 ${themeDark ? 'text-white' : 'text-slate-900'}`}><Coins className="w-5 h-5 text-emerald-400" /> Gestionar Capital</h2>
                      <p className="text-xs text-slate-400">Registra aportes y retiros, y consulta el historial cronológico del capital.</p>
                    </div>
                    <button type="button"
                      onClick={() => setCapitalModal(prev => ({ ...prev, open: false }))}
                      className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/60"
                      aria-label="Cerrar modal"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-5 space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      <div className="p-2.5 rounded-xl border border-emerald-500/20 bg-emerald-500/10">
                        <p className="text-xs uppercase tracking-wide text-emerald-400/80 font-semibold">Capital neto</p>
                        <p className="text-sm font-extrabold text-slate-200 tabular-nums">{fmtUsd(capitalSummary.netCapital)}</p>
                      </div>
                      <div className="p-2.5 rounded-xl border border-slate-800/80 bg-slate-950/20">
                        <p className="text-xs uppercase tracking-wide text-slate-400 font-semibold">Aportes</p>
                        <p className="text-sm font-extrabold text-emerald-400 tabular-nums">{fmtUsd(capitalSummary.aportes)}</p>
                      </div>
                      <div className="p-2.5 rounded-xl border border-slate-800/80 bg-slate-950/20">
                        <p className="text-xs uppercase tracking-wide text-slate-400 font-semibold">Retiros</p>
                        <p className="text-sm font-extrabold text-rose-400 tabular-nums">{fmtUsd(capitalSummary.retiros)}</p>
                      </div>
                    </div>

                    <div className={`flex gap-1 p-1 rounded-xl border overflow-x-auto no-scrollbar ${themeDark ? 'bg-slate-800/60 border-slate-700/70' : 'bg-slate-100 border-slate-200'}`}>
                      {[
                        { id: 'movimiento', label: 'Movimiento' },
                        { id: 'historial', label: `Historial (${capitalSummary.count})` }
                      ].map((tabItem) => (
                        <button type="button"
                          key={tabItem.id}
                          onClick={() => setCapitalModal(prev => ({ ...prev, tab: tabItem.id }))}
                          className={`flex-1 whitespace-nowrap px-3 py-2 rounded-lg text-xs font-bold transition-all ${capitalModal.tab === tabItem.id ? 'bg-emerald-500 text-slate-950 shadow-sm' : themeDark ? 'text-slate-400 hover:text-white' : 'text-slate-400 hover:text-slate-900'}`}
                        >
                          {tabItem.label}
                        </button>
                      ))}
                    </div>

                    {capitalModal.tab === 'movimiento' && (
                      <div className="space-y-3">
                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-400 mb-1.5">Tipo de movimiento</label>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            <button
                              onClick={() => setCapitalModal(prev => ({ ...prev, type: 'APORTE_CAPITAL' }))}
                              className={`py-2 rounded-xl text-xs font-bold transition-all border ${capitalModal.type === 'APORTE_CAPITAL' ? 'bg-emerald-500 text-slate-950 border-emerald-400' : 'bg-transparent text-slate-400 border-emerald-500/20 hover:text-emerald-400'}`}
                            >
                              Aporte
                            </button>
                            <button
                              onClick={() => setCapitalModal(prev => ({ ...prev, type: 'RETIRO_CAPITAL' }))}
                              className={`py-2 rounded-xl text-xs font-bold transition-all border ${capitalModal.type === 'RETIRO_CAPITAL' ? 'bg-rose-600 text-white border-rose-400' : 'bg-transparent text-slate-400 border-rose-500/20 hover:text-rose-300'}`}
                            >
                              Retiro
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-400 mb-1.5">Monto (USD)</label>
                          <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm font-semibold">$</span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={capitalModal.amount}
                              onChange={e => setCapitalModal(prev => ({ ...prev, amount: e.target.value }))}
                              placeholder="0.00"
                              className="w-full h-10 pl-7 pr-3 bg-slate-950/40 border border-slate-700 rounded-xl text-sm text-white font-semibold placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-400 mb-1.5">Concepto / nota</label>
                          <textarea
                            value={capitalModal.notes}
                            onChange={e => setCapitalModal(prev => ({ ...prev, notes: e.target.value }))}
                            placeholder="Ej: Aporte mensual de operaciones, retiro de utilidades..."
                            className="w-full px-3 py-2 bg-slate-950/40 border border-slate-700 rounded-xl text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-500/50 h-20 resize-y"
                          />
                        </div>

                        {capitalModal.type === 'RETIRO_CAPITAL' && (
                          <p className="text-xs text-amber-400/90 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
                            El retiro se descuenta del capital disponible. Máximo retirable: <strong>{fmtUsd(capitalSummary.netCapital)}</strong>.
                          </p>
                        )}

                        <div className="flex gap-3 pt-1">
                          <button type="button"
                            onClick={() => setCapitalModal(prev => ({ ...prev, open: false }))}
                            className={`flex-1 py-2.5 rounded-xl font-semibold text-xs transition-all ${themeDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
                          >
                            Cancelar
                          </button>
                          <button type="button"
                            onClick={() => handleCapitalMovementSave()}
                            disabled={capitalModal.loading}
                            className={`flex-1 py-2.5 rounded-xl font-bold text-xs transition-all disabled:opacity-60 ${capitalModal.type === 'APORTE_CAPITAL' ? 'bg-emerald-500 hover:bg-emerald-600 text-slate-950' : 'bg-rose-600 hover:bg-rose-700 text-white'}`}
                          >
                            {capitalModal.loading ? 'Guardando...' : capitalModal.type === 'APORTE_CAPITAL' ? 'Registrar aporte' : 'Registrar retiro'}
                          </button>
                        </div>
                      </div>
                    )}

                    {capitalModal.tab === 'historial' && (
                      <div className="rounded-xl border border-slate-800/80 overflow-hidden">
                        <div className="px-3 py-2 bg-slate-800/40 border-b border-slate-800 flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-200">Historial cronológico de capital</span>
                          <span className="text-xs text-slate-400">{capitalMovements.length} movimiento(s)</span>
                        </div>
                        <div className="max-h-[46vh] overflow-y-auto overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead className="bg-slate-800/30 text-xs uppercase tracking-wide text-slate-400 sticky top-0">
                              <tr>
                                <th className="text-left py-2 px-3">Fecha</th>
                                <th className="text-left py-2 px-3">Mes</th>
                                <th className="text-left py-2 px-3">Tipo</th>
                                <th className="text-right py-2 px-3">Monto USD</th>
                                <th className="text-left py-2 px-3">Moneda</th>
                                <th className="text-left py-2 px-3">Concepto</th>
                                <th className="text-right py-2 px-3"></th>
                              </tr>
                            </thead>
                            <tbody>
                              {capitalMovements.length === 0 ? (
                                <tr><td colSpan="7" className="py-5 px-3 text-center text-slate-400">Sin movimientos registrados.</td></tr>
                              ) : capitalPaging.items.map((m) => (
                                <tr key={m.id} className="border-t border-slate-800/70 hover:bg-slate-800/20">
                                  <td className="py-2 px-3 text-slate-300 whitespace-nowrap">{new Date(m.createdAt || 0).toLocaleDateString('es-VE')}</td>
                                  <td className="py-2 px-3 text-slate-400 whitespace-nowrap">{monthNameFor(m.createdAt)}</td>
                                  <td className="py-2 px-3 whitespace-nowrap">
                                    <span className={`px-2 py-0.5 rounded-full text-xs font-bold border ${m.type === 'APORTE_CAPITAL' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-rose-500/10 text-rose-300 border-rose-500/20'}`}>
                                      {m.type === 'APORTE_CAPITAL' ? 'Aporte' : 'Retiro'}
                                    </span>
                                  </td>
                                  <td className={`py-2 px-3 text-right font-semibold tabular-nums whitespace-nowrap ${m.type === 'APORTE_CAPITAL' ? 'text-emerald-400' : 'text-rose-400'}`}>
                                    {m.type === 'APORTE_CAPITAL' ? '+' : '−'}{fmtUsd(m.amountUsd)}
                                  </td>
                                  <td className="py-2 px-3 text-slate-400">{m.currencyOrigin || 'USD'}</td>
                                  <td className="py-2 px-3 text-slate-400 truncate" title={m.notes || ''}>{m.notes || '—'}</td>
                                  <td className="py-2 px-2 text-right">
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteCapitalMovement(m.id)}
                                      className="p-1.5 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                                      title="Eliminar movimiento"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <PaginationControls paging={capitalPaging} label="movimientos" themeDark={themeDark} />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

          </div>
          );
        })()}

        {/* ============================================================== */}
        {/* TAB 2: FINANCIAMIENTOS Y DEUDAS (MÓDULO CONSOLIDADO)           */}
        {/* ============================================================== */}
        {activeTab === 'loans' && (() => {
          const statusMeta = {
            al_dia: {
              label: 'Al día',
              short: 'Al día',
              dot: 'bg-emerald-400 shadow-lg shadow-emerald-400/50',
              chip: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
            },
            proximo: {
              label: 'Próximo a vencer',
              short: 'Próximo',
              dot: 'bg-amber-400 shadow-lg shadow-amber-400/50',
              chip: 'bg-amber-500/10 text-amber-400 border-amber-500/30'
            },
            moroso: {
              label: 'Moroso / Atrasado',
              short: 'Moroso',
              dot: 'bg-rose-500 shadow-lg shadow-rose-500/50',
              chip: 'bg-rose-500/10 text-rose-400 border-rose-500/30'
            }
          };

          // Cartera activa: excluye contratos completados (van al Historial) y
          // financiamientos dados de baja (archivados / Lista Negra).
          const activePortfolioLoans = (loans || []).filter(loan =>
            !loan.archived && loan.status !== 'completado' && loan.status !== 'archivado'
          );

          const statusOrder = ['al_dia', 'proximo', 'moroso'];

          const statusCounts = statusOrder.reduce((acc, st) => {
            acc[st] = activePortfolioLoans.filter(l => l.status === st).length;
            return acc;
          }, {});

          const clientsByStatus = statusOrder.reduce((acc, st) => {
            acc[st] = new Set(activePortfolioLoans.filter(l => l.status === st).map(l => l.clientId)).size;
            return acc;
          }, {});

          const searchTerm = debouncedLoanSearch.trim().toLowerCase();
          const searchedLoans = activePortfolioLoans.filter(loan => {
            if (!searchTerm) return true;
            return (loan.clientName || '').toLowerCase().includes(searchTerm)
              || (loan.productName || '').toLowerCase().includes(searchTerm)
              || (loan.type || '').toLowerCase().includes(searchTerm);
          });

          const filteredLoans = searchedLoans.filter(
            l => debtorStatusFilter === 'todos' || l.status === debtorStatusFilter
          );

          const sortedLoans = [...filteredLoans].sort((a, b) => {
            const dir = loanSort.dir === 'asc' ? 1 : -1;
            let av;
            let bv;
            switch (loanSort.field) {
              case 'financedAmount':
                av = Number(a.financedAmount) || 0;
                bv = Number(b.financedAmount) || 0;
                break;
              case 'totalAmount':
                av = Number(a.totalAmount) || 0;
                bv = Number(b.totalAmount) || 0;
                break;
              case 'pendingAmount':
                av = Number(a.stats?.pendingAmount) || 0;
                bv = Number(b.stats?.pendingAmount) || 0;
                break;
              case 'progressPercent':
                av = Number(a.stats?.progressPercent) || 0;
                bv = Number(b.stats?.progressPercent) || 0;
                break;
              case 'status':
                av = statusOrder.indexOf(a.status);
                bv = statusOrder.indexOf(b.status);
                break;
              case 'productName':
                av = (a.productName || '').toLowerCase();
                bv = (b.productName || '').toLowerCase();
                break;
              case 'clientName':
              default:
                av = (a.clientName || '').toLowerCase();
                bv = (b.clientName || '').toLowerCase();
                break;
            }
            if (av < bv) return -1 * dir;
            if (av > bv) return 1 * dir;
            return 0;
          });
          const loanPaging = loanPagingController.slice(sortedLoans);

          // Rule 4: Para préstamos de dinero, Total por Cobrar = capital pendiente (remainingPrincipal)
          const totalReceivable = activePortfolioLoans.reduce(
            (sum, l) => {
              if (l.type === 'dinero') {
                const rp = Number(l.remainingPrincipal ?? l.financedAmount ?? l.principal ?? 0) || 0;
                return sum + rp;
              }
              return sum + (Number(l.stats?.pendingAmount) || 0);
            },
            0
          );
          const pendingProfit = activePortfolioLoans.reduce((sum, loan) => {
            const total = Number(loan.totalAmount) || 0;
            const pending = Number(loan.stats?.pendingAmount) || 0;
            const projected = Number(loan.stats?.projectedProfit) || 0;
            if (total <= 0 || pending <= 0) return sum;
            return sum + projected * (pending / total);
          }, 0);
          const morosoPending = activePortfolioLoans
            .filter(l => l.status === 'moroso')
            .reduce((sum, l) => sum + (Number(l.stats?.pendingAmount) || 0), 0);
          const uniqueClients = new Set(activePortfolioLoans.map(l => l.clientId)).size;

          // Estadísticas temporales basadas en pagos registrados (historial)
          const paymentDateStr = (p) => (p?.date || p?.createdAt || '').slice(0, 10);
          const inStatsPeriod = (dateStr) => {
            if (!dateStr) return false;
            const f = loanStatsFilter || {};
            if (f.mode === 'day') return f.day ? dateStr === f.day : true;
            if (f.mode === 'month') return f.month ? dateStr.startsWith(f.month) : true;
            if (f.mode === 'year') return f.year ? dateStr.startsWith(String(f.year)) : true;
            if (f.mode === 'range') {
              const from = f.from || '0000-01-01';
              const to = f.to || '9999-12-31';
              return dateStr >= from && dateStr <= to;
            }
            return true;
          };

          const loansById = (loans || []).reduce((acc, l) => {
            acc[l.id] = l;
            return acc;
          }, {});

          const filteredPayments = (payments || []).filter(p => inStatsPeriod(paymentDateStr(p)));
          const fallbackBcv = Number(dolarRates?.oficial) || 0;
          const statsPaidUsd = filteredPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
          const statsPaidBs = filteredPayments.reduce((sum, p) => {
            const usd = Number(p.amount) || 0;
            const rate = Number(p.bcvRate) || fallbackBcv;
            const bs = p.amountBs != null ? Number(p.amountBs) : (rate > 0 ? usd * rate : 0);
            return sum + (Number.isFinite(bs) ? bs : 0);
          }, 0);
          const recoveredByLoanForProfit = {};
          const statsNetProfit = filteredPayments.reduce((sum, p) => {
            const loan = loansById[p.loanId];
            if (loan && (loan.type === 'dinero' || loan.type === 'producto')) {
              const disbursed = Math.max(0, Number(loan.financedAmount ?? ((Number(loan.principal) || 0) - (Number(loan.downPayment) || 0))) || 0);
              const before = recoveredByLoanForProfit[loan.id] || 0;
              const rawCapital = loan.type === 'dinero'
                ? (p?.metadata?.cashPaymentType === 'capital' ? (Number(p.amount) || 0)
                  : p?.metadata?.cashPaymentType === 'interest_only' ? 0
                  : (Number(loan.totalAmount) > 0 ? (Number(p.amount) || 0) * (disbursed / Number(loan.totalAmount)) : 0))
                : (Number(p.amount) || 0);
              const capitalPart = Math.min(Math.max(0, rawCapital), Math.max(0, disbursed - before));
              recoveredByLoanForProfit[loan.id] = before + capitalPart;
              return sum + Math.max(0, (Number(p.amount) || 0) - capitalPart);
            }
            return sum + paymentRealizedProfitUsd(loan, p);
          }, 0);

          const sortIcon = (field) => (
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 transition-all ${
                loanSort.field === field ? 'opacity-100 text-emerald-400' : 'opacity-40'
              } ${loanSort.field === field && loanSort.dir === 'asc' ? 'rotate-180' : ''}`}
            />
          );

          const toggleSort = (field) => {
            setLoanSort(prev => ({
              field,
              dir: prev.field === field && prev.dir === 'asc' ? 'desc' : 'asc'
            }));
          };

          const headerMain = `block text-xs font-bold leading-tight tracking-wide ${themeDark ? 'text-slate-100' : 'text-slate-800'}`;
          const headerSub = `mt-0.5 block text-xs font-medium leading-tight tracking-wide ${themeDark ? 'text-slate-400' : 'text-slate-600'}`;
          const stickyHead = themeDark ? 'bg-slate-800' : 'bg-slate-100';
          const stickyCell = themeDark
            ? 'bg-slate-900 text-slate-400 group-hover:bg-slate-800'
            : 'bg-white text-slate-400 group-hover:bg-slate-50';

          return (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-2xl font-bold text-slate-200 tracking-tight">Financiamientos y Deudas</h2>
                <p className="text-slate-400 text-xs">
                  Cartera consolidada de contratos, cronogramas de cuotas y estado de cobranza en tiempo real.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <button type="button"
                  onClick={() => {
                    setHistorySearch('');
                    setHistoryModal(true);
                  }}
                  className={`flex-1 sm:flex-none px-4 py-2 rounded-xl border font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${themeDark
                    ? 'bg-teal-500/10 border-teal-500/30 text-teal-300 hover:bg-teal-500/20'
                    : 'bg-teal-50 border-teal-200 text-teal-700 hover:bg-teal-100'}`}
                >
                  <History className="w-4 h-4" />
                  <span>Historial</span>
                </button>
                <button type="button"
                  onClick={() => {
                    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                    setLoanModal({
                      open: true,
                      data: {
                        clientId: '',
                        type: 'producto',
                        productId: '',
                        principal: '',
                        downPayment: 0,
                        interestRate: 15,
                        interestRateUnlocked: false,
                        installmentCount: 4,
                        frequency: 'quincenal',
                        startDate: new Date().toISOString().split('T')[0],
                        notes: ''
                      }
                    });
                  }}
                  className="flex-1 sm:flex-none px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>Nuevo Financiamiento</span>
                </button>
                <button type="button"
                  onClick={openLeadLinkModal}
                  className={`flex-1 sm:flex-none px-4 py-2 rounded-xl border font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${themeDark
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                    : 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'}`}
                >
                  <Link2 className="w-4 h-4" />
                  <span>Link de Solicitud y Pagos</span>
                </button>
              </div>
            </div>

            {/* Filtro temporal para cuadros estadísticos */}
            {(() => {
              const f = loanStatsFilter || {};
              const controlClass = `px-2.5 py-1.5 rounded-lg border text-xs ${themeDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'}`;
              return (
                <div className={`flex flex-wrap items-center gap-2 p-3 rounded-2xl border ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-400 mr-1">Período</span>
                  <select
                    value={f.mode || 'month'}
                    onChange={(e) => setLoanStatsFilter(prev => ({ ...prev, mode: e.target.value }))}
                    className={controlClass}
                  >
                    <option value="day">Día</option>
                    <option value="month">Mes</option>
                    <option value="year">Año</option>
                    <option value="range">Rango personalizado</option>
                  </select>
                  {f.mode === 'day' && (
                    <input type="date" value={f.day || ''} onChange={(e) => setLoanStatsFilter(prev => ({ ...prev, day: e.target.value }))} className={controlClass} />
                  )}
                  {f.mode === 'month' && (
                    <input type="month" value={f.month || ''} onChange={(e) => setLoanStatsFilter(prev => ({ ...prev, month: e.target.value }))} className={controlClass} />
                  )}
                  {f.mode === 'year' && (
                    <input type="number" min="2000" max="2100" step="1" value={f.year || ''} onChange={(e) => setLoanStatsFilter(prev => ({ ...prev, year: e.target.value }))} className={`${controlClass} w-24`} placeholder="Año" />
                  )}
                  {f.mode === 'range' && (
                    <>
                      <input type="date" value={f.from || ''} onChange={(e) => setLoanStatsFilter(prev => ({ ...prev, from: e.target.value }))} className={controlClass} />
                      <span className="text-xs text-slate-400">hasta</span>
                      <input type="date" value={f.to || ''} onChange={(e) => setLoanStatsFilter(prev => ({ ...prev, to: e.target.value }))} className={controlClass} />
                    </>
                  )}
                  <span className="text-xs text-slate-400">Aplica a pagos registrados y ganancias netas acumuladas</span>
                </div>
              );
            })()}

            {/* KPIs superiores de la cartera consolidada */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              <div className={`rounded-2xl border p-4 ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Total pagado (financiamientos)</p>
                  <span className="p-1.5 rounded-lg bg-sky-500/10 text-sky-400">
                    <DollarSign className="w-4 h-4" />
                  </span>
                </div>
                <p className={`mt-2 text-lg font-bold leading-none tabular-nums ${themeDark ? 'text-white' : 'text-slate-900'}`}>
                  Bs {(statsPaidBs || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
                <p className="mt-1 text-xs font-semibold text-emerald-400">${(statsPaidUsd || 0).toFixed(2)} USD</p>
                <p className="mt-1 text-xs text-slate-400">Bs calculados con tasa BCV del día de cada pago (o tasa actual si no registrada)</p>
              </div>

              <div className={`rounded-2xl border p-4 ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Ganancias netas acumuladas</p>
                  <span className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400">
                    <TrendingUp className="w-4 h-4" />
                  </span>
                </div>
                <p className="mt-2 text-xl font-bold leading-none tabular-nums text-emerald-400">
                  ${(statsNetProfit || 0).toFixed(2)}
                </p>
                <p className="mt-1 text-xs text-slate-400">Ganancia realizada por los pagos del período</p>
              </div>

              <div className={`rounded-2xl border p-4 ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Total por cobrar</p>
                  <span className="p-1.5 rounded-lg bg-amber-500/10 text-amber-400">
                    <Wallet className="w-4 h-4" />
                  </span>
                </div>
                <p className={`mt-2 text-xl font-bold leading-none tabular-nums ${themeDark ? 'text-white' : 'text-slate-900'}`}>
                  ${totalReceivable.toFixed(2)}
                </p>
                <p className="mt-1 text-xs text-slate-400">Saldo pendiente de la cartera activa</p>
              </div>

              <div className={`rounded-2xl border p-4 ${themeDark ? 'bg-rose-950/20 border-rose-500/30' : 'bg-rose-50 border-rose-200'}`}>
                <div className="flex items-center justify-between">
                  <p className={`text-xs font-semibold uppercase tracking-wide ${themeDark ? 'text-rose-300/80' : 'text-rose-900 font-bold'}`}>Pendiente de morosos</p>
                  <span className={`p-1.5 rounded-lg ${themeDark ? 'bg-rose-500/10 text-rose-400' : 'bg-rose-100 text-rose-800 border border-rose-200'}`}>
                    <AlertTriangle className="w-4 h-4" />
                  </span>
                </div>
                <p className={`mt-2 text-xl font-bold leading-none tabular-nums ${themeDark ? 'text-rose-400' : 'text-rose-700'}`}>
                  ${morosoPending.toFixed(2)}
                </p>
                <p className={`mt-1 text-xs ${themeDark ? 'text-slate-400' : 'text-slate-600 font-medium'}`}>{morosoLoans.length} financiamiento(s) en mora</p>
              </div>
            </div>

            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="relative w-full xl:w-72">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  value={loanSearch}
                  onChange={(e) => setLoanSearch(e.target.value)}
                  placeholder="Buscar por cliente, concepto o tipo..."
                  className={`w-full pl-9 pr-8 py-2 border rounded-xl text-xs placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${themeDark ? 'bg-slate-800/60 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                />
                {loanSearch ? (
                  <button
                    type="button"
                    onClick={() => setLoanSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-white"
                    title="Limpiar búsqueda"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : null}
              </div>

              <div className={`flex items-center gap-1 p-1 rounded-2xl border overflow-x-auto no-scrollbar ${themeDark ? 'bg-slate-900 border-slate-800' : 'bg-slate-100 border-slate-200'}`}>
                {['todos', ...statusOrder].map(st => {
                  const active = debtorStatusFilter === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setDebtorStatusFilter(st)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all ${
                        active
                          ? 'bg-emerald-500 text-slate-950 font-bold'
                          : themeDark ? 'text-slate-400 hover:text-white' : 'text-slate-400 hover:text-slate-900'
                      }`}
                    >
                      {st !== 'todos' && statusMeta[st]?.dot ? (
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${statusMeta[st].dot}`}
                          aria-hidden="true"
                        />
                      ) : null}
                      <span>{st === 'todos' ? 'Todos' : (statusMeta[st]?.short || st)}</span>
                      <span className={`px-1.5 py-0.5 rounded-full text-xs tabular-nums ${
                        active
                          ? 'bg-white/30 text-slate-950 border border-slate-950/10'
                          : themeDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-200 text-slate-600'
                      }`}>
                        {st === 'todos' ? activePortfolioLoans.length : (statusCounts[st] || 0)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className={`rounded-3xl border overflow-hidden ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                <div className="overflow-x-auto">
                  <table className="w-full rounded-lg overflow-x-auto sm:overflow-visible md:overflow-hidden text-left text-xs">
  {/* Scroll horizontal suave en móvil, visible en desktop */}
  <thead className={`border-b-2 ${themeDark ? 'border-slate-700 bg-slate-800' : 'border-slate-300 bg-slate-100'}`}>
                      <tr className="align-middle whitespace-nowrap">
                        <th className={`sticky left-0 z-20 w-12 py-3 px-2 text-center align-middle ${stickyHead}`}>
                          <span className={headerMain}>#</span>
                          <span className={headerSub}>Ítem</span>
                        </th>
                        <th className="py-3 px-3 text-left align-middle">
                          <button type="button" onClick={() => toggleSort('clientName')} className="inline-flex items-center gap-1.5 text-left" title="Ordenar por cliente (A-Z)">
                            <span className="flex flex-col">
                              <span className={headerMain}>Cliente</span>
                              <span className={headerSub}>Nombre / Inicio</span>
                            </span>
                            {sortIcon('clientName')}
                          </button>
                        </th>
                        <th className="py-3 px-3 text-left align-middle">
                          <button type="button" onClick={() => toggleSort('productName')} className="inline-flex items-center gap-1.5 text-left" title="Ordenar por concepto (A-Z)">
                            <span className="flex flex-col">
                              <span className={headerMain}>Concepto</span>
                              <span className={headerSub}>Tipo / Producto</span>
                            </span>
                            {sortIcon('productName')}
                          </button>
                        </th>
                        <th className="py-3 px-3 text-center align-middle">
                          <button type="button" onClick={() => toggleSort('financedAmount')} className="inline-flex items-center justify-center gap-1.5" title="Ordenar por monto financiado">
                            <span className="flex flex-col items-center">
                              <span className={headerMain}>Financiado</span>
                              <span className={headerSub}>Monto base</span>
                            </span>
                            {sortIcon('financedAmount')}
                          </button>
                        </th>
                        <th className="py-3 px-3 text-center align-middle">
                          <button type="button" onClick={() => toggleSort('totalAmount')} className="inline-flex items-center justify-center gap-1.5" title="Ordenar por total con interés">
                            <span className="flex flex-col items-center">
                              <span className={headerMain}>Total c/Interés</span>
                              <span className={headerSub}>A pagar</span>
                            </span>
                            {sortIcon('totalAmount')}
                          </button>
                        </th>
                        <th className="py-3 px-3 text-center align-middle">
                          <button type="button" onClick={() => toggleSort('progressPercent')} className="inline-flex items-center justify-center gap-1.5" title="Ordenar por progreso de cuotas">
                            <span className="flex flex-col items-center">
                              <span className={headerMain}>Cuotas</span>
                              <span className={headerSub}>Progreso</span>
                            </span>
                            {sortIcon('progressPercent')}
                          </button>
                        </th>
                        <th className="py-3 px-3 text-center align-middle">
                          <button type="button" onClick={() => toggleSort('pendingAmount')} className="inline-flex items-center justify-center gap-1.5" title="Ordenar por saldo pendiente">
                            <span className="flex flex-col items-center">
                              <span className={headerMain}>Saldo Pendiente</span>
                              <span className={headerSub}>Por cobrar</span>
                            </span>
                            {sortIcon('pendingAmount')}
                          </button>
                        </th>
                        <th className="py-3 px-3 text-center align-middle">
                          <button type="button" onClick={() => toggleSort('status')} className="inline-flex items-center justify-center gap-1.5" title="Ordenar por estado">
                            <span className="flex flex-col items-center">
                              <span className={headerMain}>Estado</span>
                              <span className={headerSub}>Semáforo</span>
                            </span>
                            {sortIcon('status')}
                          </button>
                        </th>
                        <th className="py-3 px-3 text-center align-middle">
                          <span className={headerMain}>Acciones</span>
                          <span className={headerSub}>Gestión</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/50">
                      {loanPaging.items.map((loan, index) => {
                        const isExpanded = expandedLoanId === loan.id;
                        const meta = statusMeta[loan.status] || statusMeta.al_dia;
                        const paidCount = loan.stats?.paidCount || 0;
                        const totalCount = loan.stats?.totalInstallments || loan.installmentCount || 1;
                        const progressPct = loan.stats?.progressPercent || 0;
                        const rawPendingAmount = Number(loan.stats?.pendingAmount) || 0;
                        const isCashLoan = loan.type === 'dinero';
                        const cashBase = Number(loan.financedAmount ?? loan.principal ?? 0) || 0;
                        const cashRate = Number(loan.interestRate) || 0;
                        // Regla 4: la cuota de interés se recalcula sobre el
                        // capital restante tras cada abono a monto base.
                        const cashPrincipalPending = Number(loan.remainingPrincipal ?? cashBase) || 0;
                        const displayTotalAmount = isCashLoan
                          ? Number((cashPrincipalPending * (cashRate / 100)).toFixed(2))
                          : (Number(loan.totalAmount) || 0);
                        const pendingAmount = isCashLoan
                          ? cashPrincipalPending
                          : rawPendingAmount;
                        const coveredRaw = Number(loan.stats?.coveredInstallments ?? paidCount) || 0;
                        const remainingRaw = Number(loan.stats?.remainingEquivalent ?? (totalCount - paidCount)) || 0;
                        const fmtCuotas = (n) => Number.isInteger(n) ? String(n) : n.toFixed(1);

                        // Los abonos a monto base de DINERO no cierran ninguna
                        // cuota de interés: viven como pagos con metadata
                        // `cashPaymentType: 'capital'`. Los incorporamos al
                        // desglose para que el capital abonado sea visible.
                        const cashCapitalPayments = isCashLoan
                          ? (payments || []).filter(p =>
                              String(p?.loanId) === String(loan.id)
                              && p?.metadata?.cashPaymentType === 'capital')
                          : [];
                        const cashCapitalAbonado = isCashLoan
                          ? (payments || [])
                              .filter(p => String(p?.loanId) === String(loan.id))
                              .reduce((sum, p) => sum + paymentRecoveredCapitalUsd(loan, p), 0)
                          : 0;
                        // Monto real abonado a cada cuota según las transacciones
                        // registradas (incluye abonos parciales). El valor teórico
                        // de `inst.amount` se conserva aparte como referencia.
                        const installmentLedger = buildInstallmentLedger(
                          (payments || []).filter(p => String(p?.loanId) === String(loan.id)),
                          { isCashLoan }
                        );
                        const fmtFechaAbono = (value) => {
                          if (!value) return '—';
                          const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
                          if (match) return `${match[3]}/${match[2]}/${match[1]}`;
                          const parsed = new Date(value);
                          return Number.isNaN(parsed.getTime())
                            ? '—'
                            : parsed.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric' });
                        };

                        return (
                          <React.Fragment key={loan.id}>
                            <tr className="group hover:bg-slate-800/30 transition-colors">
                              <td className={`sticky left-0 z-10 w-12 py-2.5 px-2 text-center align-middle text-xs font-semibold tabular-nums ${stickyCell}`}>
                                {loanPaging.from + index}
                              </td>
                              <td className="py-2.5 px-3 align-middle">
                                <div className="flex items-center gap-2">
                                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${meta.dot}`} title={meta.label} />
                                  <div className="min-w-0">
                                    <div className="font-bold text-slate-200 text-sm leading-tight truncate">{loan.clientName}</div>
                                    <div className="mt-0.5 text-xs text-slate-400">Inicio: {loan.startDate}</div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 align-middle">
                                <span className={`px-2 py-0.5 rounded-md font-semibold text-xs uppercase ${loan.type === 'producto' ? 'bg-purple-500/10 text-purple-300' : 'bg-teal-500/10 text-teal-300'}`}>
                                  {loan.type}
                                </span>
                                <div className="mt-0.5 max-w-[170px] truncate text-xs font-medium text-slate-300" title={loan.productName}>
                                  {loan.productName}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-center whitespace-nowrap align-middle">
                                <span className="font-semibold text-slate-200 tabular-nums">${(Number(loan.financedAmount) || 0).toFixed(2)}</span>
                              </td>
                              <td className="py-2.5 px-3 text-center whitespace-nowrap align-middle">
                                <span className="font-bold text-emerald-400 tabular-nums">
                                  ${displayTotalAmount.toFixed(2)}
                                  {isCashLoan && (
                                    <span className="ml-1 text-xs font-semibold text-teal-300">({cashRate}%)</span>
                                  )}
                                </span>
                                {!isCashLoan && (
                                  <div className="text-xs text-slate-400">{loan.interestRate}% recargo</div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 align-middle">
                                <div className="mx-auto w-32">
                                  <div className="flex items-center justify-between text-xs font-semibold mb-1">
                                    <span className="text-slate-400 tabular-nums" title="Cuotas cubiertas (incluye abonos) / cuotas pactadas">
                                      {fmtCuotas(coveredRaw)}/{totalCount}
                                    </span>
                                    <span className={loan.status === 'moroso' ? 'text-rose-400' : 'text-emerald-400'}>{progressPct}%</span>
                                  </div>
                                  <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full transition-all duration-500 ${loan.status === 'moroso' ? 'bg-gradient-to-r from-rose-500 to-amber-500' : 'bg-gradient-to-r from-emerald-500 to-teal-400'}`}
                                      style={{ width: `${progressPct}%` }}
                                    />
                                  </div>
                                  <div className="mt-0.5 text-xs text-slate-400">${(Number(loan.installmentAmount) || 0).toFixed(2)} / {loan.frequency}</div>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-center whitespace-nowrap align-middle">
                                <span className={`font-bold tabular-nums ${pendingAmount > 0 ? (loan.status === 'moroso' ? 'text-rose-400' : 'text-amber-400') : 'text-slate-400'}`}>
                                  ${pendingAmount.toFixed(2)}
                                </span>
                                <div className="text-xs text-slate-400">
                                  {pendingAmount > 0
                                    ? (isCashLoan ? 'Capital por cobrar' : `${fmtCuotas(remainingRaw)} cuota(s) restantes`)
                                    : 'Cancelado'}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-center align-middle">
                                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border whitespace-nowrap ${meta.chip}`}>
                                  {meta.short}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-center align-middle">
                                <div className="inline-flex items-center gap-0.5 rounded-xl border border-slate-700/60 bg-slate-900/40 p-0.5 shadow-sm">
                                  <button
                                    type="button"
                                    onClick={() => setExpandedLoanId(isExpanded ? null : loan.id)}
                                    title={isExpanded ? 'Ocultar cronograma' : 'Ver cronograma de cuotas'}
                                    aria-label={isExpanded ? 'Ocultar cronograma' : 'Ver cronograma de cuotas'}
                                    className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                                  >
                                    {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                                  </button>
                                  <span className="mx-0.5 h-5 w-px bg-slate-700/70" aria-hidden="true" />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                                      const firstUnpaid = (loan.installments || []).find(i => !i.paid);
                                      setQuickPayMode('cuota');
                                      setQuickPayInstallment(firstUnpaid ? String(firstUnpaid.number) : '');
                                      setQuickPayAmount(firstUnpaid
                                        ? Number(firstUnpaid.amount).toFixed(2)
                                        : pendingBalance(loan.installments).toFixed(2));
                                      setQuickPayModal({ open: true, loan });
                                    }}
                                    title="Registrar abono o pago de cuota"
                                    aria-label="Registrar abono o pago de cuota"
                                    className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-emerald-400 hover:bg-emerald-500/10 transition-colors"
                                  >
                                    <Wallet className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                                      setLoanModal({
                                        open: true,
                                        data: {
                                          ...loan,
                                          items: Array.isArray(loan.items) && loan.items.length
                                            ? loan.items
                                            : (loan.productId ? [{ productId: loan.productId, quantity: 1 }] : []),
                                          interestMode: loan.interestMode || 'percent',
                                          interestAmount: loan.interestAmount ?? Number(((Number(loan.principal) || 0) * (Number(loan.interestRate) || 0) / 100).toFixed(2))
                                        }
                                      });
                                    }}
                                    title="Editar condiciones de pago"
                                    aria-label="Editar financiamiento"
                                    className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-300 ring-1 ring-inset ring-emerald-500/30 hover:bg-emerald-500/20 hover:text-emerald-200 transition-colors"
                                  >
                                    <Edit3 className="w-4 h-4" />
                                  </button>
                                  <span className="mx-0.5 h-5 w-px bg-slate-700/70" aria-hidden="true" />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                                      setDeleteLoanModal({ ...emptyDeleteLoanModal(), open: true, loan });
                                    }}
                                    title="Eliminar financiamiento"
                                    aria-label="Eliminar financiamiento"
                                    className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-rose-400 hover:bg-rose-500/10 hover:text-rose-300 transition-colors"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </td>
                            </tr>

                            {isExpanded && (
                              <tr>
                                <td colSpan={9} className={`px-4 py-4 ${themeDark ? 'bg-slate-950/40' : 'bg-slate-50'}`}>
                                  <div className="flex items-center justify-between gap-3 mb-3">
                                    <h5 className="text-xs font-bold uppercase tracking-wide text-slate-400">
                                      {isCashLoan ? 'Cronograma de pagos realizados (intereses y capital)' : 'Cronograma Detallado de Cuotas'}
                                    </h5>
                                    <span className="text-xs text-slate-400">
                                      {isCashLoan
                                        ? `Capital abonado $${cashCapitalAbonado.toFixed(2)} • Capital por cobrar $${pendingAmount.toFixed(2)}`
                                        : `${fmtCuotas(coveredRaw)} de ${totalCount} cuotas cubiertas • Saldo $${pendingAmount.toFixed(2)}`}
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
                                    {(loan.installments || []).map(inst => {
                                      const ledgerEntry = installmentLedger.get(Number(inst.number));
                                      const realPaid = Number((ledgerEntry?.paid || 0).toFixed(2));
                                      const expectedAmount = Math.max(Number(inst.amount) || 0, ledgerEntry?.expected || 0);
                                      const pendingRow = inst.paid ? 0 : (Number(inst.amount) || 0);
                                      const isPartial = !inst.paid && realPaid > 0;
                                      const paidLabel = inst.paid ? 'Pagado real' : isPartial ? 'Pagado (parcial)' : 'Sin abonos';
                                      return (
                                      <div
                                        key={inst.number}
                                        className={`p-3 rounded-2xl border text-xs flex flex-col justify-between ${inst.paid
                                          ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-400'
                                          : new Date(inst.dueDate) < new Date()
                                            ? 'bg-rose-950/20 border-rose-500/30 text-rose-300'
                                            : 'bg-slate-800/40 border-slate-700/60 text-slate-300'
                                          }`}
                                      >
                                        <div className="flex items-center justify-between mb-1.5">
                                          <span className="font-bold">Cuota #{inst.number}</span>
                                          {inst.paid
                                            ? <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />
                                            : <Clock className="w-3.5 h-3.5 text-slate-400" />}
                                        </div>
                                        <div className="flex items-end justify-between gap-2">
                                          <div>
                                            <div className={`font-extrabold text-sm tabular-nums ${realPaid > 0 ? 'text-emerald-300' : 'text-slate-400'}`}>
                                              {fmtUsd(realPaid)}
                                            </div>
                                            <div className="text-[10px] uppercase tracking-wide opacity-80">{paidLabel}</div>
                                          </div>
                                          <div className="text-right">
                                            <div className="text-xs font-semibold tabular-nums text-slate-300">{fmtUsd(expectedAmount)}</div>
                                            <div className="text-[10px] uppercase tracking-wide text-slate-500">Esperado</div>
                                          </div>
                                        </div>
                                        {!inst.paid && pendingRow > 0 && (
                                          <div className="text-[11px] text-slate-400 mt-1">
                                            Saldo pendiente: <span className="font-semibold tabular-nums">{fmtUsd(pendingRow)}</span>
                                          </div>
                                        )}
                                        <div className="text-xs text-slate-400 mt-1">Vence: {inst.dueDate}</div>
                                        {inst.paid && (
                                          <div className="text-xs text-emerald-400 mt-1 truncate">
                                            Ref: {inst.receiptRef || 'Pagado'}
                                          </div>
                                        )}
                                      </div>
                                      );
                                    })}
                                  </div>

                                  {isCashLoan && cashCapitalPayments.length > 0 && (
                                    <div className="mt-4 pt-3 border-t border-slate-700/50">
                                      <h6 className="text-xs font-bold uppercase tracking-wide text-teal-400 mb-2">
                                        Abonos al monto base (capital)
                                      </h6>
                                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
                                        {cashCapitalPayments.map(p => (
                                          <div
                                            key={p.id}
                                            className="p-3 rounded-2xl border border-teal-500/30 bg-teal-950/20 text-teal-300 text-xs flex flex-col justify-between"
                                          >
                                            <div className="flex items-center justify-between mb-1.5">
                                              <span className="font-bold">Abono a capital</span>
                                              <Wallet className="w-3.5 h-3.5 text-teal-400" />
                                            </div>
                                            <div className="font-extrabold text-sm">${(Number(p.amount) || 0).toFixed(2)}</div>
                                            <div className="text-xs text-slate-400 mt-1">
                                              Pagado: {fmtFechaAbono(p.date || p.createdAt)}
                                            </div>
                                            <div className="text-xs text-teal-300 mt-1 truncate" title={`Ref: ${p.reference || ''}`}>
                                              Capital pendiente: ${(Number(p.metadata?.newRemainingPrincipal) || 0).toFixed(2)}
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}

                      {sortedLoans.length === 0 && (
                        <tr>
                          <td colSpan={9} className="py-10 px-4 text-center">
                            <div className={`text-xs font-semibold ${themeDark ? 'text-slate-300' : 'text-slate-700'}`}>
                              {searchTerm || debtorStatusFilter !== 'todos'
                                ? 'No hay financiamientos que coincidan con la búsqueda o el filtro.'
                                : 'No hay financiamientos registrados todavía.'}
                            </div>
                            <div className="mt-1 text-xs text-slate-400">
                              Crea un nuevo financiamiento para comenzar a construir la cartera de cobranza.
                            </div>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <PaginationControls paging={loanPaging} label="financiamientos" themeDark={themeDark} />
              </div>

            </div>
          </div>
          );
        })()}

        {/* ============================================================== */}
        {/* TAB 4: GESTIÓN DE CLIENTES & RÉCORD CREDITICIO                */}
        {/* ============================================================== */}
        {activeTab === 'clients' && (() => {
          const trustConfig = getTrustLevelConfig(settings);

          const loansByClient = (loans || []).reduce((acc, loan) => {
            if (!loan?.clientId) return acc;
            if (!acc[loan.clientId]) acc[loan.clientId] = [];
            acc[loan.clientId].push(loan);
            return acc;
          }, {});

          // El nivel se recalcula en caliente con la configuración global vigente.
          const getClientTrust = (client) =>
            computeClientTrust(loansByClient[client.id] || [], trustConfig);

          const formatClientDate = (value) => {
            if (!value) return 'Sin fecha';
            const date = new Date(value);
            return Number.isNaN(date.getTime()) ? 'Sin fecha' : date.toLocaleDateString('es-VE');
          };

          const searchTerm = debouncedClientSearch.trim().toLowerCase();
          const filteredClients = (clients || []).filter(client => {
            if (!searchTerm) return true;
            return (client.name || '').toLowerCase().includes(searchTerm)
              || (client.dni || '').toLowerCase().includes(searchTerm)
              || (client.phone || '').toLowerCase().includes(searchTerm);
          });
          const clientPaging = clientPagingController.slice(filteredClients);

          const trustCounts = (clients || []).reduce((acc, client) => {
            const trust = getClientTrust(client);
            acc[trust.level] = (acc[trust.level] || 0) + 1;
            return acc;
          }, { alto: 0, medio: 0, riesgoso: 0 });

          const trustBadgeStyles = {
            alto: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
            medio: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
            riesgoso: 'bg-rose-500/10 text-rose-400 border-rose-500/20'
          };

          const trustIcons = {
            alto: CheckCircle,
            medio: Clock,
            riesgoso: AlertTriangle
          };

          return (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-2xl font-bold text-slate-200 tracking-tight">Clientes</h2>
                <p className="text-slate-400 text-xs">
                  Datos de contacto, historial crediticio y nivel de confianza calculado automáticamente según el comportamiento de pago.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    value={clientSearch}
                    onChange={(e) => setClientSearch(e.target.value)}
                    placeholder="Buscar por nombre, cédula o teléfono..."
                    className={`w-full sm:w-64 pl-9 pr-8 py-2 border rounded-xl text-xs placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${themeDark ? 'bg-slate-800/60 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                  />
                  {clientSearch ? (
                    <button
                      type="button"
                      onClick={() => setClientSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-white"
                      title="Limpiar búsqueda"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </div>
                <button type="button"
                  onClick={() => {
                    setBlacklistSearch('');
                    setBlacklistModal(true);
                  }}
                  className="px-4 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 hover:bg-rose-500/20 font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                  title="Ver clientes restringidos y reincorporarlos"
                >
                  <Ban className="w-4 h-4" />
                  <span>Lista Negra</span>
                  <span className="px-1.5 py-0.5 rounded-full text-xs tabular-nums bg-rose-500/20 text-rose-200">
                    {blacklist.length}
                  </span>
                </button>
                <button type="button"
                  onClick={() => {
                    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                    setClientModal({ open: true, data: null });
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Registrar Cliente</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_260px] gap-6 items-start">
              <div className={`rounded-3xl border overflow-hidden ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                <div className="overflow-x-auto">
                  <table className="w-full rounded-lg overflow-x-auto sm:overflow-visible md:overflow-hidden text-left text-xs">
                    <thead className={`border-b-2 ${themeDark ? 'border-slate-700 bg-slate-800' : 'border-slate-300 bg-slate-100'}`}>
                      <tr className="align-middle whitespace-nowrap">
                        <th className={`sticky left-0 z-20 w-12 py-3 px-2 text-center align-middle ${themeDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                          <span className={`block text-xs font-bold leading-tight tracking-wide ${themeDark ? 'text-slate-100' : 'text-slate-800'}`}>#</span>
                          <span className={`mt-0.5 block text-xs font-medium leading-tight tracking-wide ${themeDark ? 'text-slate-400' : 'text-slate-600'}`}>Ítem</span>
                        </th>
                        <th className="py-3 px-3 text-left align-middle">
                          <span className={`block text-xs font-bold leading-tight tracking-wide ${themeDark ? 'text-slate-100' : 'text-slate-800'}`}>Cliente</span>
                          <span className={`mt-0.5 block text-xs font-medium leading-tight tracking-wide ${themeDark ? 'text-slate-400' : 'text-slate-600'}`}>Nombre / Identificación</span>
                        </th>
                        <th className="py-3 px-3 text-left align-middle">
                          <span className={`block text-xs font-bold leading-tight tracking-wide ${themeDark ? 'text-slate-100' : 'text-slate-800'}`}>Contacto</span>
                          <span className={`mt-0.5 block text-xs font-medium leading-tight tracking-wide ${themeDark ? 'text-slate-400' : 'text-slate-600'}`}>Teléfono / Dirección</span>
                        </th>
                        <th className="py-3 px-3 text-left align-middle">
                          <span className={`block text-xs font-bold leading-tight tracking-wide ${themeDark ? 'text-slate-100' : 'text-slate-800'}`}>Registro</span>
                          <span className={`mt-0.5 block text-xs font-medium leading-tight tracking-wide ${themeDark ? 'text-slate-400' : 'text-slate-600'}`}>Fecha de alta</span>
                        </th>
                        <th className="py-3 px-3 text-center align-middle">
                          <span className={`block text-xs font-bold leading-tight tracking-wide ${themeDark ? 'text-slate-100' : 'text-slate-800'}`}>Finanzas</span>
                          <span className={`mt-0.5 block text-xs font-medium leading-tight tracking-wide ${themeDark ? 'text-slate-400' : 'text-slate-600'}`}>Crédito / Deuda</span>
                        </th>
                        <th className="py-3 px-3 text-center align-middle">
                          <span className={`block text-xs font-bold leading-tight tracking-wide ${themeDark ? 'text-slate-100' : 'text-slate-800'}`}>Confianza</span>
                          <span className={`mt-0.5 block text-xs font-medium leading-tight tracking-wide ${themeDark ? 'text-slate-400' : 'text-slate-600'}`}>Nivel automático</span>
                        </th>
                        <th className="py-3 px-3 text-center align-middle">
                          <span className={`block text-xs font-bold leading-tight tracking-wide ${themeDark ? 'text-slate-100' : 'text-slate-800'}`}>Acciones</span>
                          <span className={`mt-0.5 block text-xs font-medium leading-tight tracking-wide ${themeDark ? 'text-slate-400' : 'text-slate-600'}`}>Gestión</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/50">
                      {clientPaging.items.map((client, index) => {
                        const trust = getClientTrust(client);
                        const TrustIcon = trustIcons[trust.level] || Clock;
                        return (
                          <tr key={client.id} className="group hover:bg-slate-800/30 transition-colors">
                            <td className={`sticky left-0 z-10 w-12 py-2.5 px-2 text-center align-middle text-xs font-semibold tabular-nums ${themeDark ? 'bg-slate-900 text-slate-400 group-hover:bg-slate-800' : 'bg-white text-slate-400 group-hover:bg-slate-50'}`}>
                              {clientPaging.from + index}
                            </td>
                            <td className="py-2.5 px-3 align-middle">
                              <div className="font-bold text-slate-200 text-sm leading-tight">{client.name}</div>
                              <div className="mt-0.5 text-xs font-semibold text-emerald-400">{formatDni(client.dni)}</div>
                            </td>
                            <td className="py-2.5 px-3 align-middle">
                              <div className="flex items-center gap-1.5 text-slate-300">
                                <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                                <span>{client.phone ? formatPhone(client.phone) : 'No registrado'}</span>
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400">
                                <MapPin className="w-3 h-3 shrink-0" />
                                <span className="truncate" title={client.address || ''}>
                                  {client.address || 'Sin dirección registrada'}
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 align-middle whitespace-nowrap tabular-nums">
                              <span className="text-slate-300">{formatClientDate(client.createdAt)}</span>
                            </td>
                            <td className="py-2.5 px-3 text-center align-middle">
                              <div className="flex flex-col items-center gap-0.5">
                                <span className="text-xs text-slate-400">
                                  {client.stats?.totalLoansCount || 0} financiamiento(s)
                                </span>
                                <span className={`text-xs font-bold tabular-nums ${client.stats?.activeDebt > 0 ? 'text-amber-400' : 'text-slate-300'}`}>
                                  ${(Number(client.stats?.activeDebt) || 0).toFixed(2)} deuda
                                </span>
                                <span className={`text-xs ${client.stats?.overdueDebt > 0 ? 'text-rose-400 font-semibold' : 'text-slate-400'}`}>
                                  {client.stats?.overdueDebt > 0
                                    ? `$${Number(client.stats.overdueDebt).toFixed(2)} vencido`
                                    : `${client.stats?.paidRatio ?? 100}% cumplimiento`}
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-center align-middle">
                              <div className="flex flex-col items-center gap-1">
                                <span
                                  title={trust.description}
                                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border ${trustBadgeStyles[trust.level] || trustBadgeStyles.medio}`}
                                >
                                  <TrustIcon className="w-3 h-3" />
                                  {trust.label}
                                </span>
                                <span className="text-center text-xs leading-tight text-slate-400" title={trust.reason}>
                                  {trust.reason}
                                </span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-center align-middle">
                              <div className="inline-flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setViewHistoryClient(client)}
                                  title="Ver récord crediticio"
                                  className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-emerald-400 hover:text-emerald-400 hover:bg-slate-800 transition-colors"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                                    setClientModal({ open: true, data: client });
                                  }}
                                  title="Editar cliente"
                                  className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteClient(client)}
                                  title="Eliminar cliente"
                                  className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-rose-400 hover:text-white hover:bg-slate-800 transition-colors"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {filteredClients.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-10 px-4 text-center">
                            <div className={`text-xs font-semibold ${themeDark ? 'text-slate-300' : 'text-slate-700'}`}>
                              {searchTerm ? 'No hay clientes que coincidan con la búsqueda.' : 'No hay clientes registrados todavía.'}
                            </div>
                            <div className="mt-1 text-xs text-slate-400">
                              Registra un cliente para comenzar a construir su historial crediticio.
                            </div>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <PaginationControls paging={clientPaging} label="clientes" themeDark={themeDark} />
              </div>

              <aside className="space-y-3">
                <div className="flex items-center gap-2 px-1">
                  <PieChart className="w-4 h-4 text-emerald-400" />
                  <h3 className={`text-xs font-bold uppercase tracking-wide ${themeDark ? 'text-white' : 'text-slate-800'}`}>Resumen de clientes</h3>
                </div>

                <div className={`rounded-2xl border p-4 ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Total registrados</p>
                    <span className="p-1.5 rounded-lg bg-sky-500/10 text-sky-400">
                      <Users className="w-4 h-4" />
                    </span>
                  </div>
                  <p className={`mt-2 text-2xl font-bold leading-none tabular-nums ${themeDark ? 'text-white' : 'text-slate-900'}`}>
                    {(clients || []).length}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">Clientes en el sistema</p>
                </div>

                <div className={`rounded-2xl border p-4 ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{trustConfig.levels.alto.label}</p>
                    <span className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400">
                      <CheckCircle className="w-4 h-4" />
                    </span>
                  </div>
                  <p className={`mt-2 text-2xl font-bold leading-none tabular-nums ${themeDark ? 'text-white' : 'text-slate-900'}`}>
                    {trustCounts.alto || 0}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">Pagos al día o en cronograma</p>
                </div>

                <div className={`rounded-2xl border p-4 ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{trustConfig.levels.medio.label}</p>
                    <span className="p-1.5 rounded-lg bg-blue-500/10 text-blue-400">
                      <Clock className="w-4 h-4" />
                    </span>
                  </div>
                  <p className={`mt-2 text-2xl font-bold leading-none tabular-nums ${themeDark ? 'text-white' : 'text-slate-900'}`}>
                    {trustCounts.medio || 0}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">Retrasos menores con cuotas canceladas</p>
                </div>

                <div className={`rounded-2xl border p-4 ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{trustConfig.levels.riesgoso.label}</p>
                    <span className="p-1.5 rounded-lg bg-rose-500/10 text-rose-400">
                      <AlertTriangle className="w-4 h-4" />
                    </span>
                  </div>
                  <p className={`mt-2 text-2xl font-bold leading-none tabular-nums ${themeDark ? 'text-white' : 'text-slate-900'}`}>
                    {trustCounts.riesgoso || 0}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">Cuotas vencidas o retrasos mayores</p>
                </div>

                <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-3">
                  <p className="text-xs leading-relaxed text-emerald-400/90">
                    El nivel de confianza se calcula automáticamente según las fechas de pago y los umbrales globales definidos por el administrador.
                  </p>
                </div>
              </aside>
            </div>
          </div>
          );
        })()}

        {/* ============================================================== */}
        {/* TAB 5: CATÁLOGO DE PRODUCTOS / COSTOS & MARGEN                */}
        {/* ============================================================== */}
        {activeTab === 'products' && (() => {
          // Productos visibles en la tabla principal: con stock o de efectivo.
          // El efectivo no usa inventario y debe poder administrarse aunque su
          // stock sea 0; su disponibilidad depende sólo del switch Activo/Inactivo.
          const availableProducts = products.filter(p =>
            isCashProduct(p) || (Number(p.stock) || 0) > 0
          );
          const searchTerm = debouncedProductSearch.trim().toLowerCase();
          const searchedProducts = searchTerm
            ? availableProducts.filter(p =>
                (p.name || '').toLowerCase().includes(searchTerm) ||
                (p.category || '').toLowerCase().includes(searchTerm)
              )
            : availableProducts;

          const sortedProducts = [...searchedProducts].sort((a, b) => {
            const dir = productSort.dir === 'asc' ? 1 : -1;
            let av;
            let bv;
            switch (productSort.field) {
              case 'costPrice':
                av = Number(a.costPrice) || 0;
                bv = Number(b.costPrice) || 0;
                break;
              case 'salePrice':
                av = a.manualSalePrice ? (Number(a.salePrice) || 0) : getAutoSalePrice(a);
                bv = b.manualSalePrice ? (Number(b.salePrice) || 0) : getAutoSalePrice(b);
                break;
              case 'profitMarginPercent':
                av = getProductMargin(a);
                bv = getProductMargin(b);
                break;
              case 'stock':
                av = Number(a.stock) || 0;
                bv = Number(b.stock) || 0;
                break;
              case 'name':
              default:
                av = (a.name || '').toLowerCase();
                bv = (b.name || '').toLowerCase();
                break;
            }
            if (av < bv) return -1 * dir;
            if (av > bv) return 1 * dir;
            return 0;
          });
          const productPaging = productPagingController.slice(sortedProducts);

          const stockUnits = availableProducts.reduce((sum, p) => sum + (Number(p.stock) || 0), 0);
          const totalInvestment = availableProducts.reduce(
            (sum, p) => sum + (Number(p.costPrice) || 0) * (Number(p.stock) || 0),
            0
          );
          const estimatedProfit = availableProducts.reduce((sum, p) => {
            const cost = Number(p.costPrice) || 0;
            const price = p.manualSalePrice ? (Number(p.salePrice) || 0) : getAutoSalePrice(p);
            return sum + (price - cost) * (Number(p.stock) || 0);
          }, 0);
          const financedCount = (loans || []).filter(l => l.type === 'producto' && l.productId).length;

          const sortIcon = (field) => (
            <ChevronDown
              className={`w-3 h-3 shrink-0 transition-all ${
                productSort.field === field ? 'opacity-100 text-emerald-400' : 'opacity-40'
              } ${productSort.field === field && productSort.dir === 'asc' ? 'rotate-180' : ''}`}
            />
          );

          return (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-bold text-slate-200 tracking-tight">Productos</h2>
                <p className="text-slate-400 text-xs">
                  Cálculo automático del margen de ganancia por producto y fijación de precios financiados.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Buscar producto o categoría..."
                    className={`w-full sm:w-60 pl-8 pr-7 py-1.5 border rounded-lg text-xs placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${themeDark ? 'bg-slate-800/60 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                  />
                  {productSearch ? (
                    <button
                      type="button"
                      onClick={() => setProductSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-white"
                      title="Limpiar búsqueda"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </div>
                <button type="button"
                  onClick={() => {
                    if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                    setProductModal({ open: true, data: null });
                  }}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold text-xs flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Registro de producto</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_260px] gap-4 items-start">
              <div className={`rounded-2xl border overflow-hidden ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                <div className="overflow-x-auto">
                <table className="w-full table-fixed text-left text-xs">
                  <thead className={`border-b ${settingsTableTheadCls}`}>
                    <tr className="align-middle">
                      <th className={`sticky left-0 z-20 w-[4%] px-1 py-2 text-center sm:px-2 ${themeDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                        <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">#</span>
                      </th>
                      <th className="w-[23%] px-1 py-2 text-left sm:px-2">
                        <button type="button" onClick={() => toggleProductSort('name')} className="inline-flex items-center gap-1 text-left" title="Ordenar por nombre (A-Z)">
                          <span className={`text-[10px] font-bold uppercase tracking-wide ${themeDark ? 'text-slate-200' : 'text-slate-700'}`}>Equipo</span>
                          {sortIcon('name')}
                        </button>
                      </th>
                      <th className="w-[9%] px-1 py-2 text-right sm:px-2">
                        <button type="button" onClick={() => toggleProductSort('costPrice')} className="inline-flex items-center justify-end gap-1" title="Ordenar por costo">
                          <span className={`text-[10px] font-bold uppercase tracking-wide ${themeDark ? 'text-slate-200' : 'text-slate-700'}`}>Costo</span>
                          {sortIcon('costPrice')}
                        </button>
                      </th>
                      <th className="w-[19%] px-1 py-2 text-left sm:px-2">
                        <span className={`text-[10px] font-bold uppercase tracking-wide ${themeDark ? 'text-slate-200' : 'text-slate-700'}`}>Cuotas</span>
                      </th>
                      <th className="w-[14%] px-1 py-2 text-center sm:px-2">
                        <span className={`text-[10px] font-bold uppercase tracking-wide ${themeDark ? 'text-slate-200' : 'text-slate-700'}`}>Fecha de pago</span>
                      </th>
                      <th className="w-[9%] px-1 py-2 text-center sm:px-2">
                        <button type="button" onClick={() => toggleProductSort('stock')} className="inline-flex items-center justify-center gap-1" title="Ordenar por stock">
                          <span className={`text-[10px] font-bold uppercase tracking-wide ${themeDark ? 'text-slate-200' : 'text-slate-700'}`}>Stock</span>
                          {sortIcon('stock')}
                        </button>
                      </th>
                      <th className="w-[11%] px-1 py-2 text-center sm:px-2">
                        <span className={`text-[10px] font-bold uppercase tracking-wide ${themeDark ? 'text-slate-200' : 'text-slate-700'}`}>Estado</span>
                      </th>
                      <th className="w-[11%] px-1 py-2 text-right sm:px-2">
                        <span className={`text-[10px] font-bold uppercase tracking-wide ${themeDark ? 'text-slate-200' : 'text-slate-700'}`}>Acciones</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${themeDark ? 'divide-slate-800/60' : 'divide-slate-200'}`}>
                    {loading && products.length === 0
                      ? Array.from({ length: 5 }).map((_, skeletonIndex) => (
                          <tr key={`product-skeleton-${skeletonIndex}`} className="animate-pulse">
                            <td className={`sticky left-0 z-10 w-[4%] px-2 py-2 ${themeDark ? 'bg-slate-900' : 'bg-white'}`}>
                              <div className={`h-3 w-4 rounded ${themeDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
                            </td>
                            <td className="px-2 py-2"><div className={`h-3 w-40 rounded ${themeDark ? 'bg-slate-800' : 'bg-slate-200'}`} /></td>
                            <td className="px-2 py-2"><div className={`ml-auto h-3 w-16 rounded ${themeDark ? 'bg-slate-800' : 'bg-slate-200'}`} /></td>
                            <td className="px-2 py-2"><div className={`h-3 w-32 rounded ${themeDark ? 'bg-slate-800' : 'bg-slate-200'}`} /></td>
                            <td className="px-2 py-2"><div className={`mx-auto h-3 w-24 rounded ${themeDark ? 'bg-slate-800' : 'bg-slate-200'}`} /></td>
                            <td className="px-2 py-2"><div className={`mx-auto h-3 w-12 rounded ${themeDark ? 'bg-slate-800' : 'bg-slate-200'}`} /></td>
                            <td className="px-2 py-2"><div className={`mx-auto h-4 w-16 rounded ${themeDark ? 'bg-slate-800' : 'bg-slate-200'}`} /></td>
                            <td className="px-2 py-2"><div className={`ml-auto h-4 w-12 rounded ${themeDark ? 'bg-slate-800' : 'bg-slate-200'}`} /></td>
                          </tr>
                        ))
                      : productPaging.items.map((prod, index) => {
                          const cash = isCashProduct(prod);
                          const active = prod.isActive !== false;
                          const activePlans = getProductInstallmentPlans(prod);
                          const visiblePlans = activePlans.slice(0, 3);
                          const hiddenPlans = activePlans.length - visiblePlans.length;
                          const stock = Number(prod.stock) || 0;
                          const paymentSchedule = productPaymentScheduleSummary(prod);
                          return (
                            <tr key={prod.id} className={`group transition-colors ${themeDark ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}`}>
                              <td className={`sticky left-0 z-10 w-[4%] px-1 py-1.5 text-center text-[11px] font-semibold tabular-nums sm:px-2 ${themeDark ? 'bg-slate-900 text-slate-500 group-hover:bg-slate-800' : 'bg-white text-slate-400 group-hover:bg-slate-50'}`}>
                                {productPaging.from + index}
                              </td>
                              <td className="min-w-0 px-1 py-1.5 sm:px-2">
                                <div className={`truncate text-xs font-semibold leading-tight ${themeDark ? 'text-slate-100' : 'text-slate-900'}`} title={prod.name}>
                                  {prod.name}
                                </div>
                                <div className="truncate text-[10px] leading-tight text-slate-500" title={prod.category || ''}>
                                  {prod.category || (cash ? 'Dinero en efectivo' : 'Sin categoría')}
                                </div>
                              </td>
                              <td className={`px-1 py-1.5 text-right text-[10px] font-semibold tabular-nums break-all sm:px-2 sm:text-[11px] ${themeDark ? 'text-slate-200' : 'text-slate-800'}`}>
                                {fmtUsd(prod.costPrice)}
                              </td>
                              <td className="min-w-0 px-1 py-1.5 sm:px-2">
                                {activePlans.length === 0 ? (
                                  <span className={`text-[10px] italic ${themeDark ? 'text-slate-500' : 'text-slate-400'}`}>
                                    Sin planes
                                  </span>
                                ) : (
                                  <div
                                    className="flex min-w-0 flex-wrap items-center gap-1"
                                    title={activePlans.map((plan) => `${plan.cuotas}c ${plan.rate}% · ${fmtUsd(plan.finalPrice)}`).join(' | ')}
                                  >
                                    {visiblePlans.map(({ cuotas, rate, finalPrice }) => (
                                      <span
                                        key={cuotas}
                                        className={`inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                                          themeDark ? 'border-slate-700/70 bg-slate-800/50 text-slate-300' : 'border-slate-200 bg-slate-50 text-slate-700'
                                        }`}
                                      >
                                        <span className="min-w-0 break-words">{cuotas}c · {rate}%</span>
                                        <span className="text-emerald-400">{fmtUsd(finalPrice)}</span>
                                      </span>
                                    ))}
                                    {hiddenPlans > 0 && (
                                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${themeDark ? 'bg-slate-700/60 text-slate-300' : 'bg-slate-200 text-slate-700'}`}>
                                        +{hiddenPlans}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="px-1 py-1.5 text-center sm:px-2">
                                {paymentSchedule ? (
                                  <div className="min-w-0">
                                    <div className={`truncate text-[11px] font-semibold leading-tight ${themeDark ? 'text-slate-200' : 'text-slate-800'}`}>
                                      {paymentSchedule.label}
                                    </div>
                                    <div className="truncate text-[10px] leading-tight text-slate-500" title={paymentSchedule.detail}>
                                      {paymentSchedule.detail}
                                    </div>
                                  </div>
                                ) : (
                                  <span className={`text-[10px] italic ${themeDark ? 'text-slate-500' : 'text-slate-400'}`}>
                                    Sin definir
                                  </span>
                                )}
                              </td>
                              <td className="px-1 py-1.5 text-center sm:px-2">
                                {cash ? (
                                  <span className="inline-flex min-w-0 items-center justify-center break-words rounded-full bg-sky-500/10 px-1.5 py-0.5 text-center text-[10px] font-bold text-sky-400">
                                    Sin inventario
                                  </span>
                                ) : (
                                  <span className={`inline-flex min-w-0 items-center justify-center break-words rounded-full px-1.5 py-0.5 text-center text-[10px] font-bold tabular-nums ${stock > 0 ? 'bg-emerald-500/10 text-emerald-400' : 'bg-rose-500/10 text-rose-400'}`}>
                                    {stock} disp.
                                  </span>
                                )}
                              </td>
                              <td className="px-1 py-1.5 text-center sm:px-2">
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={active}
                                  aria-label={`${active ? 'Desactivar' : 'Activar'} ${prod.name}`}
                                  title={active ? 'Desactivar producto' : 'Activar producto'}
                                  onClick={() => handleToggleProductActive(prod)}
                                  className={`inline-flex max-w-full flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-0.5 text-[10px] font-bold transition-colors sm:flex-row sm:rounded-full ${
                                    active
                                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                                      : themeDark
                                        ? 'border-slate-600 bg-slate-800 text-slate-400'
                                        : 'border-slate-300 bg-slate-100 text-slate-500'
                                  }`}
                                >
                                  <span className={`relative h-3 w-6 shrink-0 rounded-full transition-colors ${active ? 'bg-emerald-500' : themeDark ? 'bg-slate-600' : 'bg-slate-300'}`}>
                                    <span className={`absolute top-0.5 h-2 w-2 rounded-full bg-white transition-all ${active ? 'left-[13px]' : 'left-0.5'}`} />
                                  </span>
                                  <span className="min-w-0 break-words text-center leading-tight">{active ? 'Activo' : 'Inactivo'}</span>
                                </button>
                              </td>
                              <td className="px-1 py-1.5 sm:px-2">
                                <div className="flex flex-col items-end justify-end gap-0.5 sm:flex-row sm:items-center">
                                  <button type="button"
                                    onClick={() => {
                                      if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                                      setProductModal({ open: true, data: prod });
                                    }}
                                    title="Editar producto"
                                    aria-label={`Editar ${prod.name}`}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-emerald-500/10 hover:text-emerald-400"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button type="button"
                                    onClick={() => {
                                      if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                                      const handleDelete = async () => {
                                        const res = await fetch(`/api/products?id=${prod.id}`, {
                                          method: 'DELETE',
                                          headers: {
                                            'Content-Type': 'application/json',
                                            'x-user-id': currentUser.id
                                          }
                                        });
                                        const d = await res.json();
                                        if (d.success) {
                                          notify(d.message);
                                          fetchAllData();
                                          setProductModal({ open: false, data: null });
                                        } else {
                                          notify(d.error || 'Error al eliminar producto', 'error');
                                        }
                                      };
                                      if (confirm('¿Estás seguro de eliminar este producto?')) {
                                        handleDelete();
                                      }
                                    }}
                                    title="Eliminar producto"
                                    aria-label={`Eliminar ${prod.name}`}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-rose-400 transition-colors hover:bg-rose-500/10 hover:text-rose-300"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    {!loading && sortedProducts.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center">
                          <div className={`mx-auto flex h-9 w-9 items-center justify-center rounded-xl ${themeDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'}`}>
                            <ShoppingBag className="w-4 h-4" />
                          </div>
                          <p className={`mt-2 text-xs font-semibold ${themeDark ? 'text-slate-200' : 'text-slate-800'}`}>
                            {searchTerm ? 'No hay productos que coincidan con la búsqueda.' : 'No hay productos para mostrar.'}
                          </p>
                          <p className="mt-1 text-[11px] text-slate-400">
                            {searchTerm ? 'Prueba con otro nombre o categoría.' : 'Registra un producto con stock o configura dinero en efectivo.'}
                          </p>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                </div>
                <PaginationControls paging={productPaging} label="productos" themeDark={themeDark} />
              </div>

              <aside className="space-y-3">
                <div className="flex items-center gap-2 px-1">
                  <PieChart className="w-4 h-4 text-emerald-400" />
                  <h3 className={`text-xs font-bold uppercase tracking-wide ${themeDark ? 'text-white' : 'text-slate-800'}`}>Resumen de inventario</h3>
                </div>

                <div className={`rounded-2xl border p-4 ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Productos en stock</p>
                    <span className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400">
                      <Smartphone className="w-4 h-4" />
                    </span>
                  </div>
                  <p className={`mt-2 text-2xl font-bold leading-none tabular-nums ${themeDark ? 'text-white' : 'text-slate-900'}`}>
                    {availableProducts.length}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">{stockUnits} unidades disponibles</p>
                </div>

                <div className={`rounded-2xl border p-4 ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Inversión total</p>
                    <span className="p-1.5 rounded-lg bg-sky-500/10 text-sky-400">
                      <DollarSign className="w-4 h-4" />
                    </span>
                  </div>
                  <p className={`mt-2 text-2xl font-bold leading-none tabular-nums ${themeDark ? 'text-white' : 'text-slate-900'}`}>
                    ${totalInvestment.toFixed(2)}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">Costo total del inventario</p>
                </div>

                <div className={`rounded-2xl border p-4 ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Ganancia estimada</p>
                    <span className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400">
                      <TrendingUp className="w-4 h-4" />
                    </span>
                  </div>
                  <p className={`mt-2 text-2xl font-bold leading-none tabular-nums ${estimatedProfit > 0 ? 'text-emerald-400' : estimatedProfit < 0 ? 'text-rose-400' : themeDark ? 'text-white' : 'text-slate-900'}`}>
                    ${estimatedProfit.toFixed(2)}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">Proyección post-venta del stock</p>
                </div>

                <div className={`rounded-2xl border p-4 ${themeDark ? 'bg-slate-900/60 border-slate-800' : 'bg-white border-slate-200'}`}>
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Financiados</p>
                    <span className="p-1.5 rounded-lg bg-indigo-500/10 text-indigo-400">
                      <CreditCard className="w-4 h-4" />
                    </span>
                  </div>
                  <p className={`mt-2 text-2xl font-bold leading-none tabular-nums ${themeDark ? 'text-white' : 'text-slate-900'}`}>
                    {financedCount}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">Operaciones de financiamiento</p>
                </div>

                <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-3">
                  <p className="text-xs leading-relaxed text-emerald-400/90">
                    Los productos financiados o con stock agotado se retiran automáticamente de la tabla principal.
                  </p>
                </div>
              </aside>
            </div>
          </div>
          );
        })()}

        {/* ============================================================== */}
        {/* TAB 6: COMERCIO ELECTRÓNICO & OCR IA COMPROBANTES             */}
        {/* ============================================================== */}
        {activeTab === 'ecommerce' && (() => {
          // Filtrado de transacciones para la tabla
          const filteredTxs = (ecommerceData.transactions || []).filter(tx => {
            if (tx?.metadata?.channel === 'physical' || tx?.metadata?.channel === 'change' || tx?.metadata?.channel === CAPITAL_P2P_CHANNEL || tx?.ocrProvider === 'Fisico') return false;
            const matchesType = txTypeFilter === 'todos' ? true : tx.type === txTypeFilter;
            const txDate = String(tx.date || (tx.createdAt || '').slice(0, 10)).slice(0, 10);
            if (txStartDate && (!txDate || txDate < txStartDate)) return false;
            if (txEndDate && (!txDate || txDate > txEndDate)) return false;
            const searchLower = debouncedTxSearch.toLowerCase().trim();
            if (!searchLower) return matchesType;
            const refMatch = (tx.reference || '').toLowerCase().includes(searchLower);
            const origMatch = (tx.bankOrigin || tx.bank || '').toLowerCase().includes(searchLower);
            const destMatch = (tx.bankDestination || '').toLowerCase().includes(searchLower);
            const dateMatch = (tx.date || '').toLowerCase().includes(searchLower);
            // Búsqueda dual por montos: compara la consulta numérica contra el monto en Bs y en USD
            const digits = searchLower.replace(/\D/g, '');
            const bsStr = String(Number(tx.amountBs) || Number(tx.amount) || 0);
            const usdStr = String(Number(tx.amountUSD) || Number(tx.amount) || 0);
            const amountMatch = digits !== '' && (
              bsStr.replace(/\D/g, '').includes(digits) ||
              usdStr.replace(/\D/g, '').includes(digits)
            );
            return matchesType && (refMatch || origMatch || destMatch || dateMatch || amountMatch);
          });

          // Ordenamiento de columnas
          const sortedTxs = [...filteredTxs].sort((a, b) => {
            let valA, valB;
            if (txSortField === 'date') {
              valA = a.date || (a.createdAt || '').slice(0, 10);
              valB = b.date || (b.createdAt || '').slice(0, 10);
            } else if (txSortField === 'amountBs') {
              valA = Number(a.amountBs) || 0;
              valB = Number(b.amountBs) || 0;
            } else if (txSortField === 'amountUSD') {
              valA = Number(a.amountUSD) || Number(a.amount) || 0;
              valB = Number(b.amountUSD) || Number(b.amount) || 0;
            } else if (txSortField === 'reference') {
              valA = (a.reference || '').toLowerCase();
              valB = (b.reference || '').toLowerCase();
            } else if (txSortField === 'bankOrigin') {
              valA = (a.bankOrigin || a.bank || '').toLowerCase();
              valB = (b.bankOrigin || b.bank || '').toLowerCase();
            } else {
              // 'createdAt' o cronológico por defecto
              valA = a.createdAt || a.id || '';
              valB = b.createdAt || b.id || '';
            }
            if (valA < valB) return txSortDir === 'asc' ? -1 : 1;
            if (valA > valB) return txSortDir === 'asc' ? 1 : -1;
            return 0;
          });
          const txPaging = txPagingController.slice(sortedTxs);

          const toggleSort = (field) => {
            if (txSortField === field) {
              setTxSortDir(prev => prev === 'asc' ? 'desc' : 'asc');
            } else {
              setTxSortField(field);
              setTxSortDir('asc');
            }
          };

          // Módulo de Cálculos (Filtros: Día, Semana, Mes, Año)
          const calcWeekRange = calcPeriod === 'week' ? getIsoWeekRange(calcDate) : null;
          const calcTransactions = (ecommerceData.transactions || []).filter(tx => {
            const txDate = tx.date || (tx.createdAt ? tx.createdAt.slice(0, 10) : '');
            if (!txDate) return false;
            if (calcPeriod === 'day') return txDate === calcDate;
            if (calcPeriod === 'week') return !!calcWeekRange && txDate >= calcWeekRange.start && txDate <= calcWeekRange.end;
            if (calcPeriod === 'month') return txDate.startsWith(calcDate);
            if (calcPeriod === 'year') return txDate.startsWith(calcDate);
            return true;
          });
          const isPhysicalTx = (tx) => tx?.metadata?.channel === 'physical' || tx?.ocrProvider === 'Fisico';
          const isChangeTx = (tx) => tx?.metadata?.channel === 'change';
          const isCapitalP2pTx = (tx) => tx?.metadata?.channel === CAPITAL_P2P_CHANNEL;
          // El P2P excluye movimientos físicos legados, registros de cambio y capital.
          const calcEcomTransactions = calcTransactions.filter(tx => !isPhysicalTx(tx) && !isChangeTx(tx) && !isCapitalP2pTx(tx));
          const calcChangeTransactions = calcTransactions.filter(isChangeTx);

          const calcComprasBs = calcEcomTransactions
            .filter(t => t.type === 'compra')
            .reduce((sum, t) => sum + (Number(t.amountBs) || 0), 0);
          const calcVentasBs = calcEcomTransactions
            .filter(t => t.type === 'venta')
            .reduce((sum, t) => sum + (Number(t.amountBs) || 0), 0);
          const calcComprasUSD = calcEcomTransactions
            .filter(t => t.type === 'compra')
            .reduce((sum, t) => sum + (Number(t.amountUSD) || Number(t.amount) || 0), 0);
          const calcVentasUSD = calcEcomTransactions
            .filter(t => t.type === 'venta')
            .reduce((sum, t) => sum + (Number(t.amountUSD) || Number(t.amount) || 0), 0);

          // Tasa BCV por día: se usa la guardada en cada transacción (snapshot
          // del momento del registro) y, si falta, la tasa BCV histórica de ese
          // mismo día.
          const bcvRateByDay = new Map();
          for (const rateRow of (ecommerceData.exchangeRates || [])) {
            if (String(rateRow?.source || '').toLowerCase() !== 'bcv') continue;
            const rateValue = Number(rateRow?.rate);
            const day = String(rateRow?.fetchedAt || rateRow?.createdAt || '').slice(0, 10);
            if (!(rateValue > 0) || !day) continue;
            const previous = bcvRateByDay.get(day);
            const stamp = new Date(rateRow?.fetchedAt || rateRow?.createdAt || 0).getTime();
            if (!previous || stamp >= previous.stamp) bcvRateByDay.set(day, { rate: rateValue, stamp });
          }
          const resolveTxBcvRate = (tx) => {
            const stored = Number(tx?.bcvRate);
            if (stored > 0) return stored;
            const day = String(tx?.date || (tx?.createdAt || '').slice(0, 10)).slice(0, 10);
            const historical = bcvRateByDay.get(day);
            if (historical?.rate > 0) return historical.rate;
            return Number(dolarRates?.oficial) || 0;
          };

          // Equivalente USD de los KPIs "Compras en Bs" y "Ventas en Bs".
          // Se convierte CADA fila con la tasa BCV de su propia fecha
          // (monto_bs / tasa_bcv_fecha_registro) y luego se suman los
          // resultados. Nunca se divide el total acumulado en Bs entre una
          // tasa actual o promedio.
          const bsToUsdAtTransactionDate = (tx) => {
            const amountBs = Number(tx.amountBs) || 0;
            const rate = resolveTxBcvRate(tx);
            if (!(amountBs > 0) || !(rate > 0)) return 0;
            return amountBs / rate;
          };
          const calcComprasBsUSD = Number(calcEcomTransactions
            .filter(t => t.type === 'compra')
            .reduce((sum, t) => sum + bsToUsdAtTransactionDate(t), 0)
            .toFixed(2));
          const calcVentasBsUSD = Number(calcEcomTransactions
            .filter(t => t.type === 'venta')
            .reduce((sum, t) => sum + bsToUsdAtTransactionDate(t), 0)
            .toFixed(2));

          // GANANCIA P2P: variación del capital P2P (compras − ventas). Si se
          // vende más USDT del que se compra, el capital baja y la ganancia es
          // negativa, aunque el flujo de ventas sea mayor. Solo operaciones
          // P2P (excluye físicas, cambios y capital registrado).
          const calcGananciasUSD = Number((calcComprasUSD - calcVentasUSD).toFixed(2));
          // Monto en Bs: cada transacción se convierte con la tasa BCV de su
          // propio día (compra suma, venta resta).
          const calcGananciasBs = Number(calcEcomTransactions.reduce((sum, tx) => {
            if (tx.type !== 'compra' && tx.type !== 'venta') return sum;
            const usd = Number(tx.amountUSD) || Number(tx.amount) || 0;
            const signed = tx.type === 'compra' ? usd : -usd;
            return sum + signed * resolveTxBcvRate(tx);
          }, 0).toFixed(2));

          // Ganancia Cambios: suma de la ganancia neta de cada cambio activo
          // (monto de cambio × porcentaje / 100).
          const changeProfitUsd = (t) => {
            const fallback = (Number(t.amountUSD) || 0) * (Number(t.metadata?.percentage) || 0) / 100;
            const profit = Number(t.metadata?.profitUsd);
            return Number.isFinite(profit) ? profit : Number(fallback.toFixed(2));
          };
          const calcCambiosUSD = Number(calcChangeTransactions.reduce((sum, t) => {
            return sum + changeProfitUsd(t);
          }, 0).toFixed(2));

          // Ganancia P2P + Cambios: suma de la ganancia P2P (ventas − compras)
          // y la ganancia por cambios, ambas en USD.
          const calcGananciaP2PCambiosUSD = calcGananciasUSD + calcCambiosUSD;

          // CAPITAL P2P = capital registrado (histórico) + ganancia acumulada
          // histórica de "Ganancia P2P + Cambios". No depende del filtro de
          // período (Día/Semana/Mes/Año): el KPI debe verse igual en todos.
          const allEcommerceTxs = ecommerceData.transactions || [];
          const capitalizeTx = (tx) => {
            const usd = Number(tx.amountUSD) || Number(tx.amount) || 0;
            if (tx.type === 'compra') return usd;
            if (tx.type === 'venta') return -usd;
            return 0;
          };
          const allP2pTxs = allEcommerceTxs
            .filter(tx => !isPhysicalTx(tx) && !isChangeTx(tx) && !isCapitalP2pTx(tx));
          const calcCapitalP2PRegisteredUSD = Number(allEcommerceTxs
            .filter(tx => isCapitalP2pTx(tx))
            .reduce((sum, t) => sum + (Number(t.amountUSD) || Number(t.amount) || 0), 0)
            .toFixed(2));
          const allGananciasP2PUSD = Number(allP2pTxs
            .reduce((sum, tx) => sum + capitalizeTx(tx), 0)
            .toFixed(2));
          const allCambiosUSD = Number(allEcommerceTxs
            .filter(isChangeTx)
            .reduce((sum, t) => sum + changeProfitUsd(t), 0)
            .toFixed(2));
          const calcCapitalP2PUSD = Number((calcCapitalP2PRegisteredUSD + allGananciasP2PUSD + allCambiosUSD).toFixed(2));

          return (
            <div className="space-y-8">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-slate-200 tracking-tight">Comercio Electrónico & OCR IA</h2>
                  <p className="text-slate-400 text-xs">
                    Conversión automática de comprobantes Bs a USD con tasa BCV oficial y registro de bancos emisor y receptor.
                  </p>
                </div>
                {dolarRates?.oficial && (
                  <div className="flex items-center gap-2 bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-1.5 rounded-2xl text-xs">
                    <span className="text-emerald-400 font-bold">Tasa BCV Activa:</span>
                    <span className="text-slate-200 font-mono font-extrabold">{dolarRates.oficial.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} Bs/USD</span>
                  </div>
                )}
              </div>

              {/* Módulo de Cálculos Financieros (Día, Semana, Mes, Año) */}
              <div className={`p-6 rounded-3xl border ${themeDark ? 'bg-slate-900/80 border-slate-800' : 'bg-white border-slate-200'}`}>
                <div className="flex flex-col items-stretch gap-4 mb-6 md:flex-row md:items-center md:justify-between">
                  <div>
                    <h3 className="font-bold text-lg text-slate-200 flex items-center gap-2">
                      <PieChart className="w-5 h-5 text-emerald-400" />
                      Resumen Financiero
                    </h3>
                  </div>

                  <div className="flex flex-wrap items-center justify-start gap-2 md:flex-nowrap md:justify-end">
                    {/* Botones de filtro: Día, Semana, Mes, Año */}
                    <div className="flex shrink-0 bg-slate-800 p-1 rounded-2xl border border-slate-700">
                      <button
                        type="button"
                        onClick={() => {
                          setCalcPeriod('day');
                          setCalcDate(todayLocalIso());
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${calcPeriod === 'day' ? 'bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
                          }`}
                      >
                        Día
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCalcPeriod('week');
                          setCalcDate(getIsoWeekKey(new Date()));
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${calcPeriod === 'week' ? 'bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
                          }`}
                      >
                        Semana
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCalcPeriod('month');
                          setCalcDate(todayLocalIso().slice(0, 7));
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${calcPeriod === 'month' ? 'bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
                          }`}
                      >
                        Mes
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCalcPeriod('year');
                          setCalcDate(new Date().getFullYear().toString());
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${calcPeriod === 'year' ? 'bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400 hover:text-white'
                          }`}
                      >
                        Año
                      </button>
                    </div>

                    {/* Selector de Fecha dinámica según el período */}
                    {calcPeriod === 'day' && (
                      <input
                        type="date"
                        aria-label="Fecha del período (día)"
                        value={calcDate}
                        onChange={(e) => setCalcDate(e.target.value)}
                        className="min-w-0 flex-1 px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2"
                      />
                    )}
                    {calcPeriod === 'week' && (
                      <input
                        type="week"
                        aria-label="Semana del período"
                        value={calcDate}
                        onChange={(e) => setCalcDate(e.target.value)}
                        className="min-w-0 flex-1 px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2"
                      />
                    )}
                    {calcPeriod === 'month' && (
                      <input
                        type="month"
                        aria-label="Mes del período"
                        value={calcDate}
                        onChange={(e) => setCalcDate(e.target.value)}
                        className="min-w-0 flex-1 px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2"
                      />
                    )}
                    {calcPeriod === 'year' && (
                      <input
                        type="number"
                        aria-label="Año del período"
                        min="2020"
                        max="2035"
                        value={calcDate}
                        onChange={(e) => setCalcDate(e.target.value)}
                        className="w-24 px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white font-mono focus:outline-none focus:ring-2"
                      />
                    )}
                  </div>
                </div>

                {/* Tarjetas de Resumen en Bs y USD */}
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-5">
                  {/* Compras */}
                  <div className="p-5 rounded-2xl bg-slate-800/50 border border-slate-700/60">
                    <div className="flex items-center justify-between text-rose-400 font-semibold text-xs uppercase tracking-wide mb-2">
                      <span>Total Compras (Egresos)</span>
                      <ArrowDownRight className="w-4 h-4" />
                    </div>
                    <div className="space-y-1">
                      <div className="text-2xl font-extrabold text-slate-200">
                        {calcComprasBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-sm font-semibold text-rose-400">Bs</span>
                      </div>
                      <div className="text-sm font-bold text-slate-400">
                        ${calcComprasBsUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} <span className="text-xs font-normal text-slate-400">USD</span>
                      </div>
                    </div>
                  </div>

                  {/* Ventas */}
                  <div className="p-5 rounded-2xl bg-slate-800/50 border border-slate-700/60">
                    <div className="flex items-center justify-between text-emerald-400 font-semibold text-xs uppercase tracking-wide mb-2">
                      <span>Total Ventas (Ingresos)</span>
                      <ArrowUpRight className="w-4 h-4" />
                    </div>
                    <div className="space-y-1">
                      <div className="text-2xl font-extrabold text-slate-200">
                        {calcVentasBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-sm font-semibold text-emerald-400">Bs</span>
                      </div>
                      <div className="text-sm font-bold text-slate-400">
                        ${calcVentasBsUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} <span className="text-xs font-normal text-slate-400">USD</span>
                      </div>
                    </div>
                  </div>

                  {/* Ganancias */}
                  <div className={`p-5 rounded-2xl border ${calcGananciasUSD >= 0 ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-rose-500/10 border-rose-500/30'}`}>
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide mb-2">
                      <span className={calcGananciasUSD >= 0 ? 'text-emerald-400' : 'text-rose-400'}>Ganancia P2P</span>
                      <TrendingUp className={`w-4 h-4 ${calcGananciasUSD >= 0 ? 'text-emerald-400' : 'text-rose-400'}`} />
                    </div>
                    <div className="space-y-1">
                      <div className={`text-2xl font-extrabold ${calcGananciasUSD >= 0 ? 'text-teal-300' : 'text-rose-400'}`}>
                        {calcGananciasUSD >= 0 ? '+' : ''}${calcGananciasUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-sm font-semibold">USD</span>
                      </div>
                      <div className={`text-sm font-bold ${calcGananciasBs >= 0 ? 'text-emerald-400' : 'text-rose-300'}`}>
                        {calcGananciasBs >= 0 ? '+' : ''}{calcGananciasBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-xs font-normal text-slate-400">Bs</span>
                      </div>
                      <div className={`text-sm font-bold ${calcGananciasUSD >= 0 ? 'text-emerald-400' : 'text-rose-300'}`}>
                        {calcGananciasUSD >= 0 ? 'Capital recuperado' : 'Capital consumido'} <span className="text-xs font-normal text-slate-400">(compras − ventas)</span>
                      </div>
                    </div>
                  </div>

                  {/* Cambios (Movimientos físicos USD) */}
                  <div className={`p-5 rounded-2xl border ${calcCambiosUSD >= 0 ? 'bg-sky-500/10 border-sky-500/30' : 'bg-rose-500/10 border-rose-500/30'}`}>
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide mb-2">
                      <span className={calcCambiosUSD >= 0 ? 'text-sky-400' : 'text-rose-400'}>Ganancia Cambios</span>
                      <ArrowLeftRight className={`w-4 h-4 ${calcCambiosUSD >= 0 ? 'text-sky-400' : 'text-rose-400'}`} />
                    </div>
                    <div className="space-y-1">
                      <div className={`text-2xl font-extrabold ${calcCambiosUSD >= 0 ? 'text-sky-300' : 'text-rose-400'}`}>
                        {calcCambiosUSD >= 0 ? '+' : ''}${calcCambiosUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-sm font-semibold">USD</span>
                      </div>
                      <div className="text-sm font-bold text-slate-400">
                        Ganancia neta de cambios <span className="text-xs font-normal text-slate-400">(USD)</span>
                      </div>
                    </div>
                  </div>

                  {/* Ganancia P2P + Cambios (USD) */}
                  <div className={`p-5 rounded-2xl border ${calcGananciaP2PCambiosUSD >= 0 ? 'bg-amber-500/10 border-amber-500/30' : 'bg-rose-500/10 border-rose-500/30'}`}>
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide mb-2">
                      <span className={calcGananciaP2PCambiosUSD >= 0 ? 'text-amber-400' : 'text-rose-400'}>Ganancia P2P + Cambios</span>
                      <Coins className={`w-4 h-4 ${calcGananciaP2PCambiosUSD >= 0 ? 'text-amber-400' : 'text-rose-400'}`} />
                    </div>
                    <div className="space-y-1">
                      <div className={`text-2xl font-extrabold ${calcGananciaP2PCambiosUSD >= 0 ? 'text-amber-300' : 'text-rose-400'}`}>
                        {calcGananciaP2PCambiosUSD >= 0 ? '+' : ''}${calcGananciaP2PCambiosUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-sm font-semibold">USD</span>
                      </div>
                      <div className="text-sm font-bold text-slate-400">
                        P2P + cambios <span className="text-xs font-normal text-slate-400">(USD)</span>
                      </div>
                    </div>
                  </div>

                  {/* Capital P2P: capital registrado + KPI amarillo Ganancia P2P + Cambios */}
                  <div className={`p-5 rounded-2xl border ${calcCapitalP2PUSD >= 0 ? 'bg-indigo-500/10 border-indigo-500/30' : 'bg-rose-500/10 border-rose-500/30'}`}>
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide mb-2">
                      <span className={calcCapitalP2PUSD >= 0 ? 'text-indigo-400' : 'text-rose-400'}>CAPITAL P2P</span>
                      <Wallet className={`w-4 h-4 ${calcCapitalP2PUSD >= 0 ? 'text-indigo-400' : 'text-rose-400'}`} />
                    </div>
                    <div className="space-y-1">
                      <div className={`text-2xl font-extrabold ${calcCapitalP2PUSD >= 0 ? 'text-indigo-300' : 'text-rose-400'}`}>
                        ${calcCapitalP2PUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-sm font-semibold">USD</span>
                      </div>
                      <div className="text-sm font-bold text-slate-400">
                        Ganancias P2P - Cambios
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={openCapitalP2PModal}
                    className="inline-flex items-center gap-2.5 px-6 py-3 rounded-xl bg-indigo-500 hover:bg-indigo-600 text-white text-sm font-extrabold shadow-lg shadow-indigo-500/20 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50"
                  >
                    <Wallet className="w-5 h-5" />
                    Registro Capital P2P
                  </button>
                  <button
                    type="button"
                    onClick={() => { setChangeForm(createEmptyChangeForm()); setChangeModal({ open: true }); }}
                    className="inline-flex items-center gap-2.5 px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-sm font-extrabold shadow-lg shadow-emerald-500/20 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
                  >
                    <ArrowLeftRight className="w-5 h-5" />
                    Registro de Cambios
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowChangeHistory(true)}
                    className="inline-flex items-center gap-2.5 px-6 py-3 rounded-xl bg-slate-800 border border-slate-700 text-slate-200 hover:text-white hover:border-emerald-500/40 text-sm font-extrabold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
                  >
                    <History className="w-5 h-5" />
                    Historial de Cambios
                  </button>

                  {(() => {
                    const p2pRate = Number(dolarRates?.p2pAverage) || 0;
                    const sellRate = p2pRate > 0 ? p2pRate * 1.01 : 0;
                    const buyRate = p2pRate > 0 ? p2pRate * 0.99 : 0;
                    const fmtRate = (v) => v > 0 ? v.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
                    return (
                      <div className="ml-auto rounded-xl border border-slate-700/60 bg-slate-800/50 px-4 py-2 text-xs">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          Referencia 1% sobre tasa P2P {p2pRate > 0 ? <span className="text-slate-300 normal-case">({fmtRate(p2pRate)} Bs)</span> : null}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                          <span className="text-slate-300">Vender: <span className="font-bold text-emerald-400">{fmtRate(sellRate)}</span> <span className="text-slate-500">Bs</span></span>
                          <span className="text-slate-300">Comprar: <span className="font-bold text-sky-400">{fmtRate(buyRate)}</span> <span className="text-slate-500">Bs</span></span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Escáner OCR & Formulario */}
              <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
                <div className={`p-4 rounded-2xl border ${themeDark ? 'bg-slate-900/80 border-slate-800' : 'bg-white border-slate-200'}`}>
                  <div className="flex items-center gap-2 mb-3">
                    <Sparkles className="w-4 h-4 text-emerald-400" />
                    <h3 className="font-bold text-base text-slate-200">Escáner OCR Inteligente</h3>
                  </div>

                  <form onSubmit={handleProcessOcrAndSave} className="space-y-3">
                    {/* Selector de Tipo: VENTA USDT / COMPRA USDT */}
                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wide text-slate-300 mb-1.5">
                        Tipo de Operación
                      </label>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setOcrForm({ ...ocrForm, type: 'venta_usdt' })}
                          className={`py-2 px-3 rounded-xl text-xs font-bold transition-all ${ocrForm.type === 'venta_usdt'
                              ? 'bg-emerald-500 text-slate-950 shadow-md'
                              : 'bg-slate-800 text-slate-400 hover:text-white'
                            }`}
                        >
                          VENTA USDT
                        </button>
                        <button
                          type="button"
                          onClick={() => setOcrForm({ ...ocrForm, type: 'compra_usdt' })}
                          className={`py-2 px-3 rounded-xl text-xs font-bold transition-all ${ocrForm.type === 'compra_usdt'
                              ? 'bg-rose-600 text-white shadow-md'
                              : 'bg-slate-800 text-slate-400 hover:text-white'
                            }`}
                        >
                          COMPRA USDT
                        </button>
                      </div>
                    </div>

                    {/* Subida de Imagen / Comprobante */}
                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wide text-slate-300 mb-1.5">
                        Adjuntar Capture / Comprobante
                      </label>
                      <label
                        htmlFor="ocr-capture"
                        className="block border-2 border-dashed border-slate-700 hover:border-emerald-500 rounded-xl p-3 text-center cursor-pointer transition-all bg-slate-800/30 hover:bg-slate-800/50 focus-within:ring-2 focus-within:ring-emerald-500"
                      >
                        <input
                          id="ocr-capture"
                          type="file"
                          ref={fileInputRef}
                          accept="image/*"
                          onChange={handleFileSelect}
                          className="sr-only"
                        />
                        {ocrForm.filePreview ? (
                          <div className="space-y-2">
                            <img
                              src={ocrForm.filePreview}
                              alt="Capture Preview"
                              className="max-h-28 mx-auto rounded-lg object-contain border border-slate-700"
                            />
                            <p className="text-xs text-emerald-400 font-semibold truncate">
                              {ocrForm.file?.name}
                            </p>
                            <span className="text-xs text-slate-400">Click para cambiar imagen</span>
                          </div>
                        ) : (
                          <div className="py-2">
                            <Upload className="w-6 h-6 text-emerald-400 mx-auto mb-1 opacity-80" />
                            <p className="text-xs font-semibold text-slate-300">
                              Arrastra o haz click para subir capture
                            </p>
                            <p className="text-xs text-slate-400 mt-1">PNG, JPG, JPEG de Pago Móvil o Transferencia</p>
                          </div>
                        )}
                      </label>
                    </div>

                    {/* Monto USD de la operación: obligatorio para banco, opcional para Binance */}
                    <div>
                      <label htmlFor="ocr-amount-usd" className="block text-xs font-semibold uppercase tracking-wide text-slate-300 mb-1.5">
                        Monto USD{' '}
                        {ocrDetectedSource === 'banco'
                          ? <span className="text-rose-400 normal-case">· obligatorio</span>
                          : <span className="text-slate-500 normal-case">· opcional</span>}
                      </label>
                      <input
                        id="ocr-amount-usd"
                        ref={amountUsdInputRef}
                        type="text"
                        inputMode="decimal"
                        aria-required={ocrDetectedSource === 'banco'}
                        placeholder="Ej. 100.00"
                        value={ocrForm.amountUsd}
                        onChange={(e) => setOcrForm({ ...ocrForm, amountUsd: e.target.value })}
                        className={`w-full px-3 py-2 bg-slate-800 border rounded-xl text-xs text-white focus:outline-none focus:ring-2 ${ocrAmountUsdMissing
                          ? 'border-rose-500/70 focus:ring-rose-500'
                          : 'border-slate-700'
                          }`}
                      />
                      <label htmlFor="ocr-is-pago-movil" className="mt-2 flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer select-none">
                        <input
                          id="ocr-is-pago-movil"
                          type="checkbox"
                          checked={ocrForm.isPagoMovil}
                          onChange={(e) => setOcrForm({ ...ocrForm, isPagoMovil: e.target.checked })}
                          className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-emerald-500 focus:ring-emerald-500/40"
                        />
                        <span>Aplica si es Pago Móvil (0.30%)</span>
                      </label>
                    </div>

                    {/* Fecha y acceso al registro manual (sin extracción OCR) */}
                    <div className="flex flex-col gap-2">
                      <div>
                        <label htmlFor="ocr-date" className="block text-xs font-semibold uppercase tracking-wide text-slate-300 mb-1">
                          Fecha
                        </label>
                        <input
                          id="ocr-date"
                          type="date"
                          value={ocrForm.date}
                          onChange={(e) => setOcrForm({ ...ocrForm, date: e.target.value, dateTouched: true })}
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={openManualRecord}
                        className="inline-flex w-full items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 text-xs font-bold transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-4 h-4" />
                        Registro manual
                      </button>
                    </div>

                    {ocrForm.ocrExtracted && (
                      <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-100 space-y-1">
                        <p className="font-semibold text-emerald-400">✓ Datos extraídos por OCR</p>
                        <p>Origen: <span className="font-semibold">
                          {ocrDetectedSource === 'binance'
                            ? 'Binance (USDT)'
                            : ocrDetectedSource === 'banco'
                              ? 'Transferencia bancaria (VES)'
                              : 'No detectado'}
                        </span></p>
                        <p>Monto: <span className="font-semibold">Bs {Number(ocrForm.ocrExtracted.monto || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></p>
                        <p>Banco emisor: <span className="font-semibold">{ocrForm.ocrExtracted.banco_emisor || ocrForm.ocrExtracted.bancoOrigen || 'Desconocido'}</span></p>
                        <p>Referencia: <span className="font-semibold">{ocrForm.ocrExtracted.referencia || 'N/A'}</span></p>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={ocrForm.processing}
                      className="w-full py-3 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 disabled:opacity-50 text-slate-950 font-bold rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 text-xs"
                    >
                      {ocrForm.processing ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          <span>Analizando Comprobante con IA...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-4 h-4" />
                          <span>Escanear y Procesar Comprobante</span>
                        </>
                      )}
                    </button>
                  </form>
                </div>

                {/* Tabla de Transacciones con Filtros y Ordenamiento */}
                <div className={`lg:col-span-3 p-4 rounded-2xl border flex flex-col justify-between ${themeDark ? 'bg-slate-900/80 border-slate-800' : 'bg-white border-slate-200'}`}>
                  <div>
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-4">
                      <h3 className="font-bold text-base text-slate-200 flex items-center gap-2">
                        <FileText className="w-4 h-4 text-emerald-400" />
                        Registros de Transacciones
                      </h3>

                      {/* Filtros: Búsqueda y Tipo (VENTA/COMPRA) */}
                      <div className="flex flex-wrap items-end gap-2 w-full sm:w-auto">
                        <div className="relative flex-1 sm:w-44">
                          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                          <input
                            type="text"
                            aria-label="Buscar transacciones"
                            placeholder="Buscar ref, banco o monto (Bs/USD)..."
                            value={txSearch}
                            onChange={(e) => setTxSearch(e.target.value)}
                            className="w-full pl-8 pr-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2"
                          />
                        </div>

                        <select
                          value={txTypeFilter}
                          onChange={(e) => setTxTypeFilter(e.target.value)}
                          className="px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white"
                        >
                          <option value="todos">Todos los Tipos</option>
                          <option value="venta">VENTA</option>
                          <option value="compra">COMPRA</option>
                        </select>
                        <div>
                          <label htmlFor="tx-start-date" className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1">Fecha inicio</label>
                          <input
                            id="tx-start-date"
                            type="date"
                            value={txStartDate}
                            onChange={(e) => setTxStartDate(e.target.value)}
                            className="px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2"
                          />
                        </div>
                        <div>
                          <label htmlFor="tx-end-date" className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1">Fecha fin</label>
                          <input
                            id="tx-end-date"
                            type="date"
                            value={txEndDate}
                            onChange={(e) => setTxEndDate(e.target.value)}
                            className="px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => { setTxStartDate(todayLocalIso()); setTxEndDate(todayLocalIso()); setTxSearch(''); }}
                          className="px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-slate-300 hover:text-white font-semibold"
                        >
                          Limpiar
                        </button>
                      </div>
                    </div>

                    {/* Tabla de Transacciones */}
                    <div className="overflow-x-auto rounded-2xl border border-slate-800">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-800/80 text-slate-400 uppercase font-semibold border-b border-slate-700/60">
                          <tr>
                            <th aria-sort={txSortField === 'date' ? (txSortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className="py-3 px-3">
                              <button type="button" onClick={() => toggleSort('date')} className="inline-flex items-center gap-1 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded px-1">
                                Fecha {txSortField === 'date' && (txSortDir === 'asc' ? '↑' : '↓')}
                              </button>
                            </th>
                            <th className="py-3 px-2">Tipo</th>
                            <th aria-sort={txSortField === 'bankOrigin' ? (txSortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className="py-3 px-3">
                              <button type="button" onClick={() => toggleSort('bankOrigin')} className="inline-flex items-center gap-1 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded px-1">
                                Banco Emisor {txSortField === 'bankOrigin' && (txSortDir === 'asc' ? '↑' : '↓')}
                              </button>
                            </th>
                            <th aria-sort={txSortField === 'reference' ? (txSortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className="py-3 px-3 w-[96px]">
                              <button type="button" onClick={() => toggleSort('reference')} className="inline-flex items-center gap-1 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded px-1">
                                Referencia {txSortField === 'reference' && (txSortDir === 'asc' ? '↑' : '↓')}
                              </button>
                            </th>
                            <th aria-sort={txSortField === 'amountBs' ? (txSortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className="py-3 px-3 text-right">
                              <button type="button" onClick={() => toggleSort('amountBs')} className="inline-flex items-center gap-1 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded px-1">
                                Monto Bs {txSortField === 'amountBs' && (txSortDir === 'asc' ? '↑' : '↓')}
                              </button>
                            </th>
                            <th aria-sort={txSortField === 'amountUSD' ? (txSortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className="py-3 px-3 text-right">
                              <button type="button" onClick={() => toggleSort('amountUSD')} className="inline-flex items-center gap-1 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded px-1">
                                Monto USD {txSortField === 'amountUSD' && (txSortDir === 'asc' ? '↑' : '↓')}
                              </button>
                            </th>
                            <th className="py-3 px-3 text-right">Tasa P2P</th>
                            <th className="py-3 px-3">Cliente</th>
                            <th className="py-3 px-3 text-center">Capture</th>
                            <th className="py-3 px-3 text-center">Acción</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800 text-slate-300">
                          {sortedTxs.length === 0 ? (
                            <tr>
                              <td colSpan="10" className="py-8 text-center text-slate-400">
                                No se encontraron transacciones registradas.
                              </td>
                            </tr>
                          ) : (
                            txPaging.items.map(tx => {
                              const isVenta = tx.type === 'venta';
                              const bcvRateUsed = tx.bcvRate || dolarRates?.oficial || 1;
                              const displayBs = tx.amountBs !== undefined
                                ? Number(tx.amountBs)
                                : (Number(tx.amount || 0) * bcvRateUsed);
                              const displayUSD = tx.amountUSD !== undefined
                                ? Number(tx.amountUSD)
                                : Number(tx.amount || 0);
                              const p2pRate = Number(tx.metadata?.operationRate ?? tx.metadata?.p2pRate) || 0;

                              return (
                                <tr key={tx.id} className="hover:bg-slate-800/40 transition-colors">
                                  <td className="py-3 px-3 font-medium whitespace-nowrap">{tx.date || 'N/A'}</td>
                                  <td className="py-3 px-2 whitespace-nowrap">
                                    <span className={`px-2 py-0.5 rounded-lg text-xs font-bold ${isVenta ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                                      }`}>
                                      {isVenta ? 'VENTA' : 'COMPRA'}
                                    </span>
                                  </td>
                                  <td className="py-3 px-3 font-medium text-slate-200 whitespace-nowrap">
                                    {tx.bankOrigin || tx.bank || 'Desconocido'}
                                  </td>
                                  <td className="py-3 px-3 font-mono text-slate-400 text-xs">
                                    <span className="block max-w-[84px] truncate" title={tx.reference || 'N/A'}>
                                      {tx.reference || 'N/A'}
                                    </span>
                                  </td>
                                  <td className={`py-3 px-3 text-right font-extrabold whitespace-nowrap ${isVenta ? 'text-emerald-400' : 'text-rose-400'}`}>
                                    {isVenta ? '+' : '-'}{displayBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs
                                  </td>
                                  <td className="py-3 px-3 text-right font-bold text-slate-200 whitespace-nowrap">
                                    ${displayUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </td>
                                  <td className="py-3 px-3 text-right font-semibold text-slate-300 whitespace-nowrap">
                                    {p2pRate > 0
                                      ? `${p2pRate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs`
                                      : '—'}
                                  </td>
                                  <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                                    {String(tx.metadata?.counterpartyAlias || tx.rawOcr?.counterpartyAlias || '').trim() || '—'}
                                  </td>
                                  <td className="py-3 px-3 text-center whitespace-nowrap">
                                    {tx.receiptUrl ? (
                                      <a
                                        href={tx.receiptUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                                      >
                                        <Eye className="w-3 h-3" />
                                        <span>Ver</span>
                                      </a>
                                    ) : (
                                      <span className="text-slate-500 text-xs">Sin capture</span>
                                    )}
                                  </td>
                                  <td className="py-3 px-3 text-center whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => openTxQuickEdit(tx)}
                                        title="Editar tipo y monto USD"
                                        className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 hover:text-sky-300 transition-colors"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteEcommerceTransaction(tx.id)}
                                        title="Eliminar registro"
                                        className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 transition-colors"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <PaginationControls paging={txPaging} label="transacciones" themeDark={themeDark} />

                  <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
                    <span>Total de transacciones listadas: {sortedTxs.length}</span>
                    <span>Ordenadas cronológicamente</span>
                  </div>
                </div>
              </div>

              {txQuickEdit.open && (
                <div role="dialog" aria-modal="true" aria-label="Editar transacción" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
                  <form onSubmit={handleTxQuickEditSubmit} className={`w-full max-w-sm ${settingsModalCls} border rounded-3xl p-5 shadow-2xl`}>
                    <div className={`flex items-center justify-between pb-3 border-b ${settingsModalBorderCls}`}>
                      <h3 className="font-bold text-base text-slate-200">Editar transacción</h3>
                      <button type="button" onClick={closeTxQuickEdit} className="p-1.5 rounded-lg text-slate-400 hover:text-white" aria-label="Cerrar">
                        <X className="w-5 h-5" />
                      </button>
                    </div>
                    <div className="mt-4 space-y-3">
                      <div>
                        <label htmlFor="tx-quick-edit-type" className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1">Tipo</label>
                        <select
                          id="tx-quick-edit-type"
                          value={txQuickEdit.type}
                          onChange={(e) => setTxQuickEdit(prev => ({ ...prev, type: e.target.value }))}
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        >
                          <option value="compra">COMPRA USDT</option>
                          <option value="venta">VENTA USDT</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="tx-quick-edit-amount" className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1">Monto USD</label>
                        <input
                          id="tx-quick-edit-amount"
                          type="number"
                          min="0.01"
                          step="0.01"
                          inputMode="decimal"
                          required
                          value={txQuickEdit.amountUSD}
                          onChange={(e) => setTxQuickEdit(prev => ({ ...prev, amountUSD: e.target.value }))}
                          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      </div>
                    </div>
                    <div className="mt-5 flex items-center justify-end gap-2">
                      <button type="button" onClick={closeTxQuickEdit} className="px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white">
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={txQuickEdit.saving}
                        className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-xs font-extrabold disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        {txQuickEdit.saving ? 'Guardando…' : 'Guardar'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {changeModal.open && (
                <div role="dialog" aria-modal="true" aria-label="Registro de Cambios" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
                  <div className={`w-full max-w-lg ${settingsModalCls} border rounded-3xl p-5 shadow-2xl`}>
                    <div className={`flex items-center justify-between pb-4 border-b ${settingsModalBorderCls}`}>
                      <h3 className="font-bold text-base text-slate-200">Registro de Cambios</h3>
                      <button type="button" onClick={() => setChangeModal({ open: false })} className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white" aria-label="Cerrar">
                        <X className="w-5 h-5" />
                      </button>
                    </div>

                    <form className="mt-4 space-y-4" onSubmit={handleRegisterChange}>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label htmlFor="change-origin" className="block text-slate-300 font-semibold mb-1 text-xs">Origen de los fondos</label>
                          <select
                            id="change-origin"
                            required
                            value={changeForm.origin}
                            onChange={(e) => setChangeForm(prev => ({ ...prev, origin: e.target.value }))}
                            className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                          >
                            <option value="">Selecciona…</option>
                            {CHANGE_FUND_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                          </select>
                        </div>
                        <div>
                          <label htmlFor="change-destination" className="block text-slate-300 font-semibold mb-1 text-xs">Cuenta destino</label>
                          <select
                            id="change-destination"
                            required
                            value={changeForm.destination}
                            onChange={(e) => setChangeForm(prev => ({ ...prev, destination: e.target.value }))}
                            className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                          >
                            <option value="">Selecciona…</option>
                            {CHANGE_FUND_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label htmlFor="change-amount" className="block text-slate-300 font-semibold mb-1 text-xs">Monto de cambio (USD)</label>
                          <input
                            id="change-amount"
                            type="number"
                            min="0.01"
                            step="0.01"
                            required
                            value={changeForm.amount}
                            onChange={(e) => setChangeForm(prev => ({ ...prev, amount: e.target.value }))}
                            className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                            placeholder="0.00"
                          />
                        </div>
                        <div>
                          <label htmlFor="change-percentage" className="block text-slate-300 font-semibold mb-1 text-xs">Porcentaje</label>
                          <select
                            id="change-percentage"
                            required
                            value={changeForm.percentage}
                            onChange={(e) => setChangeForm(prev => ({ ...prev, percentage: e.target.value }))}
                            className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                          >
                            <option value="">Selecciona…</option>
                            {CHANGE_PERCENTAGE_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label htmlFor="change-profit" className="block text-slate-300 font-semibold mb-1 text-xs">Porcen. Ganancia</label>
                        <input
                          id="change-profit"
                          type="text"
                          readOnly
                          value={`$${changeFormValues.total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                          className={`w-full px-3 py-2 rounded-xl border text-sm font-bold text-emerald-300 cursor-default ${settingsFieldTheme}`}
                        />
                        <p className="mt-1.5 text-sm font-semibold text-slate-300">
                          Ganancia neta: <span className="text-base font-bold text-emerald-400">${changeFormValues.profit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </p>
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-2">
                        <button type="button" onClick={() => setChangeModal({ open: false })} className="px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-300 text-xs font-semibold">Cancelar</button>
                        <button type="submit" disabled={changeSaving} className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-2">
                          {changeSaving && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                          {changeSaving ? 'Registrando…' : 'Registrar'}
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              )}

              {capitalP2PModal.open && (() => {
                const capitalTxs = (ecommerceData.transactions || [])
                  .filter(tx => tx?.metadata?.channel === CAPITAL_P2P_CHANNEL)
                  .slice()
                  .sort((a, b) => String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || '')));
                const totalCapital = Number(capitalTxs
                  .reduce((sum, tx) => sum + (Number(tx.amountUSD) || Number(tx.amount) || 0), 0)
                  .toFixed(2));
                const formatCapitalDate = (tx) => {
                  const raw = tx.date || (tx.createdAt || '').slice(0, 10);
                  if (!raw) return '—';
                  const date = new Date(`${String(raw).slice(0, 10)}T00:00:00`);
                  if (Number.isNaN(date.getTime())) return String(raw);
                  return date.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric' });
                };
                const isEditing = capitalP2PModal.mode === 'edit';

                return (
                  <div role="dialog" aria-modal="true" aria-label="Registro Capital P2P" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
                    <div className={`w-full max-w-3xl ${settingsModalCls} border rounded-3xl p-5 shadow-2xl max-h-[90dvh] overflow-y-auto`}>
                      <div className={`flex items-center justify-between pb-4 border-b ${settingsModalBorderCls}`}>
                        <div>
                          <h3 className="font-bold text-base text-slate-200">Registro Capital P2P</h3>
                          <p className="mt-1 text-xs text-slate-400">
                            Capital total registrado: <span className="font-bold text-indigo-300">${totalCapital.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                          </p>
                        </div>
                        <button type="button" onClick={closeCapitalP2PModal} className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white" aria-label="Cerrar">
                          <X className="w-5 h-5" />
                        </button>
                      </div>

                      <form className="mt-4 space-y-4" onSubmit={handleSaveCapitalP2P}>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label htmlFor="capital-p2p-amount" className="block text-slate-300 font-semibold mb-1 text-xs">Monto de capital (USD)</label>
                            <input
                              id="capital-p2p-amount"
                              type="number"
                              min="0.01"
                              step="0.01"
                              required
                              value={capitalP2PForm.amount}
                              onChange={(e) => setCapitalP2PForm(prev => ({ ...prev, amount: e.target.value }))}
                              className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 ${settingsFieldTheme}`}
                              placeholder="0.00"
                            />
                          </div>
                          <div>
                            <label htmlFor="capital-p2p-date" className="block text-slate-300 font-semibold mb-1 text-xs">Fecha</label>
                            <input
                              id="capital-p2p-date"
                              type="date"
                              required
                              value={capitalP2PForm.date}
                              onChange={(e) => setCapitalP2PForm(prev => ({ ...prev, date: e.target.value }))}
                              className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 ${settingsFieldTheme}`}
                            />
                          </div>
                        </div>
                        <div>
                          <label htmlFor="capital-p2p-note" className="block text-slate-300 font-semibold mb-1 text-xs">Nota (opcional)</label>
                          <input
                            id="capital-p2p-note"
                            type="text"
                            maxLength={200}
                            value={capitalP2PForm.note}
                            onChange={(e) => setCapitalP2PForm(prev => ({ ...prev, note: e.target.value }))}
                            className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 ${settingsFieldTheme}`}
                            placeholder="Detalle del capital"
                          />
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-1">
                          {isEditing && (
                            <button
                              type="button"
                              onClick={() => { setCapitalP2PForm(createEmptyCapitalP2PForm()); setCapitalP2PModal({ open: true, mode: 'create', id: null }); }}
                              className="px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-300 text-xs font-semibold"
                            >
                              Cancelar edición
                            </button>
                          )}
                          <button type="submit" disabled={capitalP2PSaving} className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-600 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-2">
                            {capitalP2PSaving && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                            {capitalP2PSaving ? 'Guardando…' : (isEditing ? 'Guardar cambios' : 'Registrar')}
                          </button>
                        </div>
                      </form>

                      <div className="mt-5 border-t border-slate-800 pt-4">
                        <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Capitales registrados</p>
                        {capitalTxs.length === 0 ? (
                          <p className="rounded-xl border border-slate-800 bg-slate-900/40 px-3 py-4 text-center text-xs text-slate-400">
                            Aún no hay capital P2P registrado.
                          </p>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="border-b border-slate-800 text-left text-[10px] uppercase tracking-wide text-slate-500">
                                  <th className="px-2 py-2">Fecha</th>
                                  <th className="px-2 py-2 text-right">Monto (USD)</th>
                                  <th className="px-2 py-2">Nota</th>
                                  <th className="px-2 py-2 text-right">Acciones</th>
                                </tr>
                              </thead>
                              <tbody>
                                {capitalTxs.map((tx) => (
                                  <tr key={tx.id} className="border-b border-slate-800/60 last:border-0">
                                    <td className="px-2 py-2 text-slate-300 whitespace-nowrap">{formatCapitalDate(tx)}</td>
                                    <td className="px-2 py-2 text-right font-bold tabular-nums text-indigo-300">
                                      ${(Number(tx.amountUSD) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </td>
                                    <td className="px-2 py-2 text-slate-400">{tx.metadata?.note || '—'}</td>
                                    <td className="px-2 py-2">
                                      <div className="flex items-center justify-end gap-1">
                                        <button
                                          type="button"
                                          onClick={() => openEditCapitalP2P(tx)}
                                          title="Editar capital"
                                          className="p-1.5 min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-indigo-300 hover:bg-indigo-500/10"
                                        >
                                          <Edit3 className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteCapitalP2P(tx.id)}
                                          disabled={capitalP2PDeletingId === tx.id}
                                          title="Eliminar capital"
                                          className="p-1.5 min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 disabled:opacity-60"
                                        >
                                          {capitalP2PDeletingId === tx.id ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {showChangeHistory && (() => {
                const changeProfit = (tx) => {
                  const stored = Number(tx.metadata?.profitUsd);
                  if (Number.isFinite(stored)) return stored;
                  const amount = Number(tx.amountUSD) || 0;
                  const pct = Number(tx.metadata?.percentage) || 0;
                  return Number(((amount * pct) / 100).toFixed(2));
                };
                const changeTotal = (tx) => {
                  const stored = Number(tx.metadata?.totalUsd);
                  if (Number.isFinite(stored)) return stored;
                  return Number(((Number(tx.amountUSD) || 0) + changeProfit(tx)).toFixed(2));
                };
                const formatChangeDate = (tx) => {
                  const raw = tx.createdAt || tx.date;
                  if (!raw) return '—';
                  const date = new Date(raw);
                  if (Number.isNaN(date.getTime())) return String(raw);
                  return date.toLocaleString('es-VE', {
                    day: '2-digit', month: '2-digit', year: 'numeric',
                    hour: '2-digit', minute: '2-digit',
                  });
                };

                // Registros de cambio filtrados por rango de fechas.
                const rangeTxs = (ecommerceData.transactions || [])
                  .filter(tx => tx?.metadata?.channel === 'change')
                  .filter(tx => {
                    const txDate = String(tx.date || (tx.createdAt || '').slice(0, 10)).slice(0, 10);
                    if (!txDate) return false;
                    if (changeHistoryStart && txDate < changeHistoryStart) return false;
                    if (changeHistoryEnd && txDate > changeHistoryEnd) return false;
                    return true;
                  });

                // Filtro de búsqueda: origen, destino, fecha, monto, porcentaje y ganancia.
                const searchTerm = changeHistorySearch.trim().toLowerCase();
                const searchedTxs = searchTerm
                  ? rangeTxs.filter(tx => {
                      const haystack = [
                        tx.metadata?.originFunds || tx.bankOrigin || '',
                        tx.metadata?.destinationAccount || tx.bankDestination || '',
                        formatChangeDate(tx),
                        String(tx.date || ''),
                        Number(tx.amountUSD || 0).toFixed(2),
                        `${Number(tx.metadata?.percentage || 0)}%`,
                        changeProfit(tx).toFixed(2),
                        changeTotal(tx).toFixed(2),
                      ].join(' ').toLowerCase();
                      return haystack.includes(searchTerm);
                    })
                  : rangeTxs;

                // Ordenamiento A-Z / numérico según la columna activa.
                const sortGetters = {
                  date: (tx) => String(tx.createdAt || tx.date || ''),
                  origin: (tx) => String(tx.metadata?.originFunds || tx.bankOrigin || ''),
                  destination: (tx) => String(tx.metadata?.destinationAccount || tx.bankDestination || ''),
                  amount: (tx) => Number(tx.amountUSD) || 0,
                  percentage: (tx) => Number(tx.metadata?.percentage) || 0,
                  profit: (tx) => changeProfit(tx),
                };
                const sortDirection = changeHistorySort.dir === 'asc' ? 1 : -1;
                const changeTxs = searchedTxs.slice().sort((a, b) => {
                  const getter = sortGetters[changeHistorySort.field] || sortGetters.date;
                  const av = getter(a);
                  const bv = getter(b);
                  const cmp = (typeof av === 'number' && typeof bv === 'number')
                    ? av - bv
                    : String(av).localeCompare(String(bv), 'es', { sensitivity: 'base', numeric: true });
                  return cmp * sortDirection;
                });

                const toggleChangeSort = (field) => {
                  setChangeHistorySort(prev => prev.field === field
                    ? { field, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
                    : { field, dir: field === 'date' ? 'desc' : 'asc' });
                };
                const sortHeader = (field, label, alignClass = 'text-left') => {
                  const active = changeHistorySort.field === field;
                  const isText = field === 'origin' || field === 'destination';
                  const indicator = active
                    ? (isText ? (changeHistorySort.dir === 'asc' ? 'A-Z' : 'Z-A') : (changeHistorySort.dir === 'asc' ? 'ASC' : 'DESC'))
                    : (isText ? 'A-Z' : '↕');
                  return (
                    <th
                      aria-sort={active ? (changeHistorySort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      className={`px-3 py-3 whitespace-nowrap ${alignClass}`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleChangeSort(field)}
                        title={`Ordenar por ${label}`}
                        className={`inline-flex items-center gap-1 uppercase tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 rounded ${active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'}`}
                      >
                        <span>{label}</span>
                        <span className={`text-[9px] font-bold ${active ? 'text-emerald-400' : 'text-slate-500'}`}>{indicator}</span>
                      </button>
                    </th>
                  );
                };

                const totalProfit = Number(changeTxs.reduce((sum, tx) => sum + changeProfit(tx), 0).toFixed(2));

                return (
                  <div role="dialog" aria-modal="true" aria-label="Historial de Cambios" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
                    <div className={`w-full max-w-5xl ${settingsModalCls} border rounded-3xl p-5 shadow-2xl max-h-[90dvh] overflow-y-auto`}>
                      <div className={`flex flex-col gap-3 pb-4 border-b ${settingsModalBorderCls} md:flex-row md:items-center md:justify-between`}>
                        <div>
                          <h3 className="font-bold text-base text-slate-200">Historial de Cambios</h3>
                          <div className="mt-1.5 flex items-center gap-2">
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Total ganancia</span>
                            <span className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-base font-extrabold tabular-nums text-emerald-400">
                              ${totalProfit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-end gap-2">
                          <div>
                            <label htmlFor="change-history-search" className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1">Buscar</label>
                            <div className="relative">
                              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" aria-hidden="true" />
                              <input
                                id="change-history-search"
                                type="search"
                                value={changeHistorySearch}
                                onChange={(e) => setChangeHistorySearch(e.target.value)}
                                placeholder="Origen, destino, monto…"
                                className="w-48 pl-8 pr-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-2"
                              />
                            </div>
                          </div>
                          <div>
                            <label htmlFor="change-history-start" className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1">Fecha inicio</label>
                            <input
                              id="change-history-start"
                              type="date"
                              value={changeHistoryStart}
                              onChange={(e) => setChangeHistoryStart(e.target.value)}
                              className="px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2"
                            />
                          </div>
                          <div>
                            <label htmlFor="change-history-end" className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1">Fecha fin</label>
                            <input
                              id="change-history-end"
                              type="date"
                              value={changeHistoryEnd}
                              onChange={(e) => setChangeHistoryEnd(e.target.value)}
                              className="px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:ring-2"
                            />
                          </div>
                          <button type="button" onClick={() => { setChangeHistoryStart(''); setChangeHistoryEnd(''); setChangeHistorySearch(''); }} className="px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-slate-300 hover:text-white font-semibold">Limpiar</button>
                          <button type="button" onClick={() => setShowChangeHistory(false)} className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white" aria-label="Cerrar">
                            <X className="w-5 h-5" />
                          </button>
                        </div>
                      </div>
                      <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-800">
                        <table className="w-full min-w-[900px] text-xs">
                          <thead className="bg-slate-800/80 text-slate-400 uppercase tracking-wide font-semibold border-b border-slate-700/60">
                            <tr>
                              {sortHeader('date', 'Fecha/Hora')}
                              {sortHeader('origin', 'Origen de fondos')}
                              {sortHeader('destination', 'Cuenta destino')}
                              {sortHeader('amount', 'Monto de cambio', 'text-right')}
                              {sortHeader('percentage', 'Porcentaje', 'text-center')}
                              {sortHeader('profit', 'Porcen. Ganancia', 'text-right')}
                              <th className="px-3 py-3 text-center whitespace-nowrap">Acciones</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800 text-slate-300">
                            {changeTxs.length === 0 ? (
                              <tr><td colSpan="7" className="px-3 py-10 text-center text-slate-400">No hay cambios registrados con los filtros aplicados.</td></tr>
                            ) : changeTxs.map((tx) => (
                              <tr key={tx.id} className="hover:bg-slate-800/40 transition-colors">
                                <td className="px-3 py-2.5 whitespace-nowrap text-slate-300">{formatChangeDate(tx)}</td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-2 py-1 font-semibold text-emerald-300">
                                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                                    {tx.metadata?.originFunds || tx.bankOrigin || '—'}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/20 bg-sky-500/10 px-2 py-1 font-semibold text-sky-300">
                                    <ArrowLeftRight className="h-3 w-3 text-sky-400" aria-hidden="true" />
                                    {tx.metadata?.destinationAccount || tx.bankDestination || '—'}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap text-right font-semibold tabular-nums text-slate-200">
                                  ${Number(tx.amountUSD || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap text-center">
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-sky-500/10 border border-sky-500/20 text-sky-300 font-bold">
                                    {Number(tx.metadata?.percentage || 0)}%
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 whitespace-nowrap text-right">
                                  <div className="font-semibold tabular-nums text-emerald-400">+${changeProfit(tx).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                                  <div className="text-[10px] text-slate-400 tabular-nums">Total ${changeTotal(tx).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                                </td>
                                <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteChange(tx.id)}
                                    disabled={changeDeletingId === tx.id}
                                    title="Eliminar cambio"
                                    aria-label="Eliminar registro de cambio"
                                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                                  >
                                    {changeDeletingId === tx.id ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          );
        })()}

        {/* ============================================================== */}
        {/* TAB 7: AJUSTES Y LICENCIAS                                     */}
        {/* ============================================================== */}
        {activeTab === 'settings' && (() => {
          const handleExportAdminSettings = async () => {
            try {
              const res = await fetch('/api/settings', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-user-id': currentUser.id
                },
                body: JSON.stringify({ action: 'export_settings' })
              });
              const data = await res.json();
              if (!data.success || !data.export) {
                notify(data.error || 'No se pudo exportar la configuración', 'error');
                return;
              }
              const json = JSON.stringify(data.export, null, 2);
              const blob = new Blob([json], { type: 'application/json' });
              const url = URL.createObjectURL(blob);
              const stamp = (data.export?.exportedAt || new Date().toISOString()).replace(/[:.]/g, '-');
              const a = document.createElement('a');
              a.href = url;
              a.download = `crediflux-snapshot-ajustes-admin-${stamp}.json`;
              document.body.appendChild(a);
              a.click();
              a.remove();
              URL.revokeObjectURL(url);

              const meta = data.export || {};
              const moduleCount = Object.keys(meta.modules || {}).length;
              const tableCount = meta.tableCount ?? Object.keys(meta.summary || {}).length;
              const recordCount = meta.recordCount ?? 0;
              notify(
                `Respaldo exportado: ${moduleCount} módulos, ${tableCount} tablas y ${recordCount} registros ` +
                `(esquema ${meta.schemaVersion || 'actual'}).`
              );
            } catch (err) {
              notify('Error de red al exportar configuraciones', 'error');
            }
          };

          const handleImportAdminSettingsFile = async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              if (!file.name.toLowerCase().endsWith('.json')) {
                notify('Selecciona un archivo .json válido', 'error');
                return;
              }
              const text = await file.text();
              let parsed;
              try {
                parsed = JSON.parse(text);
              } catch {
                notify('El archivo no contiene un JSON válido', 'error');
                return;
              }
              if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                notify('Estructura de archivo inválida', 'error');
                return;
              }

              const targetData = (parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data))
                ? parsed.data
                : parsed;
              const isDynamicBackup = targetData?.format === 'crediflux.system-backup';
              const modules = targetData?.modules && typeof targetData.modules === 'object' ? targetData.modules : {};
              const moduleLines = Object.entries(modules)
                .map(([name, info]) => `• ${name}: ${(info?.tables || []).length} tabla(s), ${info?.recordCount || 0} registros`)
                .join('\n');
              const tableCount = targetData?.tableCount ?? Object.keys(targetData?.summary || {}).length;
              const recordCount = targetData?.recordCount ?? 0;

              const details = isDynamicBackup
                ? `Módulos detectados (${Object.keys(modules).length}):${moduleLines ? '\n' + moduleLines : ' ninguno'}\n\n` +
                  `Tablas: ${tableCount} · Registros: ${recordCount}\nEsquema de origen: ${targetData.schemaVersion || 'desconocido'}`
                : `Respaldo de formato anterior.\n` +
                  `Usuarios: ${Array.isArray(targetData?.users) ? targetData.users.length : 0} · ` +
                  `Patrones: ${Array.isArray(targetData?.receiptPatterns) ? targetData.receiptPatterns.length : 0}`;

              const confirmMessage = `¿Restaurar este respaldo del sistema?\n\n${details}\n\n` +
                `Se reemplazarán únicamente las tablas incluidas en el archivo; las tablas nuevas se conservarán ` +
                `con sus valores actuales. La restauración es atómica: cualquier fallo revierte todos los cambios. ` +
                `¿Deseas continuar?`;

              if (!confirm(confirmMessage)) {
                return;
              }

              const payload = { action: 'import_settings', importData: parsed };
              const body = JSON.stringify(payload);
              // Vercel/Next serverless functions have request body size limits; warn early on large snapshots (e.g. base64 images).
              const bodySizeBytes = new Blob([body]).size;
              const maxRecommendedBytes = 4 * 1024 * 1024; // ~4MB safe threshold for common plans
              if (bodySizeBytes > maxRecommendedBytes) {
                const sizeMb = (bodySizeBytes / (1024 * 1024)).toFixed(2);
                if (!confirm(`El archivo a importar es grande (~${sizeMb} MB) y puede exceder el límite de carga permitido en producción (Vercel). ¿Deseas intentar la importación de todas formas?`)) {
                  return;
                }
              }

              const res = await fetch('/api/settings', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-user-id': currentUser.id
                },
                body
              });

              let data = null;
              const contentType = res.headers.get('content-type') || '';
              if (contentType.includes('application/json')) {
                data = await res.json().catch(() => null);
              } else {
                const text = await res.text().catch(() => '');
                data = text ? { success: false, error: text.slice(0, 300) } : null;
              }

              if (!res.ok) {
                const statusMsg = res.status === 413
                  ? 'El archivo es demasiado grande para el servidor (límite de payload). Reduce imágenes embebidas en patrones o divide la importación.'
                  : (data?.error || `Error del servidor (${res.status}) al importar la configuración`);
                notify(statusMsg, 'error');
                return;
              }

              if (data?.success) {
                if (data.settings) setSettings(data.settings);
                if (data.imported?.activeOcrProvider || data.settings?.aiProvider) {
                  setOcrProvider(data.imported?.activeOcrProvider || data.settings?.aiProvider);
                }
                if (data.settings?.ocrKeys) {
                  setOcrProviderKeys(data.settings.ocrKeys);
                }
                if (Array.isArray(data.users)) {
                  setAdminUsersList(data.users);
                }
                if (Array.isArray(data.receiptPatterns)) {
                  setReceiptPatterns(data.receiptPatterns);
                }
                if (data.settings?.ocrEndpoints) {
                  setOcrEndpointsForm(prev => ({ ...prev, ...data.settings.ocrEndpoints }));
                }
                if (data.settings?.ocrModels) {
                  setOcrModelsForm(prev => ({ ...prev, ...data.settings.ocrModels }));
                }
                if (data.settings?.ocrThresholds) {
                  setOcrThresholdsForm(prev => ({
                    ...prev,
                    ...data.settings.ocrThresholds,
                    ocrConfidenceMin: data.settings.ocrConfidenceMin ?? prev.ocrConfidenceMin
                  }));
                }
                if (data.activeAdmin) {
                  const activeAdmin = data.activeAdmin;
                  setCurrentUser(prev => {
                    const merged = { ...(prev || {}), ...activeAdmin };
                    try {
                      localStorage.setItem('crediflux_user', JSON.stringify(merged));
                      localStorage.setItem('ricardo_user', JSON.stringify(merged));
                    } catch (e) {}
                    return merged;
                  });
                }
                const importedInfo = data.imported || {};
                const warningSuffix = Array.isArray(importedInfo.warnings) && importedInfo.warnings.length
                  ? ` (${importedInfo.warnings.length} avisos)`
                  : '';
                notify(
                  data.message ||
                  `Respaldo restaurado: ${importedInfo.tableCount || 0} tablas, ` +
                  `${importedInfo.skippedRows || 0} filas omitidas${warningSuffix}.`
                );
                await fetchAllData();
              } else {
                notify(data?.error || 'No se pudo importar la configuración', 'error');
              }
            } catch (err) {
              console.error('Error importando ajustes:', err);
              notify(`Error al importar configuraciones: ${err?.message || 'fallo de red o lectura del archivo'}`, 'error');
            } finally {
              if (importSettingsInputRef.current) importSettingsInputRef.current.value = '';
            }
          };

          return (
          <div className="max-w-6xl mx-auto space-y-5">
            <div>
              <h2 className="text-2xl font-bold text-slate-200 tracking-tight flex items-center gap-2">
                <span>{currentUser?.role === 'admin' ? 'Ajustes de Administrador' : 'Mi Cuenta y Licencia'}</span>
                <span className="text-xs px-2 py-0.5 rounded-full font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">CrediFlux Core</span>
              </h2>
              <p className="text-slate-400 text-sm leading-relaxed">
                {currentUser?.role === 'admin'
                  ? 'Panel exclusivo del administrador: registro y gestión de usuarios, supervisión de claves, licencias comerciales y configuración del motor multimodal de IA.'
                  : 'Plataforma unificada CrediFlux: administra tus credenciales y consulta el estado y vigencia de tu licencia.'}
              </p>
            </div>

            {/* BARRA DE CONSUMO DE LICENCIA */}
            <div className={settingsCardCls}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                <div>
                  <h4 className={settingsCardTitleCls}>
                    <Key className="w-4 h-4 text-emerald-400" />
                    Estado de Licencia
                  </h4>
                  <p className={`${settingsDescCls} mt-1`}>
                    Licencia: <strong className="text-emerald-400 font-mono">{currentUser?.licenseKey || 'MASTER-ADMIN'}</strong> • Plataforma: <strong className="text-slate-200">CrediFlux Core</strong>
                  </p>
                </div>
                <div className="text-right">
                  {currentUser?.role === 'admin' ? (
                    <span className="px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/30">
                      ADMINISTRADOR • ILIMITADO
                    </span>
                  ) : (
                    <span className={`px-3 py-1 rounded-full text-xs font-semibold ${licenseProgress.isExpired
                      ? 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                      : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                      }`}>
                      {licenseProgress.isExpired ? 'CADUCADA' : `${licenseProgress.daysLeft} DÍAS RESTANTES`}
                    </span>
                  )}
                </div>
              </div>

              {currentUser?.role !== 'admin' && (
                <div className="space-y-1.5 mt-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400 font-medium">Vigencia disponible:</span>
                    <span className={licenseProgress.isExpired ? 'text-rose-400 font-bold' : 'text-emerald-400 font-bold'}>
                      {licenseProgress.percent}% activo ({licenseProgress.daysLeft} de {licenseProgress.totalDays} días)
                    </span>
                  </div>
                  <div className="w-full bg-slate-800 rounded-full h-3 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${licenseProgress.isExpired
                        ? 'bg-rose-500'
                        : licenseProgress.percent < 25
                          ? 'bg-amber-400'
                          : 'bg-gradient-to-r from-emerald-500 to-teal-400'
                        }`}
                      style={{ width: `${licenseProgress.percent}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-xs text-slate-400 pt-1">
                    <span>Fecha de Asignación: {currentUser?.licenseAssignedAt ? new Date(currentUser.licenseAssignedAt).toLocaleDateString() : 'N/A'}</span>
                    <span>Fecha Límite: {currentUser?.licenseExpiresAt ? new Date(currentUser.licenseExpiresAt).toLocaleDateString() : 'N/A'}</span>
                  </div>
                </div>
              )}

              {currentUser?.role !== 'admin' && (
                <div className={`mt-4 p-3 rounded-xl border text-xs text-slate-300 ${settingsSubcardTheme}`}>
                  <div className="flex items-center gap-2 text-emerald-400 font-semibold mb-1">
                    <Phone className="w-3.5 h-3.5" />
                    <span>Contacto Administrador del Sistema:</span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Teléfono: <strong className="text-slate-200 font-medium">+58 412-6770824</strong> • Correo: <strong className="text-slate-200 font-medium">Oswaldoserrano18@gmail.com</strong>
                  </p>
                </div>
              )}
            </div>

            {/* USUARIO FINAL: INGRESAR NUEVA LICENCIA Y CAMBIAR CLAVE */}
            {currentUser?.role !== 'admin' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className={settingsCardCls}>
                  <h4 className={`${settingsCardTitleCls} mb-2`}>
                    <Key className="w-4 h-4 text-emerald-400" />
                    Activar Nueva Licencia
                  </h4>
                  <p className={`${settingsDescCls} mb-4`}>
                    Ingresa el código suministrado por el administrador para reactivar o extender tu sistema.
                  </p>

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        const res = await fetch('/api/auth', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            action: 'activate_license',
                            userId: currentUser.id,
                            licenseKey: renewLicenseKey
                          })
                        });
                        const d = await res.json();
                        if (d.success) {
                          notify('¡Licencia activada con éxito!');
                          setRenewLicenseKey('');
                          fetchAllData();
                        } else {
                          notify(d.error || 'Error al validar la licencia', 'error');
                        }
                      } catch (err) {
                        notify('Error de red', 'error');
                      }
                    }}
                    className="space-y-3"
                  >
                    <div>
                      <label htmlFor="renew-license-key" className="sr-only">Código de licencia</label>
                      <input
                        id="renew-license-key"
                        name="licenseKey"
                        type="text"
                        required
                        aria-label="Código de licencia"
                        autoComplete="off"
                        placeholder="RIC-XXXX-XXXX-XXXX"
                        value={renewLicenseKey}
                        onChange={(e) => setRenewLicenseKey(e.target.value)}
                        className={`${settingsInputCls} font-mono text-center font-semibold tracking-wide`}
                      />
                    </div>
                    <button
                      type="submit"
                      className={`${settingsPrimaryBtnCls} w-full`}
                    >
                      Validar & Activar Licencia
                    </button>
                  </form>
                </div>

                <div className={settingsCardCls}>
                  <h4 className={`${settingsCardTitleCls} mb-2`}>
                    <Lock className="w-4 h-4 text-emerald-400" />
                    Cambiar Mi Clave de Acceso
                  </h4>
                  <p className={`${settingsDescCls} mb-4`}>
                    Actualiza tu contraseña personal para acceder a tu sesión.
                  </p>

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const fd = new FormData(e.currentTarget);
                      const newPassword = fd.get('newPassword');
                      try {
                        const res = await fetch('/api/auth', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            action: 'change_password',
                            userId: currentUser.id,
                            newPassword
                          })
                        });
                        const d = await res.json();
                        if (d.success) {
                          notify('Contraseña cambiada con éxito');
                          e.target.reset();
                        } else {
                          notify(d.error || 'Error al cambiar contraseña', 'error');
                        }
                      } catch (err) {
                        notify('Error de red', 'error');
                      }
                    }}
                    className="space-y-3"
                  >
                    <div>
                      <input
                        type="password"
                        required
                        name="newPassword"
                        placeholder="Nueva contraseña (mínimo 4 caracteres)"
                        className={settingsInputCls}
                      />
                    </div>
                    <button
                      type="submit"
                      className={`${settingsSecondaryBtnCls} w-full`}
                    >
                      Actualizar Mi Contraseña
                    </button>
                  </form>
                </div>
              </div>
            )}

            {/* ========================================================= */}
            {/* VISTA EXCLUSIVA DE ADMINISTRADOR                          */}
            {/* ========================================================= */}
            {currentUser?.role === 'admin' && (
              <>
                {/* RESPALDO Y MIGRACIÓN DINÁMICA DEL SISTEMA */}
                <div className={`${settingsCardCls} space-y-4`}>
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <h3 className={settingsTitleCls}>
                        <FileText className="w-5 h-5 text-sky-400" />
                        Respaldo y Migración del Sistema (Snapshot Integral)
                      </h3>
                      <p className={`${settingsDescCls} mt-1`}>
                        El snapshot descubre automáticamente todas las tablas y configuraciones activas al momento de exportar. Incluye versión de esquema, timestamp y metadatos por módulo; los módulos futuros se incorporan sin cambios en el código.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 py-1">
                    <div className="p-2.5 rounded-xl bg-slate-800/40 border border-slate-700/50 text-xs text-slate-300 flex items-start gap-2">
                      <Users className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold text-slate-200 block">Descubrimiento dinámico</span>
                        <span className="text-xs text-slate-400">Tablas, columnas y relaciones se leen del catálogo de PostgreSQL.</span>
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-800/40 border border-slate-700/50 text-xs text-slate-300 flex items-start gap-2">
                      <Sparkles className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold text-slate-200 block">Restauración ordenada</span>
                        <span className="text-xs text-slate-400">Dependencias resueltas por llaves foráneas; padres antes que hijos.</span>
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-800/40 border border-slate-700/50 text-xs text-slate-300 flex items-start gap-2">
                      <CheckCircle className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold text-slate-200 block">Transacción atómica</span>
                        <span className="text-xs text-slate-400">Cualquier fallo revierte todos los cambios; módulos nuevos se conservan.</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={handleExportAdminSettings}
                      className={settingsSecondaryBtnCls}
                    >
                      Exportar Respaldo (.json)
                    </button>
                    <button
                      type="button"
                      onClick={() => importSettingsInputRef.current?.click()}
                      className={settingsPrimaryBtnCls}
                    >
                      Importar Respaldo (.json)
                    </button>
                    <input
                      ref={importSettingsInputRef}
                      type="file"
                      accept="application/json,.json"
                      onChange={handleImportAdminSettingsFile}
                      className="hidden"
                    />
                  </div>
                  <p className={settingsHelperCls}>
                    La importación valida versión y estructura, ignora tablas obsoletas, conserva los valores actuales de los módulos nuevos y aplica todos los cambios en una sola transacción con rollback completo ante cualquier error.
                  </p>
                </div>

              <div className="space-y-5">
                {/* 1. LISTADO DE USUARIOS FINALES + BOTÓN DE REGISTRAR NUEVO USUARIO */}
                <div className={settingsCardCls}>
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-4">
                    <div>
                      <h3 className={settingsTitleCls}>
                        <Users className="w-5 h-5 text-emerald-400" />
                        Usuarios del Sistema ({adminUsersList.filter(u => u.role !== 'admin').length})
                      </h3>
                      <p className={`${settingsDescCls} mt-1`}>
                        Supervisión integral de usuarios: gestión de credenciales, licencias comerciales y acceso unificado a CrediFlux.
                      </p>
                    </div>

                    <button type="button"
                      onClick={() => {
                        handleAdminGenerateLicense(1);
                        setNewUserModal(true);
                      }}
                      className={settingsPrimaryBtnCls}
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>Registrar Nuevo Usuario</span>
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className={`border-b-2 ${settingsTableTheadCls} ${settingsTableHeadCls}`}>
                        <tr>
                          <th className="py-3 px-4">Usuario / Nombre</th>
                          <th className="py-3 px-4">Clave de Acceso</th>
                          <th className="py-3 px-4">Licencia</th>
                          <th className="py-3 px-4">Caducidad</th>
                          <th className="py-3 px-4">Estado</th>
                          <th className="py-3 px-4 text-right">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {adminUsersList.map(u => {
                          const isExpired = checkIsExpired(u);
                          return (
                            <tr key={u.id} className="hover:bg-slate-800/20">
                              <td className="py-3.5 px-4">
                                <div className="text-sm font-semibold text-slate-200">{u.name}</div>
                                <span className="text-xs text-slate-400">@{u.username}</span>
                                {u.role === 'admin' && (
                                  <span className="ml-2 px-1.5 py-0.5 rounded text-xs font-semibold bg-amber-500/10 text-amber-400">ADMIN</span>
                                )}
                              </td>
                              <td className="py-3.5 px-4 font-mono text-emerald-400 font-semibold">
                                <div className="flex items-center gap-2">
                                  <span className="select-none">
                                    {revealedPassword?.userId === u.id && revealedPassword.password
                                      ? revealedPassword.password
                                      : revealedPassword?.userId === u.id && revealedPassword.loading
                                        ? 'Consultando…'
                                        : '••••••••'}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={!u.hasPassword}
                                    title={revealedPassword?.userId === u.id && revealedPassword.password ? 'Ocultar clave' : 'Ver clave'}
                                    aria-label={revealedPassword?.userId === u.id && revealedPassword.password ? 'Ocultar clave' : 'Ver clave'}
                                    aria-pressed={Boolean(revealedPassword?.userId === u.id && revealedPassword.password)}
                                    onClick={() => togglePassword(u)}
                                    className="inline-flex items-center justify-center p-1 rounded text-slate-400 hover:text-emerald-400 hover:bg-slate-700/50 transition-colors select-none disabled:opacity-40 disabled:cursor-not-allowed"
                                  >
                                    {revealedPassword?.userId === u.id && revealedPassword.loading
                                      ? <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                      : revealedPassword?.userId === u.id && revealedPassword.password
                                        ? <EyeOff className="w-3.5 h-3.5" />
                                        : <Eye className="w-3.5 h-3.5" />}
                                  </button>
                                </div>
                                {revealedPassword?.userId === u.id && revealedPassword.password && (
                                  <div className="mt-1 text-xs font-sans font-normal text-slate-400 normal-case">
                                    Se oculta automáticamente en 15 s
                                  </div>
                                )}
                                {revealedPassword?.userId === u.id && !revealedPassword.password && !revealedPassword.loading && revealedPassword.reason && (
                                  <div className="mt-1 text-xs font-sans font-normal text-amber-400 normal-case">
                                    {revealedPassword.reason === 'hash'
                                      ? 'Clave con hash: cámbiala para poder verla'
                                      : revealedPassword.reason === 'unavailable'
                                        ? 'Vista previa no configurada en el servidor'
                                        : 'No se pudo consultar la clave'}
                                  </div>
                                )}
                              </td>
                              <td className="py-3.5 px-4 font-mono font-bold text-slate-300">
                                {u.licenseKey || 'N/A'}
                              </td>
                              <td className="py-3.5 px-4 text-slate-300">
                                {u.role === 'admin' ? 'Vitalicio' : (u.licenseExpiresAt ? new Date(u.licenseExpiresAt).toLocaleDateString() : 'Sin fecha')}
                              </td>
                              <td className="py-3.5 px-4">
                                {u.role === 'admin' ? (
                                  <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                    Activo
                                  </span>
                                ) : (
                                  <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${isExpired
                                    ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20'
                                    : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                                    }`}>
                                    {isExpired ? 'CADUCADA' : 'ACTIVA'}
                                  </span>
                                )}
                              </td>
                              <td className="py-3.5 px-4 text-right">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  {u.role === 'admin' ? (
                                    <button type="button"
                                      onClick={() => setEditUserModal({ open: true, user: u, passwordOnly: true })}
                                      className={settingsTableBtnCls}
                                    >
                                      Editar clave
                                    </button>
                                  ) : (
                                    <button type="button"
                                      onClick={() => setEditUserModal({ open: true, user: u })}
                                      className={settingsTableBtnCls}
                                    >
                                      Editar
                                    </button>
                                  )}
                                  <button type="button"
                                    onClick={() => setPurgeModal({
                                      open: true,
                                      user: u,
                                      targets: { ...EMPTY_PURGE_TARGETS },
                                      filter: { period: 'all', day: '', month: '', year: '', until: '' },
                                      processing: false
                                    })}
                                    className={settingsTableDangerBtnCls}
                                    title="Vaciar datos (granular y por fecha)"
                                  >
                                    Vaciar
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 2. CONFIGURACIÓN DEL SISTEMA Y PROVEEDOR DE IA AUTOMÁTICO (SOLO ADMIN) */}
                {/* Los campos de 'Nombre de la empresa' y 'Capital asignado' fueron removidos como se solicitó */}
                <div className={`${settingsCardCls} space-y-4`}>
                  <div>
                    <h3 className={settingsTitleCls}>
                      <Shield className="w-5 h-5 text-emerald-400" />
                      Parámetros Generales & Asignación Automática de IA
                    </h3>
                    <p className={`${settingsDescCls} mt-1`}>
                      El motor de Inteligencia Artificial que configures aquí se aplicará de forma automática y transparente a todos los usuarios del sistema sin que ellos deban configurarlo.
                    </p>
                  </div>

                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const fd = new FormData(e.currentTarget);
                      const selectedProvider = String(fd.get('aiProvider') || ocrProvider);
                      // Sólo se envía lo que el admin escribió en esta sesión; una
                      // clave ausente significa "conservar la guardada".
                      const typedOcrKeys = {};
                      ['openai', 'gemini', 'ocrspace'].forEach((key) => {
                        const typed = String(ocrProviderKeys[key] || '').trim();
                        if (typed) typedOcrKeys[key] = typed;
                      });
                      if (ocrClearKey && !typedOcrKeys[ocrClearKey]) typedOcrKeys[ocrClearKey] = '';
                      const payload = {
                        aiProvider: selectedProvider,
                        ...(Object.keys(typedOcrKeys).length > 0 ? { ocrKeys: typedOcrKeys } : {}),
                        ocrEndpoints: ocrEndpointsForm,
                        ocrModels: ocrModelsForm,
                        ocrThresholds: ocrThresholdsForm,
                        ocrConfidenceMin: Number(ocrThresholdsForm.ocrConfidenceMin) || 0.8
                      };

                      try {
                        const res = await fetch('/api/settings', {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            'x-user-id': currentUser.id
                          },
                          body: JSON.stringify(payload)
                        });
                        const d = await res.json();
                        if (d.success) {
                          setOcrProviderKeys({ openai: '', gemini: '', ocrspace: '', tesseract: '' });
                          setOcrClearKey(null);
                          notify('Parámetros de administración y motor de IA guardados');
                          fetchAllData();
                        } else {
                          notify(d.error || 'Error al guardar', 'error');
                        }
                      } catch (err) {
                        notify('Error de red', 'error');
                      }
                    }}
                    className="space-y-4"
                  >
                    {/* MOTOR OCR (Asignación centralizada exclusiva del Admin) */}
                    <div className="p-4 rounded-xl bg-teal-500/5 border border-teal-500/20 space-y-3">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-teal-400" />
                        <h4 className="text-sm font-semibold text-slate-200">MOTOR OCR (Asignación Automática Global con Respaldo)</h4>
                      </div>

                      {settings?.ocrConfigured === false && (
                        <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-100 leading-relaxed">
                          <strong className="font-bold text-amber-300">Servicio OCR sin configurar.</strong> Selecciona un motor y, si lo requiere, guarda su API Key. La configuración se aplicará a todos los usuarios; mientras tanto, el registro de comprobantes devolverá un error indicando que el administrador debe configurar el servicio OCR.
                        </div>
                      )}

                      {(() => {
                        const provider = ['openai', 'gemini', 'ocrspace', 'tesseract'].includes(ocrProvider) ? ocrProvider : 'openai';
                        const providerNeedsEditableKey = provider === 'ocrspace' || provider === 'openai' || provider === 'gemini';
                        const isInternalNoKeyProvider = provider === 'tesseract';
                        const internalLicense = settings?.internalOcrLicenses?.[provider];
                        const internalLicenseLabel = internalLicense?.label
                          || 'Licencia interna: No requerida (motor local integrado, sin límites de API)';
                        const currentKey = String(ocrProviderKeys?.[provider] || '');
                        const savedKeyHint = String(ocrKeyHints?.[provider] || '');
                        const hasCurrentKey = Boolean(currentKey || savedKeyHint);

                        return (
                          <>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <label className={settingsLabelCls}>Proveedor OCR activo</label>
                                <select
                                  name="aiProvider"
                                  value={provider}
                                  onChange={(e) => {
                                    setOcrProvider(e.target.value);
                                    setOcrConnectionTest({ status: 'idle', message: '' });
                                  }}
                                  className={settingsInputCls}
                                >
                                  <option value="ocrspace">OCR.space (API)</option>
                                  <option value="openai">OpenAI (GPT-4o-mini Vision)</option>
                                  <option value="gemini">Google Gemini (Gemini 1.5 Flash)</option>
                                  <option value="tesseract">Tesseract.js (Motor Local Gratuito, sin API)</option>
                                </select>
                                <p className={`${settingsHelperCls} mt-1`}>
                                  Al cambiar de proveedor se autocompleta su propia credencial/configuración guardada. Si un proveedor falla o alcanza su límite, cambia de proveedor y guarda para continuar.
                                </p>
                              </div>

                              <div>
                                {isInternalNoKeyProvider ? (
                                  <div className="h-full rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3">
                                    <div className="flex items-center gap-2 mb-1">
                                      <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                                      <span className="text-xs font-bold text-emerald-400 uppercase tracking-wide">Licencia interna activa</span>
                                    </div>
                                    <p className="text-xs text-emerald-100/90 leading-relaxed">{internalLicenseLabel}</p>
                                    <p className="text-xs text-emerald-200/70 mt-1">No requiere API key. Lista para usarse y probarse de inmediato.</p>
                                  </div>
                                ) : (
                                  <>
                                    <label className={settingsLabelCls}>
                                      API Key{savedKeyHint ? ` • Guardada (${savedKeyHint})` : ''}
                                    </label>
                                    <input
                                      type="password"
                                      name="ocrProviderApiKey"
                                      value={currentKey}
                                      onChange={(e) => {
                                        const value = e.target.value;
                                        setOcrProviderKeys(prev => ({ ...prev, [provider]: value }));
                                        setOcrClearKey(null);
                                        setOcrConnectionTest({ status: 'idle', message: '' });
                                      }}
                                      placeholder={
                                        savedKeyHint || (provider === 'ocrspace'
                                          ? 'Clave de OCR.space'
                                          : provider === 'gemini'
                                            ? 'AIza...'
                                            : 'sk-...')
                                      }
                                      autoComplete="new-password"
                                      className={settingsInputCls}
                                    />
                                    <div className="flex flex-wrap items-center gap-3 mt-1">
                                      <p className={settingsHelperCls}>
                                        {hasCurrentKey
                                          ? 'Deja el campo vacío para conservar la clave guardada, o escribe una nueva para reemplazarla.'
                                          : 'La clave se guardará cifrada y se usará de forma global para todos los usuarios.'}
                                      </p>
                                      {savedKeyHint && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOcrClearKey(provider);
                                            setOcrProviderKeys(prev => ({ ...prev, [provider]: '' }));
                                            setOcrConnectionTest({ status: 'idle', message: '' });
                                          }}
                                          className="text-xs font-semibold text-rose-400 hover:text-rose-300 underline underline-offset-2"
                                        >
                                          Quitar clave guardada
                                        </button>
                                      )}
                                    </div>
                                  </>
                                )}
                              </div>
                            </div>

                            {/* Acción de verificación previa a la persistencia */}
                            <div className="flex flex-wrap items-center gap-3">
                              <button
                                type="button"
                                disabled={testingConnection}
                                onClick={async () => {
                                  setTestingConnection(true);
                                  setOcrConnectionTest({ status: 'testing', message: 'Probando conexión...' });
                                  const started = performance.now();
                                  const controller = new AbortController();
                                  const timeoutId = setTimeout(() => controller.abort(), 55000);
                                  try {
                                    const res = await fetch('/api/settings', {
                                      method: 'POST',
                                      headers: {
                                        'Content-Type': 'application/json',
                                        'x-user-id': currentUser.id
                                      },
                                      body: JSON.stringify({
                                        testProviderConnection: provider,
                                        testApiKey: providerNeedsEditableKey ? String(ocrProviderKeys?.[provider] || '').trim() : ''
                                      }),
                                      signal: controller.signal
                                    });
                                    const rawBody = await res.text();
                                    let d = null;
                                    try {
                                      d = rawBody ? JSON.parse(rawBody) : null;
                                    } catch {
                                      d = null;
                                    }
                                    const clientMs = Math.round(performance.now() - started);
                                    if (!d) {
                                      const fallback = res.status === 504
                                        ? 'El servidor agotó el tiempo de ejecución (timeout de Vercel). Verifica el worker y los traineddata de Tesseract.js.'
                                        : `Respuesta inválida del servidor (HTTP ${res.status})`;
                                      setOcrConnectionTest({ status: 'error', message: `${fallback} • ${clientMs} ms` });
                                      return;
                                    }
                                    const responseMs = Number.isFinite(d.responseTimeMs) ? d.responseTimeMs : clientMs;
                                    const baseMsg = d.success ? (d.message || `Conexión exitosa con ${provider}`) : (d.error || 'Fallo de conexión');
                                    setOcrConnectionTest({
                                      status: d.success ? 'success' : 'error',
                                      message: `${baseMsg} • ${responseMs} ms`
                                    });
                                  } catch (err) {
                                    const clientMs = Math.round(performance.now() - started);
                                    const msg = err?.name === 'AbortError'
                                      ? 'La prueba superó 55 s sin respuesta del servidor (posible bloqueo del worker OCR)'
                                      : 'Error de red al probar la conexión';
                                    setOcrConnectionTest({ status: 'error', message: `${msg} • ${clientMs} ms` });
                                  } finally {
                                    clearTimeout(timeoutId);
                                    setTestingConnection(false);
                                  }
                                }}
                                className={`${settingsSecondaryBtnCls} whitespace-nowrap`}
                              >
                                {testingConnection ? 'Probando conexión...' : 'Probar Conexión'}
                              </button>

                              {isInternalNoKeyProvider && (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-xs font-semibold text-emerald-400">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                                  Configuración interna aplicada automáticamente
                                </span>
                              )}

                              {ocrConnectionTest.status !== 'idle' && (
                                <p className={`text-xs font-semibold ${ocrConnectionTest.status === 'success' ? 'text-emerald-400' : ocrConnectionTest.status === 'testing' ? 'text-slate-300' : 'text-rose-400'}`}>
                                  {ocrConnectionTest.status === 'testing'
                                    ? 'Probando conexión y validando el proveedor seleccionado...'
                                    : `${ocrConnectionTest.status === 'success' ? '✓ Éxito' : '✗ Error'}: ${ocrConnectionTest.message}`}
                                </p>
                              )}
                            </div>

                            {/* Parámetros Avanzados del Motor OCR (Endpoints, Modelos y Umbrales) */}
                            <div className="pt-2 border-t border-teal-500/20">
                              <button
                                type="button"
                                onClick={() => setOcrAdvancedOpen(!ocrAdvancedOpen)}
                                className="text-xs font-semibold text-teal-300 hover:text-teal-200 flex items-center gap-1.5 transition-colors"
                              >
                                <span>{ocrAdvancedOpen ? '▼ Ocultar Parámetros Avanzados de OCR' : '► Configurar Endpoints, Modelos y Umbrales de Validación'}</span>
                              </button>

                              {ocrAdvancedOpen && (
                                <div className="mt-3 p-3.5 rounded-xl bg-slate-800/50 border border-teal-500/20 space-y-3.5">
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div>
                                      <label className={settingsLabelCls}>Endpoint API ({provider})</label>
                                      <input
                                        type="text"
                                        value={ocrEndpointsForm[provider] || ''}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setOcrEndpointsForm(prev => ({ ...prev, [provider]: val }));
                                        }}
                                        placeholder={
                                          provider === 'openai' ? 'https://api.openai.com/v1/chat/completions' :
                                          provider === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta/models' :
                                          provider === 'ocrspace' ? 'https://api.ocr.space/parse/image' : 'local'
                                        }
                                        className={settingsInputCls}
                                      />
                                      <p className={`${settingsHelperCls} mt-1`}>Endpoint HTTP del motor o proxy de inferencia.</p>
                                    </div>
                                    <div>
                                      <label className={settingsLabelCls}>Modelo / Motor Seleccionado ({provider})</label>
                                      <input
                                        type="text"
                                        value={ocrModelsForm[provider] || ''}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setOcrModelsForm(prev => ({ ...prev, [provider]: val }));
                                        }}
                                        placeholder={
                                          provider === 'openai' ? 'gpt-4o-mini' :
                                          provider === 'gemini' ? 'gemini-1.5-flash' :
                                          provider === 'ocrspace' ? 'Engine2' : 'spa+eng'
                                        }
                                        className={settingsInputCls}
                                      />
                                      <p className={`${settingsHelperCls} mt-1`}>Identificador del modelo multimodal o motor de lectura.</p>
                                    </div>
                                  </div>

                                  <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t ${settingsModalBorderCls}`}>
                                    <div>
                                      <label className={settingsLabelCls}>
                                        Umbral Mínimo de Confianza ({Math.round((Number(ocrThresholdsForm.ocrConfidenceMin) || 0.8) * 100)}%)
                                      </label>
                                      <input
                                        type="range"
                                        min="0.5"
                                        max="0.99"
                                        step="0.05"
                                        value={ocrThresholdsForm.ocrConfidenceMin ?? 0.8}
                                        onChange={(e) => {
                                          const val = parseFloat(e.target.value);
                                          setOcrThresholdsForm(prev => ({ ...prev, ocrConfidenceMin: val }));
                                        }}
                                        className="w-full accent-teal-400 cursor-pointer"
                                      />
                                      <p className={`${settingsHelperCls} mt-1`}>Mínima certeza estadística para validar el comprobante automáticamente.</p>
                                    </div>
                                    <div className="flex flex-col justify-center space-y-2">
                                      <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300">
                                        <input
                                          type="checkbox"
                                          checked={ocrThresholdsForm.requireReferenceMatch !== false}
                                          onChange={(e) => {
                                            const checked = e.target.checked;
                                            setOcrThresholdsForm(prev => ({ ...prev, requireReferenceMatch: checked }));
                                          }}
                                          className="rounded border-slate-700 text-teal-500 focus:ring-teal-500 bg-slate-950"
                                        />
                                        <span>Exigir formato de referencia según patrón bancario</span>
                                      </label>
                                      <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300">
                                        <input
                                          type="checkbox"
                                          checked={Boolean(ocrThresholdsForm.strictBankMatch)}
                                          onChange={(e) => {
                                            const checked = e.target.checked;
                                            setOcrThresholdsForm(prev => ({ ...prev, strictBankMatch: checked }));
                                          }}
                                          className="rounded border-slate-700 text-teal-500 focus:ring-teal-500 bg-slate-950"
                                        />
                                        <span>Validación estricta de banco emisor registrado</span>
                                      </label>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>

                            <p className={settingsHelperCls}>
                              El proveedor seleccionado se aplica al escáner de comprobantes y devuelve una estructura estandarizada (texto, monto, referencia, fecha y banco). Las credenciales se guardan por proveedor de forma independiente para permitir failover inmediato.
                            </p>
                          </>
                        );
                      })()}
                    </div>

                    <button
                      type="submit"
                      className={`${settingsPrimaryBtnCls} w-full`}
                    >
                      Guardar Parámetros de Administrador & IA
                    </button>
                  </form>
                </div>

                {/* 3. CONFIGURACIÓN GLOBAL DE NIVELES DE CONFIANZA DE CLIENTES */}
                {(() => {
                  const trustConfig = getTrustLevelConfig(settings);
                  const levelCards = [
                    {
                      key: 'alto',
                      icon: CheckCircle,
                      tone: 'emerald',
                      thresholdName: 'altoMaxDelayDays',
                      thresholdLabel: 'Días máximos de retraso permitidos'
                    },
                    {
                      key: 'medio',
                      icon: Clock,
                      tone: 'blue',
                      thresholdName: 'mediaMaxDelayDays',
                      thresholdLabel: 'Días máximos para retraso leve'
                    },
                    {
                      key: 'riesgoso',
                      icon: AlertTriangle,
                      tone: 'rose',
                      thresholdName: 'riesgoMaxDelayDays',
                      thresholdLabel: 'Días de retraso que activan el riesgo'
                    }
                  ];
                  const toneClasses = {
                    emerald: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
                    blue: 'text-blue-400 bg-blue-500/10 border-blue-500/20',
                    rose: 'text-rose-400 bg-rose-500/10 border-rose-500/20'
                  };

                  return (
                    <div className={`${settingsCardCls} space-y-4`}>
                      <div>
                        <h3 className={settingsTitleCls}>
                          <ShieldCheck className="w-5 h-5 text-emerald-400" />
                          Configuración de Niveles de Confianza
                        </h3>
                        <p className={`${settingsDescCls} mt-1`}>
                          Define las reglas globales aplicadas automáticamente al módulo de Clientes. Los cambios afectan a todos los usuarios del sistema.
                        </p>
                      </div>

                      <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-relaxed text-amber-400/90">
                        Regla fija del sistema: si un cliente tiene cuotas vencidas sin pagar, se clasifica automáticamente como <strong>Riesgosa</strong>, sin importar los umbrales configurados.
                      </div>

                      <form
                        key={JSON.stringify(trustConfig)}
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const fd = new FormData(e.currentTarget);
                          const payload = {
                            trustLevelConfig: {
                              levels: {
                                alto: { label: fd.get('altoLabel'), description: fd.get('altoDescription') },
                                medio: { label: fd.get('medioLabel'), description: fd.get('medioDescription') },
                                riesgoso: { label: fd.get('riesgosoLabel'), description: fd.get('riesgosoDescription') }
                              },
                              thresholds: {
                                altoMaxDelayDays: fd.get('altoMaxDelayDays'),
                                mediaMaxDelayDays: fd.get('mediaMaxDelayDays'),
                                riesgoMaxDelayDays: fd.get('riesgoMaxDelayDays')
                              }
                            }
                          };

                          try {
                            const res = await fetch('/api/settings', {
                              method: 'POST',
                              headers: {
                                'Content-Type': 'application/json',
                                'x-user-id': currentUser.id
                              },
                              body: JSON.stringify(payload)
                            });
                            const d = await res.json();
                            if (d.success) {
                              notify('Niveles de confianza actualizados globalmente');
                              fetchAllData();
                            } else {
                              notify(d.error || 'Error al guardar los niveles de confianza', 'error');
                            }
                          } catch (err) {
                            notify('Error de red al guardar los niveles de confianza', 'error');
                          }
                        }}
                        className="space-y-4"
                      >
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                          {levelCards.map(card => {
                            const Icon = card.icon;
                            const level = trustConfig.levels[card.key];
                            return (
                              <div key={card.key} className={`rounded-xl border p-4 space-y-3 ${settingsSubcardTheme}`}>
                                <div className="flex items-center gap-2">
                                  <span className={`p-1.5 rounded-lg border ${toneClasses[card.tone]}`}>
                                    <Icon className="w-4 h-4" />
                                  </span>
                                  <h4 className={settingsCardTitleCls}>{level.label}</h4>
                                </div>

                                <div>
                                  <label className={settingsLabelCls}>Nombre del nivel</label>
                                  <input
                                    type="text"
                                    name={`${card.key}Label`}
                                    defaultValue={level.label}
                                    maxLength={32}
                                    className={settingsInputCls}
                                  />
                                </div>

                                <div>
                                  <label className={settingsLabelCls}>Regla / descripción</label>
                                  <textarea
                                    name={`${card.key}Description`}
                                    defaultValue={level.description}
                                    rows={3}
                                    maxLength={240}
                                    className={settingsTextareaCls}
                                  />
                                </div>

                                <div>
                                  <label className={settingsLabelCls}>{card.thresholdLabel}</label>
                                  <div className="relative">
                                    <input
                                      type="number"
                                      name={card.thresholdName}
                                      defaultValue={trustConfig.thresholds[card.thresholdName]}
                                      min="0"
                                      max={card.key === 'riesgoso' ? 365 : 120}
                                      className={`${settingsInputCls} pr-14 font-semibold`}
                                    />
                                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">días</span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        <div className="flex justify-end pt-1">
                          <button
                            type="submit"
                            className={settingsPrimaryBtnCls}
                          >
                            <Save className="w-4 h-4" />
                            <span>Guardar Niveles de Confianza</span>
                          </button>
                        </div>
                      </form>
                    </div>
                  );
                })()}

                {/* 4. BASE DE DATOS DE PATRONES DE COMPROBANTES PARA VALIDACIÓN CRUZADA OCR */}
                <div className={`${settingsCardCls} space-y-4`}>
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div>
                      <h3 className={settingsTitleCls}>
                        <Building className="w-5 h-5 text-emerald-400" />
                        Base de Patrones de Comprobantes (Validación Cruzada OCR)
                      </h3>
                      <p className={`${settingsDescCls} mt-1`}>
                        Carga capturas modelo y bancos emisores oficiales para comparar y asegurar la identificación exacta del banco y montos en el OCR.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => openPatternModal()}
                      className={settingsPrimaryBtnCls}
                    >
                      <Plus className="w-4 h-4" />
                      <span>Cargar Nuevo Patrón</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {receiptPatterns.length === 0 ? (
                      <div className="col-span-full py-8 text-center text-slate-400 text-xs">
                        No hay patrones registrados. Registra uno para entrenar la validación cruzada.
                      </div>
                    ) : (
                      patternPaging.items.map(pat => (
                        <div
                          key={pat.id}
                          className={`p-4 rounded-xl border flex flex-col justify-between space-y-3 ${settingsSubcardTheme}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center font-semibold text-emerald-400 text-xs">
                                {pat.bankName.slice(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <h4 className="text-sm font-semibold text-slate-200">{pat.bankName}</h4>
                                  <span className={`px-1.5 py-0.5 rounded text-xs font-semibold border ${
                                    pat.isActive !== false
                                      ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                      : 'bg-slate-800/40 text-slate-400 border-slate-700'
                                  }`}>
                                    {pat.isActive !== false ? 'ACTIVO' : 'INACTIVO'}
                                  </span>
                                </div>
                                <span className="text-xs text-slate-400 block font-mono">
                                  Ref: {pat.referenceFormat || '6-12 dígitos'}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openPatternModal(pat)}
                                title="Editar patrón"
                                className="p-1.5 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-sky-500/20 text-slate-400 hover:text-sky-400 transition-colors"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteReceiptPattern(pat.id)}
                                title="Eliminar patrón"
                                className="p-1.5 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          <PatternImage
                            src={pat.imageUrl}
                            alt={`Comprobante patrón ${pat.bankName}`}
                            className="w-full max-w-full h-auto max-h-32 object-contain"
                            wrapperClassName="min-w-0 rounded-xl overflow-hidden border border-slate-700/50 min-h-[3rem] bg-slate-800/40 flex items-center justify-center"
                          />

                          <div className="space-y-1 text-xs text-slate-400">
                            {pat.notes && <p className="italic text-slate-300">"{pat.notes}"</p>}
                            {pat.keywords && pat.keywords.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-1">
                                {pat.keywords.map((kw, i) => (
                                  <span key={i} className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-xs border border-slate-700">
                                    {kw}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                  <PaginationControls paging={patternPaging} label="patrones" themeDark={themeDark} />
                </div>
              </div>
              </>
            )}
          </div>
              );
            })()}
      </main>

      {/* ============================================================== */}
      {/* MODAL: REGISTRAR NUEVO USUARIO (INCORPORADO DENTRO DE ADMIN)   */}
      {/* ============================================================== */}
      {newUserModal && (
        <div role="dialog" aria-modal="true" aria-label="Nuevo usuario" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className={`w-full max-w-lg ${settingsModalCls} border rounded-2xl p-5 sm:p-6 shadow-2xl max-h-[90dvh] overflow-y-auto`}>
            <div className={`flex items-center justify-between pb-3 border-b ${settingsModalBorderCls}`}>
              <div>
                <h3 className="text-base font-semibold text-slate-200">Registrar Nuevo Usuario</h3>
                <p className={`${settingsDescCls} mt-1`}>Crea un usuario para operar bajo el núcleo unificado de CrediFlux.</p>
              </div>
              <button type="button"
                onClick={() => setNewUserModal(false)}
                className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAdminRegisterUser} className="space-y-3 mt-4">
              <div>
                <label htmlFor="new-user-name" className={settingsLabelCls}>Nombre y Apellido *</label>
                <input
                  id="new-user-name"
                  name="name"
                  type="text"
                  required
                  autoComplete="name"
                  placeholder="Ej. Roberto Sánchez"
                  value={newUserForm.name}
                  onChange={(e) => setNewUserForm({ ...newUserForm, name: e.target.value })}
                  className={settingsInputCls}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-user-username" className={settingsLabelCls}>Usuario de Acceso *</label>
                  <input
                    id="new-user-username"
                    name="username"
                    type="text"
                    required
                    autoComplete="username"
                    placeholder="roberto18"
                    value={newUserForm.username}
                    onChange={(e) => setNewUserForm({ ...newUserForm, username: e.target.value })}
                    className={settingsInputCls}
                  />
                </div>
                <div>
                  <label htmlFor="new-user-password" className={settingsLabelCls}>Clave de Acceso *</label>
                  <input
                    id="new-user-password"
                    name="password"
                    type="password"
                    required
                    autoComplete="new-password"
                    placeholder="Contraseña"
                    value={newUserForm.password}
                    onChange={(e) => setNewUserForm({ ...newUserForm, password: e.target.value })}
                    className={`${settingsInputCls} font-mono`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-user-phone" className={settingsLabelCls}>Teléfono</label>
                  <input
                    id="new-user-phone"
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    placeholder="+58 414-1234567"
                    value={newUserForm.phone}
                    onChange={(e) => setNewUserForm({ ...newUserForm, phone: e.target.value })}
                    className={settingsInputCls}
                  />
                </div>
                <div>
                  <label htmlFor="new-user-address" className={settingsLabelCls}>Dirección</label>
                  <input
                    id="new-user-address"
                    name="address"
                    type="text"
                    autoComplete="street-address"
                    placeholder="Dirección del cliente..."
                    value={newUserForm.address}
                    onChange={(e) => setNewUserForm({ ...newUserForm, address: e.target.value })}
                    className={settingsInputCls}
                  />
                </div>
              </div>

              <div className={`p-3.5 rounded-xl border border-emerald-500/30 space-y-2.5 ${settingsSubcardTheme}`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-emerald-400">Generación de Licencia Automática:</span>
                  <button
                    type="button"
                    onClick={() => handleAdminGenerateLicense(newUserForm.licenseDurationMonths)}
                    className="text-xs font-medium text-teal-300 hover:underline flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" /> Generar otra
                  </button>
                </div>
                <input
                  type="text"
                  value={newUserForm.assignedLicenseKey}
                  onChange={(e) => setNewUserForm({ ...newUserForm, assignedLicenseKey: e.target.value })}
                  placeholder="RIC-XXXX-XXXX-XXXX"
                  className={`${settingsInputCls} text-emerald-400 font-mono font-semibold text-center tracking-wide`}
                />

                <div className="flex items-center justify-between text-xs text-slate-300">
                  <span className="font-medium">Asignar Vigencia Inicial:</span>
                  <select
                    value={newUserForm.licenseDurationMonths}
                    onChange={(e) => {
                      const m = parseInt(e.target.value, 10);
                      handleAdminGenerateLicense(m);
                    }}
                    className={`h-10 px-3 rounded-xl border text-sm font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                  >
                    <option value={1}>1 Mes</option>
                    <option value={2}>2 Meses</option>
                    <option value={3}>3 Meses</option>
                    <option value={6}>6 Meses</option>
                    <option value={12}>12 Meses (1 Año)</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNewUserModal(false)}
                  className={settingsSecondaryBtnCls}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className={settingsPrimaryBtnCls}
                >
                  Registrar Usuario
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: ADMIN EDITA USUARIO FINAL & SU LICENCIA                 */}
      {/* ============================================================== */}
      {editUserModal.open && editUserModal.user && (
        <div role="dialog" aria-modal="true" aria-label="Editar usuario" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className={`w-full max-w-md ${settingsModalCls} border rounded-2xl p-5 sm:p-6 shadow-2xl max-h-[90dvh] overflow-y-auto`}>
            <div className={`flex items-center justify-between pb-3 border-b ${settingsModalBorderCls}`}>
              <h3 className="text-base font-semibold text-slate-200">
                {editUserModal.passwordOnly ? 'Editar Clave del Administrador' : 'Editar Usuario y Licencia CrediFlux'}
              </h3>
              <button type="button"
                onClick={() => setEditUserModal({ open: false, user: null })}
                className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const payload = editUserModal.passwordOnly
                  ? {
                      targetUserId: editUserModal.user.id,
                      updateUserAction: 'edit',
                      updatedPassword: fd.get('password')
                    }
                  : {
                      targetUserId: editUserModal.user.id,
                      updateUserAction: 'edit',
                      updatedName: fd.get('name'),
                      updatedPassword: fd.get('password'),
                      updatedLicenseKey: fd.get('licenseKey'),
                      updatedMonths: fd.get('months')
                    };
                try {
                  const res = await fetch('/api/settings', {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      'x-user-id': currentUser.id
                    },
                    body: JSON.stringify(payload)
                  });
                  const d = await res.json();
                  if (d.success) {
                    notify(editUserModal.passwordOnly ? 'Clave del Administrador actualizada' : 'Usuario y licencia actualizados en CrediFlux');
                    setEditUserModal({ open: false, user: null });
                    fetchAllData();
                  } else {
                    notify(d.error || 'Error al actualizar', 'error');
                  }
                } catch (err) {
                  notify('Error de red', 'error');
                }
              }}
              className="space-y-3 mt-4"
            >
              {editUserModal.passwordOnly ? (
                <div>
                  <label className={settingsLabelCls}>Nueva Clave de Acceso</label>
                  <input
                    type="password"
                    name="password"
                    autoComplete="new-password"
                    required
                    minLength={4}
                    className={`${settingsInputCls} font-mono`}
                  />
                  <p className={`${settingsHelperCls} mt-1`}>Mínimo 4 caracteres. La clave se aplica de inmediato y podrá revelarse desde la tabla de usuarios.</p>
                </div>
              ) : (
                <>
              <div>
                <label className={settingsLabelCls}>Nombre y Apellido</label>
                <input
                  type="text"
                  name="name"
                  defaultValue={editUserModal.user.name}
                  required
                  className={settingsInputCls}
                />
              </div>

              <div>
                <label className={settingsLabelCls}>Clave de Acceso</label>
                <input
                  type="password"
                  name="password"
                  autoComplete="new-password"
                  required
                  minLength={4}
                  className={`${settingsInputCls} font-mono`}
                />
              </div>

              <div>
                <label className={settingsLabelCls}>Clave de Licencia</label>
                <input
                  type="text"
                  name="licenseKey"
                  defaultValue={editUserModal.user.licenseKey}
                  required
                  className={`${settingsInputCls} font-mono font-semibold text-emerald-400`}
                />
              </div>

              <div>
                <label className={settingsLabelCls}>Extender Vigencia (Meses a sumar desde hoy)</label>
                <select
                  name="months"
                  defaultValue={editUserModal.user.licenseDurationMonths || 1}
                  className={settingsInputCls}
                >
                  <option value={1}>1 Mes</option>
                  <option value={2}>2 Meses</option>
                  <option value={3}>3 Meses</option>
                  <option value={6}>6 Meses</option>
                  <option value={12}>12 Meses (1 Año)</option>
                </select>
              </div>
                </>
              )}

              <div className="pt-2 flex justify-between gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (confirm(`¿Eliminar usuario ${editUserModal.user.username}?`)) {
                      const res = await fetch('/api/settings', {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          'x-user-id': currentUser.id
                        },
                        body: JSON.stringify({
                          targetUserId: editUserModal.user.id,
                          updateUserAction: 'delete'
                        })
                      });
                      const d = await res.json();
                      if (d.success) {
                        notify('Usuario eliminado');
                        setEditUserModal({ open: false, user: null });
                        fetchAllData();
                      }
                    }
                  }}
                  className={`${settingsDangerBtnCls} px-3`}
                >
                  Eliminar
                </button>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditUserModal({ open: false, user: null })}
                    className={settingsSecondaryBtnCls}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className={settingsPrimaryBtnCls}
                  >
                    Guardar
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: HISTORIAL DE PAGOS (ABONOS Y CUOTAS REGISTRADAS)       */}
      {/* ============================================================== */}
      {historyModal && (() => {
        const parseDateOnly = (value) => {
          if (!value) return null;
          const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
          if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
          const parsed = new Date(value);
          return Number.isNaN(parsed.getTime()) ? null : parsed;
        };

        const formatDate = (date) => {
          if (!date) return '—';
          return date.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric' });
        };

        const loansById = (loans || []).reduce((acc, l) => { acc[l.id] = l; return acc; }, {});
        const fallbackBcv = Number(dolarRates?.oficial) || 0;

        const toRow = (p) => {
          const loan = loansById[p.loanId];
          const usd = Number(p.amount) || 0;
          const rate = Number(p.bcvRate) || fallbackBcv;
          const bs = p.amountBs != null ? Number(p.amountBs) : (rate > 0 ? usd * rate : 0);
          const dateObj = parseDateOnly(p.date) || parseDateOnly(p.createdAt);
          const cuotaLabel = p.metadata?.cashPaymentType === 'capital'
            ? 'Abono a capital'
            : p.metadata?.cashPaymentType === 'interest_only'
              ? 'Pago de intereses'
              : p.installmentNumber === 'total' || p.installmentNumber === 'all'
                ? 'Pago total'
                : (p.installmentNumber != null ? `Cuota #${p.installmentNumber}` : 'Abono');
          return { payment: p, loan, dateObj, usd, bs, rate, cuotaLabel };
        };
        const sortRows = (rows) => rows.sort((a, b) => {
          const ta = a.dateObj?.getTime() || 0;
          const tb = b.dateObj?.getTime() || 0;
          if (tb !== ta) return tb - ta;
          return String(b.payment.createdAt || '').localeCompare(String(a.payment.createdAt || ''));
        });

        const serverData = historyServer.data;
        const serverPagination = serverData?.pagination;
        const term = debouncedHistorySearch.trim().toLowerCase();
        // Con paginación server-side el navegador no filtra ni corta: sólo pinta
        // la página que devolvió el endpoint (búsqueda y ventana incluidas).
        const historyRows = sortRows((serverData?.payments || payments || []).map(toRow));
        const filteredRows = serverData
          ? historyRows
          : term
            ? historyRows.filter(row =>
                (row.payment.clientName || '').toLowerCase().includes(term)
                || (row.loan?.productName || '').toLowerCase().includes(term)
                || (row.payment.reference || '').toLowerCase().includes(term)
                || (row.payment.method || '').toLowerCase().includes(term)
                || (row.cuotaLabel || '').toLowerCase().includes(term)
              )
            : historyRows;
        const historyPaging = serverPagination
          ? {
              items: filteredRows,
              page: serverPagination.page,
              setPage: (updater) => setHistoryServerPage(prev => (
                typeof updater === 'function' ? updater(prev) : updater
              )),
              totalPages: serverPagination.totalPages,
              total: serverPagination.total,
              from: serverPagination.from,
              to: serverPagination.to,
            }
          : historyPagingController.slice(filteredRows);

        const totalUsd = serverData?.summary ? Number(serverData.summary.totalUsd) || 0 : filteredRows.reduce((sum, r) => sum + r.usd, 0);
        const totalBs = serverData?.summary ? Number(serverData.summary.totalBs) || 0 : filteredRows.reduce((sum, r) => sum + (Number.isFinite(r.bs) ? r.bs : 0), 0);

        return (
          <div role="dialog" aria-modal="true" aria-label="Historial de pagos" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
            <div className={`w-full max-w-6xl ${settingsModalCls} border rounded-3xl shadow-2xl max-h-[88dvh] flex flex-col overflow-hidden`}>
              <div className={`flex items-start justify-between gap-4 px-6 py-5 border-b ${settingsModalBorderCls}`}>
                <div>
                  <h3 className="font-bold text-base text-slate-200 flex items-center gap-2">
                    <History className="w-5 h-5 text-emerald-400" />
                    Historial de Pagos de Financiamientos
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Registro de abonos y cuotas (incluye pagos parciales y totales). Cada entrada suma al acumulado mostrado.
                  </p>
                </div>
                <button type="button" onClick={() => setHistoryModal(false)} className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white" title="Cerrar historial">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className={`px-6 py-4 border-b ${settingsModalBorderCls} flex flex-col lg:flex-row lg:items-center justify-between gap-3`}>
                <div className="relative w-full lg:w-80">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input type="text" value={historySearch} onChange={(e) => { setHistorySearch(e.target.value); setHistoryServerPage(1); }} placeholder="Buscar por cliente, producto, referencia o método..." className={`w-full pl-9 pr-8 py-2 rounded-xl border text-xs placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`} />
                  {historySearch ? (
                    <button type="button" onClick={() => { setHistorySearch(''); setHistoryServerPage(1); }} className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-white" title="Limpiar búsqueda">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="flex items-center gap-1.5 text-slate-400">
                    <span>Ventana</span>
                    <select
                      value={historyWindow}
                      onChange={(e) => { setHistoryWindow(e.target.value); setHistoryServerPage(1); }}
                      className={`px-2 py-1 rounded-lg border text-xs outline-none focus:border-emerald-500 ${themeDark ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-300 text-slate-900'}`}
                    >
                      <option value="all">Todo el histórico</option>
                      <option value="3">Últimos 3 meses</option>
                      <option value="6">Últimos 6 meses</option>
                      <option value="12">Último año</option>
                      <option value="24">Últimos 2 años</option>
                    </select>
                  </label>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 font-semibold">
                    {serverPagination
                      ? `${serverPagination.total} pago(s)${historyServer.loading ? ' · cargando…' : ''}`
                      : `${filteredRows.length} de ${historyRows.length} pago(s)`}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-400 font-bold border border-emerald-500/20">Acumulado: ${totalUsd.toFixed(2)} USD</span>
                  <span className="px-2.5 py-1 rounded-lg bg-sky-500/10 text-sky-400 font-bold border border-sky-500/20">Bs {totalBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              </div>

              <div className="flex-1 overflow-auto overscroll-contain">
                <table className="w-full min-w-[720px] rounded-lg text-left text-xs">
                  <thead className={`sticky top-0 z-10 border-b-2 ${settingsTableTheadCls}`}>
                    <tr className="whitespace-nowrap">
                      <th className="w-12 py-3 px-2 text-center align-middle"><span className="block text-xs font-bold text-slate-100">#</span></th>
                      <th className="py-3 px-3 text-left align-middle"><span className="block text-xs font-bold text-slate-100">Fecha</span><span className="mt-0.5 block text-xs font-medium text-slate-400">Pago</span></th>
                      <th className="py-3 px-3 text-left align-middle"><span className="block text-xs font-bold text-slate-100">Cliente</span><span className="mt-0.5 block text-xs font-medium text-slate-400">Financiamiento</span></th>
                      <th className="py-3 px-3 text-left align-middle"><span className="block text-xs font-bold text-slate-100">Concepto</span><span className="mt-0.5 block text-xs font-medium text-slate-400">Cuota / detalle</span></th>
                      <th className="py-3 px-3 text-center align-middle"><span className="block text-xs font-bold text-slate-100">Monto (USD)</span></th>
                      <th className="py-3 px-3 text-center align-middle"><span className="block text-xs font-bold text-slate-100">Monto (Bs)</span><span className="mt-0.5 block text-xs font-medium text-slate-400">Tasa BCV del pago</span></th>
                      <th className="py-3 px-3 text-left align-middle"><span className="block text-xs font-bold text-slate-100">Método / Ref.</span></th>
                      <th className="py-3 px-3 text-center align-middle"><span className="block text-xs font-bold text-slate-100">Acción</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {historyPaging.items.map((row, index) => (
                      <tr key={row.payment.id} className="hover:bg-slate-800/20 transition-colors">
                        <td className="py-2.5 px-2 text-center align-middle text-xs font-semibold tabular-nums text-slate-400">{historyPaging.from + index}</td>
                        <td className="py-2.5 px-3 align-middle whitespace-nowrap">
                          <div className="text-slate-200 font-semibold">{formatDate(row.dateObj)}</div>
                          <div className="mt-0.5 text-xs text-slate-400">{row.payment.id}</div>
                        </td>
                        <td className="py-2.5 px-3 align-middle">
                          <div className="font-bold text-slate-200 text-sm leading-tight">{row.payment.clientName || '—'}</div>
                          <div className="mt-0.5 text-xs text-slate-400">{row.loan ? (row.loan.type === 'producto' ? 'Producto' : 'Dinero') : 'Financiamiento'}</div>
                        </td>
                        <td className="py-2.5 px-3 align-middle">
                          <div className="max-w-[220px] truncate text-xs font-medium text-slate-300" title={row.loan?.productName || ''}>{row.loan?.productName || '—'}</div>
                          <div className="mt-0.5 text-xs text-emerald-400 font-semibold">{row.cuotaLabel}</div>
                        </td>
                        <td className="py-2.5 px-3 text-center align-middle whitespace-nowrap">
                          <span className="font-bold text-emerald-400 tabular-nums">${row.usd.toFixed(2)}</span>
                        </td>
                        <td className="py-2.5 px-3 text-center align-middle whitespace-nowrap">
                          <div className="font-semibold text-slate-200 tabular-nums">Bs {Number.isFinite(row.bs) ? row.bs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}</div>
                          <div className="mt-0.5 text-xs text-slate-400">{row.rate ? `Tasa: ${Number(row.rate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}` : 'Sin tasa registrada'}</div>
                        </td>
                        <td className="py-2.5 px-3 align-middle">
                          <div className="text-slate-300">{row.payment.method || '—'}</div>
                          <div className="mt-0.5 text-xs text-slate-400 truncate max-w-[150px]" title={row.payment.reference || ''}>Ref: {row.payment.reference || '—'}</div>
                        </td>
                        <td className="py-2.5 px-3 text-center align-middle">
                          <button type="button" onClick={() => deletePaymentRecord(row.payment)} title="Eliminar pago del historial (revierte la cuota)" className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-rose-400 hover:text-rose-300 hover:bg-slate-800 transition-colors">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}

                    {historyServer.loading && filteredRows.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-12 px-4 text-center">
                          <div className="text-xs font-semibold text-slate-300">Cargando historial…</div>
                        </td>
                      </tr>
                    )}

                    {historyServer.error && (
                      <tr>
                        <td colSpan={8} className="py-3 px-4 text-center">
                          <div className="text-xs font-semibold text-amber-400">No se pudo paginar en el servidor; se muestra el historial cargado en memoria.</div>
                        </td>
                      </tr>
                    )}

                    {!historyServer.loading && filteredRows.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-12 px-4 text-center">
                          <div className="text-xs font-semibold text-slate-300">{term ? 'No hay pagos que coincidan con la búsqueda.' : 'Aún no hay pagos registrados en el historial.'}</div>
                          <div className="mt-1 text-xs text-slate-400">Cada abono o cuota registrada aparecerá aquí y sumará al acumulado automáticamente. Al eliminar un pago, la cuota asociada vuelve a pendiente.</div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <PaginationControls paging={historyPaging} label="pagos" themeDark={themeDark} />

              <div className={`px-6 py-3 border-t ${settingsModalBorderCls} flex items-center justify-between gap-3`}>
                <p className="text-xs text-slate-400">Al eliminar un pago, los cuadros estadísticos se recalculan en tiempo real.</p>
                <button type="button" onClick={() => setHistoryModal(false)} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs">Cerrar</button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ============================================================== */}
      {/* MODAL: CONFIRMAR BAJA DE FINANCIAMIENTO (INCUMPLIMIENTO)       */}
      {/* ============================================================== */}
      {deleteLoanModal.open && deleteLoanModal.loan && (() => {
        const isConfirm = deleteLoanModal.step === 'confirm';
        const isErrorReason = deleteLoanModal.reason === 'registro_error';
        const closeDeleteModal = () => setDeleteLoanModal(emptyDeleteLoanModal());
        return (
          <div role="dialog" aria-modal="true" aria-label="Eliminar financiamiento" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
            <div className={`w-full max-w-lg ${settingsModalCls} border rounded-3xl shadow-2xl max-h-[90dvh] overflow-y-auto`}>
              <div className={`px-6 py-5 border-b ${settingsModalBorderCls} flex items-start justify-between gap-4`}>
                <div className="flex items-start gap-3">
                  <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${isConfirm && !isErrorReason
                      ? 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                    }`}>
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-base text-slate-200">
                      {!isConfirm
                        ? 'Eliminar financiamiento'
                        : isErrorReason
                          ? 'Eliminar por error en registro'
                          : 'Dar de baja por incumplimiento'}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {!isConfirm
                        ? 'Selecciona el motivo de la eliminación para continuar.'
                        : 'Confirma la acción seleccionada para evitar eliminaciones accidentales.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeDeleteModal}
                  className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white disabled:opacity-40"
                  disabled={deleteLoanModal.processing}
                  title="Cerrar"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="px-6 py-5 space-y-4">
                <div className="p-3.5 rounded-2xl bg-slate-800/50 border border-slate-700/60">
                  <p className="text-xs font-semibold text-slate-200">{deleteLoanModal.loan.clientName}</p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {deleteLoanModal.loan.productName} • ${(Number(deleteLoanModal.loan.totalAmount) || 0).toFixed(2)} total • Saldo pendiente ${(Number(deleteLoanModal.loan.stats?.pendingAmount) || 0).toFixed(2)}
                  </p>
                </div>

                {!isConfirm ? (
                  <div className="space-y-2.5">
                    <button
                      type="button"
                      disabled={deleteLoanModal.processing}
                      onClick={() => setDeleteLoanModal(prev => ({ ...prev, step: 'confirm', reason: 'registro_error' }))}
                      className="w-full text-left p-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 transition-colors disabled:opacity-50"
                    >
                      <span className="block text-xs font-bold text-amber-200">Eliminar por error en registro</span>
                      <span className="block mt-1 text-xs text-amber-100/80">
                        Borra únicamente este financiamiento. El cliente no va a la lista negra y su historial o reputación no se modifican por incumplimiento.
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={deleteLoanModal.processing}
                      onClick={() => setDeleteLoanModal(prev => ({ ...prev, step: 'confirm', reason: 'incumplimiento' }))}
                      className="w-full text-left p-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 transition-colors disabled:opacity-50"
                    >
                      <span className="block text-xs font-bold text-rose-200">Eliminar por incumplimiento</span>
                      <span className="block mt-1 text-xs text-rose-100/80">
                        Da de baja y archiva los financiamientos del cliente, lo remueve de la cartera activa y lo envía a la Lista Negra.
                      </span>
                    </button>
                  </div>
                ) : isErrorReason ? (
                  <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
                    <p className="text-xs font-bold text-amber-200 mb-2">Eliminación limpia</p>
                    <ul className="space-y-1.5 text-xs text-amber-100/90">
                      <li>• Se eliminará únicamente este financiamiento del módulo.</li>
                      <li>• El cliente <strong>NO</strong> será enviado a la Lista Negra.</li>
                      <li>• Su historial crediticio y su reputación no se marcarán como incumplimiento.</li>
                    </ul>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4">
                    <p className="text-xs font-bold text-rose-200 mb-2">Consecuencias operativas</p>
                    <ul className="space-y-1.5 text-xs text-rose-100/90">
                      <li>• El financiamiento se dará de baja por <strong>incumplimiento</strong> y se archivará automáticamente en el <strong>Historial</strong>.</li>
                      <li>• El cliente cambiará su estatus a <strong>Eliminado</strong> y será removido de la tabla activa de clientes y del módulo de financiamientos.</li>
                      <li>• Los datos del cliente se trasladarán de forma persistente a la <strong>Lista Negra</strong>, bloqueando futuros registros con la misma cédula.</li>
                    </ul>
                  </div>
                )}
              </div>

              <div className={`px-6 py-4 border-t ${settingsModalBorderCls} flex items-center justify-end gap-2.5 bg-slate-900/60`}>
                <button
                  type="button"
                  onClick={closeDeleteModal}
                  disabled={deleteLoanModal.processing}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs disabled:opacity-50"
                >
                  Cancelar
                </button>
                {isConfirm && (
                  <button
                    type="button"
                    onClick={() => setDeleteLoanModal(prev => ({ ...prev, step: 'choose', reason: null }))}
                    disabled={deleteLoanModal.processing}
                    className="px-4 py-2 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800 font-semibold text-xs disabled:opacity-50"
                  >
                    Volver
                  </button>
                )}
                {isConfirm && (
                  <button
                    type="button"
                    onClick={confirmDeleteLoan}
                    disabled={deleteLoanModal.processing}
                    className={`px-4 py-2 rounded-xl font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-60 ${isErrorReason
                        ? 'bg-amber-500 hover:bg-amber-600 text-slate-950'
                        : 'bg-rose-600 hover:bg-rose-700 text-white'
                      }`}
                  >
                    <Trash2 className="w-4 h-4" />
                    {deleteLoanModal.processing
                      ? 'Procesando...'
                      : isErrorReason
                        ? 'Confirmar eliminación limpia'
                        : 'Confirmar baja e incumplimiento'}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ============================================================== */}
      {/* MODAL: LISTA NEGRA (CLIENTES RESTRINGIDOS)                     */}
      {/* ============================================================== */}
      {blacklistModal && (() => {
        const term = debouncedBlacklistSearch.trim().toLowerCase();
        const rows = (blacklist || []).filter(entry => {
          if (!term) return true;
          return (entry.name || '').toLowerCase().includes(term)
            || (entry.dni || '').toLowerCase().includes(term)
            || (entry.phone || '').toLowerCase().includes(term);
        });
        const blacklistPaging = blacklistPagingController.slice(rows);

        const formatDate = (value) => {
          if (!value) return '—';
          const d = new Date(value);
          return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric' });
        };

        return (
          <div role="dialog" aria-modal="true" aria-label="Lista negra" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
            <div className={`w-full max-w-5xl ${settingsModalCls} border rounded-3xl shadow-2xl max-h-[88dvh] flex flex-col overflow-hidden`}>
              <div className={`flex items-start justify-between gap-4 px-6 py-5 border-b ${settingsModalBorderCls}`}>
                <div>
                  <h3 className="font-bold text-base text-slate-200 flex items-center gap-2">
                    <Ban className="w-5 h-5 text-rose-400" />
                    Lista Negra de Clientes
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Usuarios restringidos por incumplimiento. Los registros con cédula coincidente no podrán ser creados nuevamente.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBlacklistModal(false)}
                  className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white"
                  title="Cerrar"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className={`px-6 py-4 border-b ${settingsModalBorderCls} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
                <div className="relative w-full sm:w-72">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    value={blacklistSearch}
                    onChange={(e) => setBlacklistSearch(e.target.value)}
                    placeholder="Buscar por nombre, cédula o teléfono..."
                    className={`w-full pl-9 pr-8 py-2 rounded-xl border text-xs placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                  />
                  {blacklistSearch ? (
                    <button
                      type="button"
                      onClick={() => setBlacklistSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-white"
                      title="Limpiar búsqueda"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </div>
                <span className="text-xs font-semibold text-slate-400">
                  {rows.length} de {blacklist.length} registro(s)
                </span>
              </div>

              <div className="flex-1 overflow-auto overscroll-contain">
                <table className="w-full min-w-[680px] rounded-lg text-left text-xs">
                  <thead className={`sticky top-0 z-10 border-b-2 ${settingsTableTheadCls}`}>
                    <tr className="whitespace-nowrap">
                      <th className="w-12 py-3 px-2 text-center align-middle">
                        <span className="block text-xs font-bold leading-tight text-slate-100">#</span>
                        <span className="mt-0.5 block text-xs font-medium leading-tight text-slate-400">Ítem</span>
                      </th>
                      <th className="py-3 px-3 text-left align-middle">
                        <span className="block text-xs font-bold leading-tight text-slate-100">Cliente</span>
                        <span className="mt-0.5 block text-xs font-medium leading-tight text-slate-400">Nombre / Cédula</span>
                      </th>
                      <th className="py-3 px-3 text-left align-middle">
                        <span className="block text-xs font-bold leading-tight text-slate-100">Contacto</span>
                        <span className="mt-0.5 block text-xs font-medium leading-tight text-slate-400">Teléfono / Dirección</span>
                      </th>
                      <th className="py-3 px-3 text-center align-middle">
                        <span className="block text-xs font-bold leading-tight text-slate-100">Estatus</span>
                        <span className="mt-0.5 block text-xs font-medium leading-tight text-slate-400">Motivo</span>
                      </th>
                      <th className="py-3 px-3 text-center align-middle">
                        <span className="block text-xs font-bold leading-tight text-slate-100">Fecha de baja</span>
                        <span className="mt-0.5 block text-xs font-medium leading-tight text-slate-400">Registro</span>
                      </th>
                      <th className="py-3 px-3 text-center align-middle">
                        <span className="block text-xs font-bold leading-tight text-slate-100">Acciones</span>
                        <span className="mt-0.5 block text-xs font-medium leading-tight text-slate-400">Gestión</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {blacklistPaging.items.map((entry, index) => {
                      const restoring = restoringBlacklistId === entry.id;
                      return (
                        <tr key={entry.id} className="hover:bg-slate-800/20 transition-colors">
                          <td className="py-2.5 px-2 text-center align-middle text-xs font-semibold tabular-nums text-slate-400">
                            {blacklistPaging.from + index}
                          </td>
                          <td className="py-2.5 px-3 align-middle">
                            <div className="font-bold text-slate-200 text-sm leading-tight">{entry.name}</div>
                            <div className="mt-0.5 text-xs font-semibold text-rose-300">{entry.dni}</div>
                          </td>
                          <td className="py-2.5 px-3 align-middle">
                            <div className="text-slate-300">{entry.phone || 'No registrado'}</div>
                            <div className="mt-0.5 text-xs text-slate-400 max-w-[200px] truncate" title={entry.address || ''}>
                              {entry.address || 'Sin dirección registrada'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center align-middle">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border bg-rose-500/10 text-rose-400 border-rose-500/30 whitespace-nowrap">
                              Eliminado
                            </span>
                            <div className="mt-1 text-xs text-slate-400">{entry.reason || 'Incumplimiento'}</div>
                          </td>
                          <td className="py-2.5 px-3 text-center align-middle whitespace-nowrap">
                            <div className="font-semibold text-slate-200">{formatDate(entry.archivedAt)}</div>
                            <div className="mt-0.5 text-xs text-slate-400">{(entry.loanIds || []).length} financiamiento(s)</div>
                          </td>
                          <td className="py-2.5 px-3 text-center align-middle">
                            <button
                              type="button"
                              onClick={() => restoreBlacklistedClient(entry)}
                              disabled={restoring}
                              className="px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20 font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-60 whitespace-nowrap"
                              title="Reincorporar cliente a la tabla activa"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${restoring ? 'animate-spin' : ''}`} />
                              {restoring ? 'Reincorporando...' : 'Reincorporar'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}

                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-12 px-4 text-center">
                          <div className="text-xs font-semibold text-slate-300">
                            {term ? 'No hay registros que coincidan con la búsqueda.' : 'La Lista Negra está vacía.'}
                          </div>
                          <div className="mt-1 text-xs text-slate-400">
                            Los clientes dados de baja por incumplimiento aparecerán aquí para control y posible reincorporación.
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <PaginationControls paging={blacklistPaging} label="registros" themeDark={themeDark} />

              <div className={`px-6 py-3 border-t ${settingsModalBorderCls} flex items-center justify-between gap-3`}>
                <p className="text-xs text-slate-400">
                  Al intentar registrar una cédula existente en esta lista, el sistema mostrará una advertencia y bloqueará la creación.
                </p>
                <button
                  type="button"
                  onClick={() => setBlacklistModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ============================================================== */}
      {/* MODAL: REGISTRAR / EDITAR CLIENTE                              */}
      {/* ============================================================== */}
      {clientModal.open && (
        <div role="dialog" aria-modal="true" aria-label="Cliente" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className={`w-full max-w-lg ${settingsModalCls} border rounded-3xl p-4 sm:p-6 shadow-2xl max-h-[90dvh] overflow-y-auto`}>
            <div className={`flex items-center justify-between pb-4 border-b ${settingsModalBorderCls}`}>
              <h3 className="font-bold text-base text-slate-200">
                {clientModal.data ? 'Editar Datos de Cliente' : 'Registrar Nuevo Cliente'}
              </h3>
              <button type="button"
                onClick={() => setClientModal({ open: false, data: null })}
                className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (isUserExpired) {
                  notify(SUPPORT_CONTACT_TEXT, 'error');
                  return;
                }
                const fd = new FormData(e.currentTarget);
                const payload = {
                  id: clientModal.data?.id,
                  name: fd.get('name'),
                  dni: fd.get('dni'),
                  phone: fd.get('phone'),
                  address: fd.get('address')
                };

                const res = await fetch('/api/clients', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'x-user-id': currentUser.id
                  },
                  body: JSON.stringify(payload)
                });
                const d = await res.json();
                if (d.licenseExpired) {
                  notify(SUPPORT_CONTACT_TEXT, 'error');
                  return;
                }
                if (d.success) {
                  notify(d.message);
                  setClientModal({ open: false, data: null });
                  fetchAllData();
                } else {
                  notify(d.error || 'Error al guardar', 'error');
                }
              }}
              className="space-y-4 mt-4 text-xs"
            >
              <div>
                <label htmlFor="client-name" className="block text-slate-300 font-semibold mb-1">Nombre Completo *</label>
                <input
                  id="client-name"
                  type="text"
                  name="name"
                  required
                  autoComplete="name"
                  defaultValue={clientModal.data?.name || ''}
                  placeholder="Ej. Roberto Sánchez"
                  className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="client-dni" className="block text-slate-300 font-semibold mb-1">Cédula / DNI *</label>
                  <input
                    id="client-dni"
                    type="text"
                    name="dni"
                    required
                    inputMode="numeric"
                    maxLength={12}
                    defaultValue={formatDni(clientModal.data?.dni || '')}
                    onChange={(e) => { e.target.value = formatDni(e.target.value); }}
                    placeholder="V-19.123.456"
                    className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                  />
                </div>
                <div>
                  <label htmlFor="client-phone" className="block text-slate-300 font-semibold mb-1">Teléfono Móvil</label>
                  <input
                    id="client-phone"
                    type="tel"
                    name="phone"
                    autoComplete="tel"
                    inputMode="numeric"
                    maxLength={12}
                    defaultValue={formatPhone(clientModal.data?.phone || '')}
                    onChange={(e) => { e.target.value = formatPhone(e.target.value); }}
                    placeholder="0412-1234567"
                    className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="client-address" className="block text-slate-300 font-semibold mb-1">Dirección de Habitación / Trabajo</label>
                <input
                  id="client-address"
                  type="text"
                  name="address"
                  autoComplete="street-address"
                  defaultValue={clientModal.data?.address || ''}
                  placeholder="Av. Principal, Edificio / Casa..."
                  className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                />
              </div>

              <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs leading-relaxed text-emerald-400/90">
                El <strong>nivel de confianza</strong> y el comportamiento de pago se calculan automáticamente a partir del historial de cuotas del cliente. El administrador define los umbrales globales en Ajustes.
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setClientModal({ open: false, data: null })}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold"
                >
                  Guardar Cliente
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: CREAR NUEVO FINANCIAMIENTO                              */}
      {/* ============================================================== */}
      {loanModal.open && (() => {
        const draft = loanModal.data || {
          clientId: '',
          type: 'producto',
          productId: '',
          items: [],
          principal: '',
          downPayment: 0,
          interestRate: 15,
          interestMode: 'percent',
          interestAmount: 0,
          interestRateUnlocked: false,
          installmentCount: 4,
          frequency: 'quincenal',
          startDate: new Date().toISOString().split('T')[0],
          notes: ''
        };
        const setDraft = (patch) => setLoanModal(prev => ({ ...prev, data: { ...(prev.data || draft), ...patch } }));
        const isEdit = Boolean(draft.id);
        const productItems = Array.isArray(draft.items) ? draft.items : [];
        const setItems = (nextItems) => setDraft({ items: nextItems, productId: nextItems[0]?.productId || '' });
        const pricedItems = productItems.map(item => {
          const prod = (products || []).find(p => String(p.id) === String(item.productId));
          const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
          return { ...item, product: prod, quantity: qty, subtotal: (Number(prod?.costPrice) || 0) * qty };
        });
        const availableProducts = (products || []).filter(p =>
          isCashProduct(p)
          || (Number(p.stock) || 0) > 0
          || productItems.some(it => String(it.productId) === String(p.id))
        );
        const base = Number(draft.principal) || 0;
        const down = Number(draft.downPayment) || 0;
        const rate = Number(draft.interestRate) || 0;
        const interestMode = draft.interestMode === 'fixed' ? 'fixed' : 'percent';
        const fixedInterest = Number(draft.interestAmount) || 0;
        const installmentCountNum = parseInt(draft.installmentCount, 10) || 1;
        const isCashDraft = draft.type === 'dinero';
        // En dinero la tasa es un porcentaje por período: el interés proyectado
        // total es capital × tasa × número de cuotas (sin incluir el capital).
        const interesMonto = interestMode === 'fixed'
          ? fixedInterest
          : !isCashDraft && rate > 0
            ? Math.max(0, computeInstallmentSalePrice(base, rate) - base)
            : base * (rate / 100) * (isCashDraft ? installmentCountNum : 1);
        const totalAPagar = Math.max(0, base + interesMonto - down);
        const paidCount = (draft.installments || []).filter(i => i.paid).length;
        // Los abonos confirmados son inmutables y se leen de `payments`.
        const paidAmount = isEdit
          ? (payments || [])
              .filter(p => String(p?.loanId || p?.loan_id) === String(draft.id))
              .reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
          : 0;
        const remainingAmount = Math.max(0, totalAPagar - paidAmount);
        const remainingInstallments = Math.max(0, installmentCountNum - paidCount);
        // En dinero el "valor estimado por cuota" es solo el interés por período
        // (capital × tasa), no el total dividido por cuotas.
        const perInstallment = remainingInstallments > 0
          ? (isCashDraft ? base * (rate / 100) : remainingAmount / remainingInstallments)
          : 0;
        const totalBelowPaid = isEdit && totalAPagar + 0.01 < paidAmount;
        const clientName = clients.find(c => String(c.id) === String(draft.clientId))?.name || draft.clientName || '—';

        const handleSubmit = async (e) => {
                e.preventDefault();
                if (isUserExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                if (!isEdit) {
                  if (!draft.clientId) { notify('Selecciona un cliente', 'error'); return; }
                  if (draft.type === 'producto' && productItems.length === 0) { notify('Agrega al menos un producto', 'error'); return; }
                  if (draft.type === 'producto' && productItems.some(item => !item.productId)) { notify('Selecciona el producto en todas las filas', 'error'); return; }
                  if (draft.type === 'dinero' && !(Number(draft.principal) > 0)) { notify('Ingresa un monto base válido', 'error'); return; }
                  if (down > base) { notify('El enganche no puede superar el monto base', 'error'); return; }
                }
                if (installmentCountNum < 1) { notify('La cantidad de cuotas debe ser al menos 1', 'error'); return; }
                if (installmentCountNum < paidCount) { notify(`Las cuotas no pueden ser menos a las ${paidCount} ya pagadas`, 'error'); return; }
                if (totalBelowPaid) { notify(`El nuevo total no puede ser menor al monto ya abonado ($${paidAmount.toFixed(2)})`, 'error'); return; }

                const paymentScheduleError = isEdit
                  ? null
                  : validatePaymentSchedule(draft.frequency, draft.paymentWeekday, draft.paymentDays);
                if (paymentScheduleError) { notify(paymentScheduleError, 'error'); return; }
                const paymentSchedule = normalizePaymentSchedule(
                  draft.frequency,
                  draft.paymentWeekday,
                  draft.paymentDays
                );

                const condiciones = {
                  interestMode,
                  interestRate: rate,
                  interestAmount: fixedInterest,
                  installmentCount: installmentCountNum,
                  frequency: draft.frequency || 'quincenal',
                  startDate: draft.startDate || new Date().toISOString().split('T')[0]
                };
                const payload = isEdit ? condiciones : {
                  clientId: draft.clientId,
                  type: draft.type,
                  // El producto DINERO también se envía como ítem de catálogo,
                  // pero su stock no se valida ni se descuenta.
                  productId: productItems[0]?.productId || null,
                  items: productItems.map(item => ({ productId: item.productId, quantity: Number(item.quantity) || 1 })),
                  principal: Number(base) || 0,
                  downPayment: down,
                  notes: draft.notes || '',
                  // Calendario de cobro heredado del producto (o definido manualmente).
                  paymentWeekday: paymentSchedule.paymentWeekday,
                  paymentDays: paymentSchedule.paymentDays,
                  // Vincula el contrato con la solicitud pública aprobada.
                  leadId: draft.leadId || null,
                  ...condiciones
                };

                setLoanSaving(true);
                try {
                  const res = await fetch(isEdit ? `/api/loans?id=${encodeURIComponent(draft.id)}` : '/api/loans', {
                    method: isEdit ? 'PATCH' : 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-user-id': currentUser.id },
                    body: JSON.stringify(payload)
                  });
                  const d = await res.json();
                  if (d.licenseExpired) { notify(SUPPORT_CONTACT_TEXT, 'error'); return; }
                  if (d.success) {
                    notify(d.message || (isEdit ? 'Condiciones de pago actualizadas' : 'Financiamiento creado'));
                    setLoanModal({ open: false, data: null });
                    fetchAllData();
                  } else {
                    notify(d.error || 'Error al guardar financiamiento', 'error');
                  }
                } catch (err) {
                  notify(err?.message || 'Error de conexión al guardar', 'error');
                } finally {
                  setLoanSaving(false);
                }

        };

        if (isEdit) {
          return (
            <LoanEditModal
              draft={draft}
              onPatch={setDraft}
              onClose={() => setLoanModal({ open: false, data: null })}
              onSubmit={handleSubmit}
              clientName={clientName}
              pricedItems={pricedItems}
              base={base}
              down={down}
              rate={rate}
              interestMode={interestMode}
              interesMonto={interesMonto}
              paidCount={paidCount}
              paidAmount={paidAmount}
              remainingAmount={remainingAmount}
              installmentCountNum={installmentCountNum}
              remainingInstallments={remainingInstallments}
              perInstallment={perInstallment}
              totalAPagar={totalAPagar}
              totalBelowPaid={totalBelowPaid}
              saving={loanSaving}
              theme={{ modal: settingsModalCls, field: settingsFieldTheme, border: settingsModalBorderCls }}
            />
          );
        }

        return (
          <LoanCreateModal
            draft={draft}
            onPatch={setDraft}
            onItemsChange={setItems}
            onClose={() => setLoanModal({ open: false, data: null })}
            onSubmit={handleSubmit}
            clients={clients}
            availableProducts={availableProducts}
            pricedItems={pricedItems}
            base={base}
            down={down}
            rate={rate}
            interestMode={interestMode}
            interesMonto={interesMonto}
            totalAPagar={totalAPagar}
            remainingAmount={remainingAmount}
            installmentCountNum={installmentCountNum}
            remainingInstallments={remainingInstallments}
            perInstallment={perInstallment}
            saving={loanSaving}
            theme={{ modal: settingsModalCls, field: settingsFieldTheme, border: settingsModalBorderCls }}
            title={draft.editingLeadId ? 'Editar solicitud' : 'Nuevo financiamiento'}
            submitLabel="Generar Contrato"
          />
        );
      })()}
      {/* MODAL: LINK ÚNICO DE SOLICITUDES                               */}
      {/* ============================================================== */}
      {leadLinkModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Link de Solicitud y Pagos">
          <div className={`w-full max-w-lg ${settingsModalCls} border rounded-2xl shadow-2xl`}>
            <div className={`flex items-center justify-between gap-3 px-5 py-4 border-b ${settingsModalBorderCls}`}>
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-bold text-slate-200">Link de Solicitud y Pagos</h3>
              </div>
              <button type="button" aria-label="Cerrar" onClick={() => setLeadLinkModal({ open: false, solicitudUrl: '', pagoUrl: '', loading: false, copied: '', error: '' })} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-4 p-5">
              <p className={`text-xs leading-relaxed ${themeDark ? 'text-slate-400' : 'text-slate-600'}`}>
                Dos enlaces independientes con rutas cortas, listos para WhatsApp o redes sociales. Ambos llegan únicamente a tu panel.
              </p>
              {leadLinkModal.loading ? (
                <div className={`rounded-xl border px-3 py-6 text-center text-xs ${themeDark ? 'border-slate-700 bg-slate-800/50 text-slate-400' : 'border-slate-200 bg-slate-50 text-slate-500'}`}>
                  Generando tus enlaces…
                </div>
              ) : leadLinkModal.error ? (
                <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{leadLinkModal.error}</p>
              ) : (
                <>
                  {/* Enlace de solicitud */}
                  <div className={`rounded-2xl border p-3 ${themeDark ? 'border-emerald-500/25 bg-emerald-500/5' : 'border-emerald-200 bg-emerald-50/70'}`}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className={`text-xs font-bold ${themeDark ? 'text-emerald-300' : 'text-emerald-800'}`}>Link de Solicitud</p>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${themeDark ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-emerald-300 bg-emerald-100 text-emerald-800'}`}>
                        /solicitud
                      </span>
                    </div>
                    <label className={`block text-[11px] font-semibold uppercase tracking-wide ${themeDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      Para nuevos préstamos o financiamientos
                      <input
                        readOnly
                        aria-label="URL pública de solicitudes"
                        value={leadLinkModal.solicitudUrl}
                        onFocus={(e) => e.target.select()}
                        className={`mt-1 w-full rounded-xl border px-3 py-2.5 text-xs font-medium tabular-nums outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                      />
                    </label>
                    <button type="button" onClick={() => copyLeadLink('solicitud')} className={`mt-2 w-full rounded-xl px-4 py-2 text-xs font-bold flex items-center justify-center gap-2 transition-colors ${leadLinkModal.copied === 'solicitud' ? 'bg-emerald-400 text-slate-950' : 'bg-emerald-500 hover:bg-emerald-600 text-slate-950'}`}>
                      {leadLinkModal.copied === 'solicitud' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      {leadLinkModal.copied === 'solicitud' ? 'Copiado' : 'Copiar enlace de solicitud'}
                    </button>
                  </div>

                  {/* Enlace de pago */}
                  <div className={`rounded-2xl border p-3 ${themeDark ? 'border-cyan-500/25 bg-cyan-500/5' : 'border-cyan-200 bg-cyan-50/70'}`}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className={`text-xs font-bold ${themeDark ? 'text-cyan-300' : 'text-cyan-800'}`}>Link de Pago</p>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${themeDark ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300' : 'border-cyan-300 bg-cyan-100 text-cyan-800'}`}>
                        /pago
                      </span>
                    </div>
                    <label className={`block text-[11px] font-semibold uppercase tracking-wide ${themeDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      Para que tus clientes reporten sus pagos con o sin comprobante
                      <input
                        readOnly
                        aria-label="URL pública de pagos"
                        value={leadLinkModal.pagoUrl}
                        onFocus={(e) => e.target.select()}
                        className={`mt-1 w-full rounded-xl border px-3 py-2.5 text-xs font-medium tabular-nums outline-none focus:ring-2 focus:ring-cyan-500/30 ${settingsFieldTheme}`}
                      />
                    </label>
                    <button type="button" onClick={() => copyLeadLink('pago')} className={`mt-2 w-full rounded-xl px-4 py-2 text-xs font-bold flex items-center justify-center gap-2 transition-colors ${leadLinkModal.copied === 'pago' ? 'bg-cyan-400 text-slate-950' : 'bg-cyan-500 hover:bg-cyan-600 text-slate-950'}`}>
                      {leadLinkModal.copied === 'pago' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      {leadLinkModal.copied === 'pago' ? 'Copiado' : 'Copiar enlace de pago'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
      {/* MODAL: VISTA PREVIA DEL COMPROBANTE DE PAGO                  */}
      {/* ============================================================== */}
      {receiptPreview.open && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/85 p-3 backdrop-blur-sm sm:p-4" role="dialog" aria-modal="true" aria-label="Comprobante de pago">
          <div className={`flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl ${settingsModalCls}`}>
            <div className={`flex items-center justify-between gap-3 border-b px-4 py-3 ${settingsModalBorderCls}`}>
              <div className="min-w-0">
                <h3 className="truncate text-sm font-bold text-slate-100">Comprobante de pago</h3>
                <p className="truncate text-[11px] text-slate-400">{receiptPreview.title}</p>
              </div>
              <button type="button" aria-label="Cerrar" onClick={() => setReceiptPreview({ open: false, url: '', title: '' })} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-slate-950/60 p-3">
              {receiptPreview.url ? (
                <img
                  src={receiptPreview.url}
                  alt="Comprobante enviado por el cliente"
                  className="mx-auto max-h-[70vh] w-auto max-w-full rounded-xl border border-slate-700 object-contain"
                />
              ) : (
                <p className="py-10 text-center text-xs text-slate-400">El comprobante no está disponible.</p>
              )}
            </div>
            {receiptPreview.url && (
              <div className="border-t border-slate-800 px-4 py-3">
                <a
                  href={receiptPreview.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs font-bold text-cyan-300 hover:bg-cyan-500/20"
                >
                  <Eye className="h-4 w-4" /> Abrir original
                </a>
              </div>
            )}
          </div>
        </div>
      )}
      {/* MODAL: ABONO RÁPIDO / PAGO DE CUOTA                            */}
      {/* ============================================================== */}
      {quickPayModal.open && quickPayModal.loan && (() => {
        const loan = quickPayModal.loan;
        const isCashLoan = loan.type === 'dinero';
        const unpaidInstallments = (loan.installments || []).filter(i => !i.paid);
        const currentBalance = pendingBalance(loan.installments);
        const remainingPrincipal = Number(loan.remainingPrincipal ?? loan.financedAmount ?? loan.principal ?? 0);
        const cashRate = Number(loan.interestRate) || 0;
        const periodInterest = Number((remainingPrincipal * (cashRate / 100)).toFixed(2));
        const selected = unpaidInstallments.find(i => String(i.number) === String(quickPayInstallment)) || unpaidInstallments[0];
        const todayStr = new Date().toISOString().slice(0, 10);

        let preview = null;
        let previewError = '';
        try {
          if (isCashLoan) {
            if (cashPaymentType === 'interest_only') {
              preview = computeCashInterestOnlyPayment({
                installments: loan.installments || [],
                amount: quickPayAmount,
                remainingPrincipal,
                interestRate: cashRate,
                paidDate: todayStr,
              });
            } else {
              preview = computeCashCapitalPayment({
                installments: loan.installments || [],
                amount: quickPayAmount,
                remainingPrincipal,
                interestRate: cashRate,
                paidDate: todayStr,
              });
            }
          } else if (quickPayMode === 'cuota') {
            preview = computeInstallmentPayment({
              installments: loan.installments || [],
              installmentNumber: selected?.number,
              amount: quickPayAmount,
              paidDate: todayStr,
            });
          } else {
            preview = computeProductFreeAbono({
              installments: loan.installments || [],
              amount: quickPayAmount,
              paidDate: todayStr,
            });
          }
        } catch (err) {
          previewError = err?.message || 'Ingresa un monto válido';
        }

        return (
          <div role="dialog" aria-modal="true" aria-label="Registrar abono o cuota" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
            <div className={`w-full max-w-lg ${settingsModalCls} border rounded-3xl p-4 sm:p-6 shadow-2xl max-h-[90dvh] overflow-y-auto`}>
              <div className={`flex items-center justify-between pb-4 border-b ${settingsModalBorderCls}`}>
                <div>
                  <h3 className="font-bold text-base text-slate-200">Registrar Abono o Cuota</h3>
                  <p className="text-xs text-slate-400">Cliente: {loan.clientName}</p>
                </div>
                <button type="button"
                  onClick={() => {
                    setQuickPayModal({ open: false, loan: null });
                    setQuickPayAmount('');
                    setQuickPayInstallment('');
                  }}
                  className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleRegisterPayment} className="space-y-4 mt-4 text-xs">
                {!isCashLoan ? (
                  <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tipo de pago">
                    <button
                      type="button"
                      onClick={() => {
                        setQuickPayMode('cuota');
                        setQuickPayAmount(selected ? Number(selected.amount).toFixed(2) : '');
                      }}
                      className={`py-2 rounded-xl border font-bold transition-colors ${quickPayMode === 'cuota' ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300' : `border-slate-700 text-slate-400 hover:text-slate-200 ${settingsFieldTheme}`}`}
                    >
                      Pago de Cuota
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickPayMode('abono')}
                      className={`py-2 rounded-xl border font-bold transition-colors ${quickPayMode === 'abono' ? 'border-amber-500/50 bg-amber-500/15 text-amber-300' : `border-slate-700 text-slate-400 hover:text-slate-200 ${settingsFieldTheme}`}`}
                    >
                      Abono Libre
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-amber-300">
                      Modalidad de abono (Efectivo)
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCashPaymentType('interest_only');
                          setQuickPayAmount(periodInterest > 0 ? periodInterest.toFixed(2) : '');
                        }}
                        className={`py-2 px-2 rounded-xl border font-bold text-xs transition-colors ${
                          cashPaymentType === 'interest_only'
                            ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                            : `border-slate-700 text-slate-400 hover:text-slate-200 ${settingsFieldTheme}`
                        }`}
                      >
                        Solo intereses
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCashPaymentType('capital');
                          setQuickPayAmount('');
                        }}
                        className={`py-2 px-2 rounded-xl border font-bold text-xs transition-colors ${
                          cashPaymentType === 'capital'
                            ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                            : `border-slate-700 text-slate-400 hover:text-slate-200 ${settingsFieldTheme}`
                        }`}
                      >
                        Abono a monto base
                      </button>
                    </div>
                  </div>
                )}

                {!isCashLoan && quickPayMode === 'cuota' && (
                  <div>
                    <label htmlFor="quickpay-installment" className="block text-slate-300 font-semibold mb-1">
                      Cuota a pagar
                    </label>
                    <select
                      id="quickpay-installment"
                      value={selected ? String(selected.number) : ''}
                      onChange={(e) => {
                        setQuickPayInstallment(e.target.value);
                        const next = unpaidInstallments.find(i => String(i.number) === e.target.value);
                        if (next) setQuickPayAmount(Number(next.amount).toFixed(2));
                      }}
                      disabled={unpaidInstallments.length === 0}
                      className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                    >
                      {unpaidInstallments.length === 0 && <option value="">No hay cuotas pendientes</option>}
                      {unpaidInstallments.map(inst => (
                        <option key={inst.number} value={inst.number}>
                          Cuota #{inst.number} — ${Number(inst.amount).toFixed(2)} (Vence: {inst.dueDate})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label htmlFor="quickpay-amount" className="block text-slate-300 font-semibold">
                      {isCashLoan
                        ? (cashPaymentType === 'interest_only' ? 'Monto de interés ($)' : 'Abono a monto base ($)')
                        : (quickPayMode === 'cuota' ? 'Monto a pagar ($)' : 'Monto del abono ($)')}
                    </label>
                    {!isCashLoan && quickPayMode === 'abono' && (
                      <button
                        type="button"
                        onClick={() => setQuickPayAmount(currentBalance.toFixed(2))}
                        className="px-2 py-0.5 rounded-lg border border-amber-500/30 text-amber-400 hover:bg-amber-500/10 font-semibold"
                      >
                        Liquidar saldo
                      </button>
                    )}
                    {isCashLoan && cashPaymentType === 'interest_only' && periodInterest > 0 && (
                      <button
                        type="button"
                        onClick={() => setQuickPayAmount(periodInterest.toFixed(2))}
                        className="px-2 py-0.5 rounded-lg border border-amber-500/30 text-amber-400 hover:bg-amber-500/10 font-semibold"
                      >
                        Interés del periodo (${periodInterest.toFixed(2)})
                      </button>
                    )}
                  </div>
                  <input
                    id="quickpay-amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={isCashLoan ? (cashPaymentType === 'capital' ? remainingPrincipal.toFixed(2) : undefined) : (quickPayMode === 'cuota' ? Number(selected?.amount || 0).toFixed(2) : currentBalance.toFixed(2))}
                    value={quickPayAmount}
                    onChange={(e) => setQuickPayAmount(e.target.value)}
                    placeholder="0.00"
                    required
                    className={`w-full px-3 py-2 rounded-xl border font-bold text-emerald-400 ${settingsFieldTheme}`}
                  />
                </div>

                <section className={`rounded-2xl border px-3 py-2.5 space-y-1.5 ${settingsModalBorderCls}`}>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-400/80 mb-1">Resumen en tiempo real</p>
                  {isCashLoan ? (
                    <>
                      <div className="flex items-center justify-between text-slate-300">
                        <span>Monto base pendiente actual</span>
                        <span className="font-semibold tabular-nums">${remainingPrincipal.toFixed(2)}</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span>{cashPaymentType === 'interest_only' ? 'Interés aplicado' : 'Abono a monto base'}</span>
                        <span className="font-semibold tabular-nums text-emerald-400">${(preview?.appliedAmount || 0).toFixed(2)}</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span>Nuevo monto base pendiente</span>
                        <span className="font-bold tabular-nums text-amber-400">${(preview?.newRemainingPrincipal ?? remainingPrincipal).toFixed(2)}</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span>Interés siguiente periodo ({cashRate}%)</span>
                        <span className="font-semibold tabular-nums text-teal-300">
                          ${(preview?.recalculatedInterestTotal ?? periodInterest).toFixed(2)}
                        </span>
                      </div>
                      {cashPaymentType === 'interest_only' && (
                        <div className="flex items-center justify-between text-slate-300">
                          <span>Interés pendiente del cronograma</span>
                          <span className="font-semibold tabular-nums text-amber-300">
                            ${(preview?.newBalance ?? 0).toFixed(2)}
                          </span>
                        </div>
                      )}
                      {remainingPrincipal > 0 && unpaidInstallments.length === 0 && (
                        <p className="pt-1 text-[11px] text-teal-300">
                          El cronograma de intereses está al día; el capital sigue pendiente y puedes registrar más intereses.
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between text-slate-300">
                        <span>Saldo pendiente actual</span>
                        <span className="font-semibold tabular-nums">${currentBalance.toFixed(2)}</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span>Monto aplicado</span>
                        <span className="font-semibold tabular-nums text-emerald-400">${(preview?.appliedAmount || 0).toFixed(2)}</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span>Nuevo saldo pendiente</span>
                        <span className="font-bold tabular-nums text-amber-400">${(preview?.newBalance ?? currentBalance).toFixed(2)}</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span>Cuotas restantes</span>
                        <span className="font-semibold tabular-nums">
                          {preview?.remainingInstallments ?? unpaidInstallments.length}
                          {preview && !preview.settled ? ` × $${preview.installmentAmount.toFixed(2)}` : ''}
                        </span>
                      </div>
                    </>
                  )}
                  {(() => {
                    if (!preview) return null;
                    const carry = (preview.distribution || []).find((d) => d.settled && d.applied > 0 && d.applied < d.before);
                    const carryTarget = carry ? (preview.distribution || []).find((d) => !d.settled && d.applied === 0 && d.number > carry.number) : null;
                    if (carry && carryTarget) {
                      const rem = Number((carry.before - carry.applied).toFixed(2));
                      return (
                        <p className="pt-1 text-amber-300 font-semibold">
                          Cuota #{carry.number} se marca pagada; remanente ${rem.toFixed(2)} se arrastra a la cuota #{carryTarget.number} (${Number(carryTarget.after).toFixed(2)}).
                        </p>
                      );
                    }
                    if (preview.partialInstallment) {
                      return (
                        <p className="pt-1 text-amber-300 font-semibold">
                          Última cuota: queda parcial/pendiente con ${Number(preview.partialInstallment.remaining).toFixed(2)} por pagar.
                        </p>
                      );
                    }
                    return null;
                  })()}
                  {preview?.settled && (
                    <p className="pt-1 text-emerald-400 font-semibold">
                      El financiamiento queda liquidado.
                    </p>
                  )}
                  {previewError && <p className="pt-1 text-rose-400 font-semibold">{previewError}</p>}
                </section>

                <div className="pt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={quickPaySaving}
                    onClick={() => {
                      setQuickPayModal({ open: false, loan: null });
                      setQuickPayAmount('');
                      setQuickPayInstallment('');
                    }}
                    className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={quickPaySaving || !preview}
                    className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-bold inline-flex items-center gap-2"
                  >
                    {quickPaySaving && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                    {quickPaySaving
                      ? 'Registrando…'
                      : isCashLoan
                        ? (cashPaymentType === 'capital' ? 'Confirmar Abono a Capital' : 'Confirmar Pago de Interés')
                        : quickPayMode === 'cuota' ? 'Confirmar Cuota' : 'Confirmar Abono'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
      {/* ============================================================== */}
      {/* MODAL: REGISTRAR / EDITAR PRODUCTO DEL CATÁLOGO               */}
      {/* ============================================================== */}
      {productModal.open && (
        <div role="dialog" aria-modal="true" aria-label="Producto" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className={`w-full max-w-md ${settingsModalCls} border rounded-3xl p-4 sm:p-6 shadow-2xl max-h-[90dvh] overflow-y-auto`}>
            <div className={`flex items-center justify-between pb-4 border-b ${settingsModalBorderCls}`}>
              <h3 className="font-bold text-base text-slate-200">
                {productModal.data ? 'Editar Producto' : 'Registro de producto'}
              </h3>
              <button type="button"
                onClick={() => setProductModal({ open: false, data: null })}
                className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (isUserExpired) {
                  notify(SUPPORT_CONTACT_TEXT, 'error');
                  return;
                }
                const paymentFrequency = productFormPaymentFrequency || '';
                const paymentDaysValue = paymentFrequency === 'quincenal'
                  ? productFormPaymentDays
                  : paymentFrequency === 'mensual'
                    ? [productFormPaymentDays[0]]
                    : [];
                const paymentWeekday = paymentFrequency === 'semanal' && productFormPaymentWeekday !== ''
                  ? Number(productFormPaymentWeekday)
                  : null;
                const scheduleError = validatePaymentSchedule(paymentFrequency, paymentWeekday, paymentDaysValue);
                if (scheduleError) {
                  notify(scheduleError, 'error');
                  return;
                }
                const paymentSchedule = normalizePaymentSchedule(
                  paymentFrequency,
                  paymentWeekday,
                  paymentDaysValue
                );
                const fd = new FormData(e.currentTarget);
                const rawCost = fd.get('costPrice');
                const installmentRates = {};
                for (const c of PRODUCT_INSTALLMENT_TERMS) {
                  const rateVal = Number(fd.get(`rate_${c}`));
                  const finalPrice = computeInstallmentSalePrice(rawCost, rateVal);
                  // El efectivo no tiene costo base, así que su precio final es 0;
                  // aun así debe conservar las tasas para poder ofrecer cuotas.
                  if (Number.isFinite(rateVal) && rateVal > 0 && (finalPrice > 0 || productFormIsCash)) {
                    installmentRates[String(c)] = Number(rateVal.toFixed(2));
                  }
                }
                const rawCostNum = Number(productFormCost);
                const bcvDayRate = Number(dolarRates?.oficial) || 0;
                const p2pSysRate = Number(dolarRates?.p2pAverage) || 0;
                const isUsdtPurchase = productFormIsUsdt && rawCostNum > 0 && bcvDayRate > 0 && p2pSysRate > 0;
                const effectiveCostPrice = isUsdtPurchase
                  ? Number(((rawCostNum * p2pSysRate) / bcvDayRate).toFixed(2))
                  : fd.get('costPrice');
                const payload = {
                  id: productModal.data?.id,
                  name: fd.get('name'),
                  costPrice: effectiveCostPrice,
                  stock: fd.get('stock'),
                  isCash: productFormIsCash,
                  isActive: true,
                  installmentRates,
                  ...paymentSchedule,
                  metadata: {
                    ...(productModal.data?.metadata && typeof productModal.data.metadata === 'object' ? productModal.data.metadata : {}),
                    purchase: isUsdtPurchase
                      ? {
                          currency: 'USDT',
                          originalCost: rawCostNum,
                          bcvRate: bcvDayRate,
                          p2pRate: p2pSysRate,
                        }
                      : null,
                  },
                };

                const res = await fetch('/api/products', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'x-user-id': currentUser.id
                  },
                  body: JSON.stringify(payload)
                });
                const d = await res.json();
                if (d.licenseExpired) {
                  notify(SUPPORT_CONTACT_TEXT, 'error');
                  return;
                }
                if (d.success) {
                  notify(d.message);
                  setProductModal({ open: false, data: null });
                  fetchAllData();
                } else {
                  notify(d.error || 'Error al guardar producto', 'error');
                }
              }}
              className="space-y-4 mt-4 text-xs"
            >
              <div>
                <label className="block text-slate-300 font-semibold mb-1">Nombre / Modelo del Equipo *</label>
                <input
                  type="text"
                  name="name"
                  required
                  defaultValue={productModal.data?.name || ''}
                  placeholder="Ej. iPhone 15 Pro 128GB"
                  className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-end gap-3">
                  <div className="flex-1">
                    <label className="block text-slate-300 font-semibold mb-1">
                      {productFormIsCash ? 'Monto base sugerido ($) (opcional)' : 'Costo (BCV) *'}
                    </label>
                    <input
                      type="number"
                      step="any"
                      name="costPrice"
                      required={!productFormIsCash}
                      value={productFormCost}
                      onChange={(e) => setProductFormCost(e.target.value)}
                      placeholder="650"
                      className={`w-full px-3 py-2 rounded-xl border font-bold ${settingsFieldTheme}`}
                    />
                  </div>
                  <label className="flex items-center gap-2 pb-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={productFormIsUsdt}
                      onChange={(e) => setProductFormIsUsdt(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-slate-700 peer-focus:outline-none rounded-full peer peer-checked:bg-emerald-500 relative transition-colors after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-4" />
                    <span className="text-xs font-semibold text-slate-300 whitespace-nowrap">Compra (USDT)</span>
                  </label>
                </div>

                {productFormIsUsdt && (
                  <div>
                    <label className="block text-slate-300 font-semibold mb-1">
                      Costo real (BCV)
                    </label>
                    <input
                      type="text"
                      readOnly
                      value={
                        Number(productFormCost) > 0 && Number(dolarRates?.oficial) > 0 && Number(dolarRates?.p2pAverage) > 0
                          ? ((Number(productFormCost) * Number(dolarRates.p2pAverage)) / Number(dolarRates.oficial)).toFixed(2)
                          : '—'
                      }
                      className={`w-full px-3 py-2 rounded-xl border font-bold opacity-80 cursor-not-allowed ${settingsFieldTheme}`}
                    />
                  </div>
                )}
              </div>

              {productFormIsCash ? (
                <div className="rounded-xl border border-sky-500/20 bg-sky-500/5 px-3 py-2.5 text-[11px] text-sky-300/90 leading-relaxed">
                  El dinero en efectivo <span className="font-semibold">no usa inventario</span>: no se valida ni se descuenta stock.
                  El solicitante captura libremente el monto. Para que aparezca en el formulario público, mantén el producto
                  <span className="font-semibold"> Activo</span> y configura al menos una tasa de interés (2 a 6 cuotas).
                </div>
              ) : (
                <div>
                  <label className="block text-slate-300 font-semibold mb-1">Cantidad en Inventario (Stock)</label>
                  <input
                    type="number"
                    name="stock"
                    defaultValue={productModal.data?.stock ?? 1}
                    className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                  />
                </div>
              )}

              <div>
                <p className="block text-slate-300 font-semibold mb-1">Tipo de producto</p>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de producto">
                  {[
                    { value: false, label: 'Producto físico', hint: 'Usa inventario' },
                    { value: true, label: 'Dinero en efectivo', hint: 'Monto libre, sin stock' },
                  ].map((option) => {
                    const selected = productFormIsCash === option.value;
                    return (
                      <label
                        key={String(option.value)}
                        className={`flex flex-col gap-0.5 rounded-xl border px-3 py-2 cursor-pointer text-xs ${
                          selected
                            ? `border-sky-500/60 bg-sky-500/10 ${themeDark ? 'text-sky-300' : 'text-sky-700'}`
                            : settingsFieldTheme
                        }`}
                      >
                        <input
                          type="radio"
                          name="isCash"
                          value={String(option.value)}
                          checked={selected}
                          onChange={() => setProductFormIsCash(option.value)}
                          className="sr-only"
                        />
                        <span className="font-semibold">{option.label}</span>
                        <span className="text-[10px] text-slate-400">{option.hint}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-slate-700/80 bg-slate-900/40 p-3 space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-300">
                  Tasas de interés por cuotas (%)
                </p>
                <div className="grid grid-cols-5 gap-2">
                  {PRODUCT_INSTALLMENT_TERMS.map((cuotas) => {
                    const rateValue = productFormRates[String(cuotas)] ?? '';
                    const effectivePreviewCost =
                      productFormIsUsdt && Number(productFormCost) > 0 && Number(dolarRates?.oficial) > 0 && Number(dolarRates?.p2pAverage) > 0
                        ? (Number(productFormCost) * Number(dolarRates.p2pAverage)) / Number(dolarRates.oficial)
                        : productFormCost;
                    const previewPrice = computeInstallmentSalePrice(effectivePreviewCost, rateValue);
                    return (
                      <div key={cuotas}>
                        <label className="block text-[10px] text-slate-400 font-semibold mb-1 text-center">
                          {cuotas} cuotas
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          name={`rate_${cuotas}`}
                          value={rateValue}
                          onChange={(e) =>
                            setProductFormRates((prev) => ({
                              ...prev,
                              [String(cuotas)]: e.target.value,
                            }))
                          }
                          placeholder="0"
                          className={`w-full px-2 py-1.5 rounded-lg border text-center font-bold tabular-nums ${settingsFieldTheme}`}
                        />
                        <div className="mt-1 text-center text-[10px] font-bold text-emerald-400 tabular-nums">
                          ${previewPrice.toFixed(2)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-slate-700/80 bg-slate-900/40 p-3 space-y-3">
                <div>
                  <label htmlFor="productPaymentFrequency" className="block text-slate-300 font-semibold mb-1">
                    Fecha de pago
                  </label>
                  <select
                    id="productPaymentFrequency"
                    value={productFormPaymentFrequency}
                    onChange={(e) => {
                      const nextFrequency = e.target.value;
                      setProductFormPaymentFrequency(nextFrequency);
                      // Limpia los valores que dejan de aplicar para no enviar datos residuales.
                      setProductFormPaymentWeekday('');
                      setProductFormPaymentDays(['', '']);
                    }}
                    className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                  >
                    <option value="">Selecciona una frecuencia</option>
                    {PAYMENT_FREQUENCIES.map((frequency) => (
                      <option key={frequency.value} value={frequency.value}>
                        {frequency.label}
                      </option>
                    ))}
                  </select>
                </div>

                {productFormPaymentFrequency === 'semanal' && (
                  <div>
                    <label htmlFor="productPaymentWeekday" className="block text-slate-300 font-semibold mb-1">
                      Día de cobro semanal *
                    </label>
                    <select
                      id="productPaymentWeekday"
                      required
                      value={productFormPaymentWeekday}
                      onChange={(e) => setProductFormPaymentWeekday(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                    >
                      <option value="">Selecciona el día</option>
                      {PAYMENT_WEEKDAYS.map((weekday) => (
                        <option key={weekday.value} value={weekday.value}>
                          {weekday.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {productFormPaymentFrequency === 'quincenal' && (
                  <div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="productPaymentDay1" className="block text-slate-300 font-semibold mb-1">
                          Primer día de cobro *
                        </label>
                        <input
                          id="productPaymentDay1"
                          type="number"
                          min="1"
                          max="31"
                          required
                          value={productFormPaymentDays[0]}
                          onChange={(e) =>
                            setProductFormPaymentDays((prev) => [e.target.value, prev[1] ?? ''])
                          }
                          placeholder="1"
                          className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                        />
                      </div>
                      <div>
                        <label htmlFor="productPaymentDay2" className="block text-slate-300 font-semibold mb-1">
                          Segundo día de cobro *
                        </label>
                        <input
                          id="productPaymentDay2"
                          type="number"
                          min="1"
                          max="31"
                          required
                          value={productFormPaymentDays[1] ?? ''}
                          onChange={(e) =>
                            setProductFormPaymentDays((prev) => [prev[0] ?? '', e.target.value])
                          }
                          placeholder="15"
                          className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                        />
                      </div>
                    </div>
                    <p className="mt-2 text-[11px] text-slate-400">
                      Deben ser días distintos, entre 1 y 31.
                    </p>
                  </div>
                )}

                {productFormPaymentFrequency === 'mensual' && (
                  <div>
                    <label htmlFor="productPaymentDay1" className="block text-slate-300 font-semibold mb-1">
                      Día de cobro del mes *
                    </label>
                    <input
                      id="productPaymentDay1"
                      type="number"
                      min="1"
                      max="31"
                      required
                      value={productFormPaymentDays[0]}
                      onChange={(e) =>
                        setProductFormPaymentDays((prev) => [e.target.value, prev[1] ?? ''])
                      }
                      placeholder="15"
                      className={`w-full px-3 py-2 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                    />
                  </div>
                )}

                {productFormPaymentFrequency && (
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Si el día elegido no existe en un mes más corto (por ejemplo, 29–31 en febrero),
                    el cobro se ajusta automáticamente al último día de ese mes.
                  </p>
                )}
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setProductModal({ open: false, data: null })}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold"
                >
                  Guardar Equipo
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: CARGAR PATRÓN DE COMPROBANTE (ADMIN)                    */}
      {/* ============================================================== */}
      {patternModal && (
        <div role="dialog" aria-modal="true" aria-label="Patrón de comprobante" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className={`w-full max-w-lg ${settingsModalCls} border rounded-2xl p-5 sm:p-6 shadow-2xl max-h-[90dvh] overflow-y-auto`}>
            <div className={`flex items-center justify-between pb-3 border-b ${settingsModalBorderCls}`}>
              <div>
                <h3 className="text-base font-semibold text-slate-200">
                  {editingPatternId ? 'Editar Patrón de Comprobante' : 'Cargar Patrón de Comprobante Oficial'}
                </h3>
                <p className={`${settingsDescCls} mt-1`}>
                  {editingPatternId
                    ? 'Actualiza el modelo, la imagen o el estado activo del patrón usado por el OCR.'
                    : 'Registra un modelo de comprobante y banco emisor para validación cruzada precisa del OCR.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => { resetPatternForm(); setPatternModal(false); }}
                className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveReceiptPattern} className="space-y-4 mt-4">
              <div>
                <label className={settingsLabelCls}>
                  Banco Emisor Oficial *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej. Banesco, Banco de Venezuela, Mercantil, BBVA Provincial..."
                  value={patternForm.bankName}
                  onChange={(e) => setPatternForm({ ...patternForm, bankName: e.target.value })}
                  className={`${settingsInputCls} font-medium`}
                />
              </div>

              <div>
                <label className={settingsLabelCls}>
                  Imagen de Comprobante Patrón (Capture Modelo)
                </label>
                <div
                  onClick={() => patternFileInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-700 hover:border-emerald-500 rounded-xl p-4 text-center cursor-pointer transition-colors bg-slate-800/30 hover:bg-slate-800/50"
                >
                  <input
                    type="file"
                    ref={patternFileInputRef}
                    accept="image/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        setPatternForm(prev => {
                          if (prev.filePreview?.startsWith('blob:')) URL.revokeObjectURL(prev.filePreview);
                          return {
                            ...prev,
                            file,
                            filePreview: URL.createObjectURL(file),
                            visualSignature: null
                          };
                        });
                        computeVisualSignature(file).then((signature) => {
                          setPatternForm(prev => prev.file === file ? { ...prev, visualSignature: signature } : prev);
                        });
                      }
                    }}
                    className="hidden"
                  />
                  {patternForm.filePreview ? (
                    <div className="space-y-2">
                      <PatternImage
                        src={patternForm.filePreview}
                        alt="Preview Patrón"
                        className="max-h-36 mx-auto rounded-xl object-contain border border-slate-700"
                        wrapperClassName="flex items-center justify-center"
                      />
                      <p className="text-xs text-emerald-400 font-semibold truncate">
                        {patternForm.file?.name || 'Imagen actual del patrón'}
                      </p>
                      <span className="text-xs text-slate-400">Click para sustituir imagen patrón</span>
                    </div>
                  ) : (
                    <div className="py-3">
                      <Upload className="w-7 h-7 text-emerald-400 mx-auto mb-1.5 opacity-80" />
                      <p className="text-xs font-semibold text-slate-300">
                        Subir captura o comprobante de referencia
                      </p>
                      <p className={`${settingsHelperCls} mt-1`}>Muestra oficial del banco</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className={settingsLabelCls}>
                    Formato de Referencia
                  </label>
                  <input
                    type="text"
                    placeholder="Ej. 8 a 12 dígitos"
                    value={patternForm.referenceFormat}
                    onChange={(e) => setPatternForm({ ...patternForm, referenceFormat: e.target.value })}
                    className={settingsInputCls}
                  />
                </div>
                <div>
                  <label className={settingsLabelCls}>
                    Palabras Clave (Separadas por coma)
                  </label>
                  <input
                    type="text"
                    placeholder="Ej. banesco, pagomovil, bdv"
                    value={patternForm.keywords}
                    onChange={(e) => setPatternForm({ ...patternForm, keywords: e.target.value })}
                    className={settingsInputCls}
                  />
                </div>
              </div>

              <div>
                <label className={settingsLabelCls}>
                  Notas de Identificación Visual
                </label>
                <textarea
                  rows={2}
                  placeholder="Ej. Franja verde superior con logotipo en blanco, texto de confirmación 'Transferencia Exitosa'"
                  value={patternForm.notes}
                  onChange={(e) => setPatternForm({ ...patternForm, notes: e.target.value })}
                  className={settingsTextareaCls}
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={patternForm.isActive}
                  onChange={(e) => setPatternForm(prev => ({ ...prev, isActive: e.target.checked }))}
                  className="w-4 h-4 accent-emerald-500"
                />
                Usar este patrón en el reconocimiento de comprobantes
              </label>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => { resetPatternForm(); setPatternModal(false); }}
                  className={`${settingsSecondaryBtnCls} flex-1`}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={patternForm.processing}
                  className={`${settingsPrimaryBtnCls} flex-1`}
                >
                  {patternForm.processing ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Guardando...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>{editingPatternId ? 'Actualizar Patrón' : 'Guardar Patrón'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: VACIAR DATOS (ADMIN, GRANULAR Y POR FECHA)             */}
      {/* ============================================================== */}
      {purgeModal.open && (
        <div role="dialog" aria-modal="true" aria-label="Depuración de datos" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className={`w-full max-w-lg ${settingsModalCls} border rounded-2xl p-5 sm:p-6 shadow-2xl max-h-[90dvh] overflow-y-auto`}>
            <div className={`flex items-center justify-between pb-4 border-b ${settingsModalBorderCls}`}>
              <div>
                <h3 className="text-base font-semibold text-slate-200">Vaciar datos del sistema</h3>
                <p className={`${settingsDescCls} mt-1`}>
                  Usuario seleccionado: <span className="text-slate-200 font-semibold">{purgeModal.user?.name || purgeModal.user?.username || '—'}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => !purgeModal.processing && setPurgeModal(prev => ({ ...prev, open: false }))}
                className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white disabled:opacity-40"
                disabled={purgeModal.processing}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 mt-4">
              <div className={`rounded-xl border p-3 ${settingsSubcardTheme}`}>
                <p className="text-xs font-semibold text-slate-200 mb-2">Datos a limpiar (granular)</p>
                <label className="flex items-center gap-2 text-xs font-semibold text-emerald-400 mb-2 pb-2 border-b border-slate-700/60 cursor-pointer">
                  <input
                    ref={selectAllPurgeRef}
                    type="checkbox"
                    checked={allPurgeTargetsSelected}
                    disabled={purgeModal.processing}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setPurgeModal(prev => ({
                        ...prev,
                        targets: Object.fromEntries(PURGE_TARGET_KEYS.map((key) => [key, checked]))
                      }));
                    }}
                    className="accent-emerald-500"
                  />
                  Seleccionar todos
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PURGE_TARGET_OPTIONS.map(([key, label]) => (
                    <label key={key} className="flex items-start gap-2 text-xs text-slate-300">
                      <input
                        type="checkbox"
                        checked={Boolean(purgeModal.targets?.[key])}
                        disabled={purgeModal.processing}
                        onChange={(e) => setPurgeModal(prev => ({
                          ...prev,
                          targets: { ...prev.targets, [key]: e.target.checked }
                        }))}
                        className="mt-0.5 accent-emerald-500"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
                <p className={`${settingsHelperCls} mt-2`}>Nota: la limpieza se aplica únicamente a los datos del usuario seleccionado y a los registros que coincidan con el filtro de fecha indicado.</p>
              </div>

              <div className={`rounded-xl border p-3 ${settingsSubcardTheme}`}>
                <p className="text-xs font-semibold text-slate-200 mb-2">Filtro de borrado por fecha</p>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={purgeModal.filter?.period || 'all'}
                    onChange={(e) => setPurgeModal(prev => ({ ...prev, filter: { ...prev.filter, period: e.target.value } }))}
                    className={`h-10 px-3 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`}
                  >
                    <option value="all">Todo (sin filtro)</option>
                    <option value="day">Día</option>
                    <option value="month">Mes</option>
                    <option value="year">Año</option>
                    <option value="until">Hasta una fecha en concreto</option>
                  </select>
                  {purgeModal.filter?.period === 'day' && (
                    <input type="date" value={purgeModal.filter.day || ''} onChange={(e) => setPurgeModal(prev => ({ ...prev, filter: { ...prev.filter, day: e.target.value } }))} className={`h-10 px-3 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`} />
                  )}
                  {purgeModal.filter?.period === 'month' && (
                    <input type="month" value={purgeModal.filter.month || ''} onChange={(e) => setPurgeModal(prev => ({ ...prev, filter: { ...prev.filter, month: e.target.value } }))} className={`h-10 px-3 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`} />
                  )}
                  {purgeModal.filter?.period === 'year' && (
                    <input type="number" min="2000" max="2100" step="1" value={purgeModal.filter.year || ''} onChange={(e) => setPurgeModal(prev => ({ ...prev, filter: { ...prev.filter, year: e.target.value } }))} className={`h-10 w-24 px-3 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`} placeholder="Año" />
                  )}
                  {purgeModal.filter?.period === 'until' && (
                    <input type="date" value={purgeModal.filter.until || ''} onChange={(e) => setPurgeModal(prev => ({ ...prev, filter: { ...prev.filter, until: e.target.value } }))} className={`h-10 px-3 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${settingsFieldTheme}`} />
                  )}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPurgeModal(prev => ({ ...prev, open: false }))}
                  disabled={purgeModal.processing}
                  className={settingsSecondaryBtnCls}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={purgeModal.processing || !somePurgeTargetsSelected}
                  onClick={async () => {
                    const targets = purgeModal.targets || {};
                    if (!somePurgeTargetsSelected) {
                      notify('Selecciona al menos un tipo de dato para vaciar', 'error');
                      return;
                    }
                    if (!confirm('¿Confirmas vaciar los datos seleccionados con el filtro indicado? Esta acción no se puede deshacer.')) return;
                    setPurgeModal(prev => ({ ...prev, processing: true }));
                    try {
                      const res = await fetch('/api/admin/purge', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'x-user-id': currentUser?.id || '' },
                        body: JSON.stringify({ userId: purgeModal.user?.id, target_user_id: purgeModal.user?.id, targets, filter: purgeModal.filter })
                      });
                      const d = await res.json();
                      if (d.licenseExpired) {
                        notify(SUPPORT_CONTACT_TEXT, 'error');
                      } else if (d.success) {
                        const s = d.summary || {};
                        notify(`Datos vaciados: pagos ${s.payments || 0}, financiamientos ${s.loans || 0}, clientes ${s.clients || 0}, productos ${s.products || 0}, e-commerce ${s.ecommerce || 0}, capital ${s.capital || 0}`);
                        setPurgeModal(prev => ({ ...prev, open: false, processing: false }));
                        fetchAllData();
                      } else {
                        notify(d.error || 'Error al vaciar datos', 'error');
                      }
                    } catch (err) {
                      notify('Error de red al vaciar datos', 'error');
                    } finally {
                      setPurgeModal(prev => ({ ...prev, processing: false }));
                    }
                  }}
                  className="h-10 px-4 bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded-xl text-sm transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  {purgeModal.processing ? 'Vaciando...' : 'Vaciar datos seleccionados'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: HISTORIAL / RÉCORD CREDITICIO DEL CLIENTE              */}
      {/* ============================================================== */}
      {viewHistoryClient && (
        <div role="dialog" aria-modal="true" aria-label="Historial del cliente" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className={`w-full max-w-2xl ${settingsModalCls} border rounded-3xl p-6 shadow-2xl max-h-[85dvh] overflow-y-auto`}>
            <div className={`flex items-center justify-between pb-4 border-b ${settingsModalBorderCls}`}>
              <div>
                <h3 className="font-bold text-base text-slate-200">Récord Crediticio e Historial</h3>
                <p className="text-xs text-slate-400">
                  {viewHistoryClient.name} • {viewHistoryClient.dni} • Confianza: <strong>{viewHistoryClient.trust?.label || computeClientTrust((loans || []).filter(l => l.clientId === viewHistoryClient.id), getTrustLevelConfig(settings)).label}</strong>
                </p>
              </div>
              <button type="button"
                onClick={() => setViewHistoryClient(null)}
                className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              {viewHistoryClient.creditHistory?.length === 0 ? (
                <div className="text-center py-8 text-slate-400">
                  Este cliente no posee financiamientos registrados aún.
                </div>
              ) : (
                viewHistoryClient.creditHistory.map((h, i) => (
                  <div key={i} className="p-4 rounded-2xl bg-slate-800/50 border border-slate-700/60 flex items-center justify-between">
                    <div>
                      <h5 className="font-bold text-slate-200 text-sm">{h.productName}</h5>
                      <p className="text-slate-400 text-xs">
                        Inicio: {h.startDate} • Cuotas: {h.paidCount}/{h.installmentsCount}
                      </p>
                    </div>
                    <div className="text-right">
                      <div className="font-extrabold text-emerald-400">${h.totalAmount}</div>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-bold uppercase ${h.status === 'moroso' ? 'bg-rose-500/10 text-rose-400' : 'bg-emerald-500/10 text-emerald-400'
                        }`}>
                        {h.status}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: REGISTRO MANUAL DE TRANSACCIÓN (SIN OCR)                 */}
      {/* ============================================================== */}
      {manualRecord.open && (
        <div role="dialog" aria-modal="true" aria-label="Registro manual" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className={`w-full max-w-md ${settingsModalCls} border rounded-2xl p-5 sm:p-6 shadow-2xl max-h-[90dvh] overflow-y-auto`}>
            <div className={`flex items-center justify-between pb-3 border-b ${settingsModalBorderCls}`}>
              <div>
                <h3 className="text-base font-semibold text-slate-200">
                  {manualRecord.mode === 'edit' ? 'Editar registro P2P' : 'Registro manual'}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeManualRecord}
                disabled={manualRecord.saving}
                className="p-1.5 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleManualRecordSubmit} className="space-y-4 mt-4">
              {manualRecord.mode === 'edit' && (
                <div>
                  <label className={settingsLabelCls}>Fecha *</label>
                  <input
                    type="date"
                    required
                    value={manualRecord.date}
                    onChange={(e) => setManualRecord(prev => ({ ...prev, date: e.target.value }))}
                    className={settingsInputCls}
                  />
                </div>
              )}

              <div>
                <label className={settingsLabelCls}>Tipo de operación *</label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setManualRecord(prev => ({ ...prev, type: 'compra' }))}
                    className={`py-2 px-3 rounded-xl text-xs font-bold transition-all ${manualRecord.type === 'compra'
                        ? 'bg-rose-600 text-white shadow-md'
                        : 'bg-slate-800 text-slate-400 hover:text-white'
                      }`}
                  >
                    Compra
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualRecord(prev => ({ ...prev, type: 'venta' }))}
                    className={`py-2 px-3 rounded-xl text-xs font-bold transition-all ${manualRecord.type === 'venta'
                        ? 'bg-emerald-500 text-slate-950 shadow-md'
                        : 'bg-slate-800 text-slate-400 hover:text-white'
                      }`}
                  >
                    Venta
                  </button>
                </div>
              </div>

              <div>
                <label className={settingsLabelCls}>Banco emisor *</label>
                <select
                  required
                  value={manualRecord.bankOrigin}
                  onChange={(e) => setManualRecord(prev => ({ ...prev, bankOrigin: e.target.value }))}
                  className={`${settingsInputCls} font-medium`}
                >
                  <option value="">Selecciona un banco</option>
                  <option value="Provincia">Provincia</option>
                  <option value="Venezuela">Venezuela</option>
                  <option value="Banesco">Banesco</option>
                  <option value="Mercantil">Mercantil</option>
                  <option value="Bancamiga">Bancamiga</option>
                </select>
              </div>

              <div>
                <label className={settingsLabelCls}>Referencia *</label>
                <input
                  type="text"
                  required
                  placeholder="Número de referencia de la operación"
                  value={manualRecord.reference}
                  onChange={(e) => setManualRecord(prev => ({ ...prev, reference: e.target.value }))}
                  className={`${settingsInputCls} font-mono`}
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className={settingsLabelCls}>Monto en Bs *</label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={manualRecord.amountBs}
                    onChange={(e) => setManualRecord(prev => ({ ...prev, amountBs: e.target.value }))}
                    className={`${settingsInputCls} font-mono`}
                  />
                </div>
                <div>
                  <label className={settingsLabelCls}>Monto USDT *</label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={manualRecord.amountUsdt}
                    onChange={(e) => setManualRecord(prev => ({ ...prev, amountUsdt: e.target.value }))}
                    className={`${settingsInputCls} font-mono`}
                  />
                </div>
                <div>
                  <label className={settingsLabelCls}>Comisión (Bs)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={manualRecord.feeBs}
                    onChange={(e) => setManualRecord(prev => ({ ...prev, feeBs: e.target.value }))}
                    className={`${settingsInputCls} font-mono`}
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-700/60 bg-slate-800/40 p-3 space-y-1">
                <p className="text-xs text-slate-400">
                  Fecha: <span className="text-slate-200 font-semibold">{manualRecord.date || todayLocalIso()}</span>
                </p>
                <p className="text-xs text-slate-400">
                  Tasa P2P: <span className="text-emerald-400 font-semibold">
                    {manualP2pRate !== null
                      ? `${manualP2pRate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs/USDT`
                      : '—'}
                  </span>
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeManualRecord}
                  disabled={manualRecord.saving}
                  className={`px-4 py-2 rounded-xl border text-xs font-semibold hover:bg-slate-800 disabled:opacity-40 ${themeDark ? 'border-slate-700 text-slate-300' : 'border-slate-300 text-slate-900'}`}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={manualRecord.saving}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-xs font-bold disabled:opacity-50"
                >
                  {manualRecord.saving ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Guardando...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>{manualRecord.mode === 'edit' ? 'Guardar cambios' : 'Guardar registro'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
