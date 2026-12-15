'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  AppUser,
  CashMovement,
  CashMovementKind,
  CollectionLog,
  Customer,
  Installment,
  InventoryItem,
  Investment,
  InvestmentWithdrawal,
  PaymentMethod,
  PaymentRecord,
  PurchaseHistoryEntry,
  Sale,
  SaleItem,
  SalePaymentBreakdown,
  SaleReturn,
  ServiceOrder,
  ServiceOrderPartUsage,
  StoreSettings,
  UserRole,
  WithdrawalReasonType,
} from '@/types/domain';
import { buildInitialSeed } from '@/lib/supabase/initial-seed';
import { formatCPF, isValidCPF } from '@/lib/calculators/spintax-whatsapp';
import {
  getSaleItems,
  purchaseTotal,
  purchaseUnitCostWithExtra,
  unitCostOf,
  weightedAverageCost,
} from '@/lib/calculators/caixa';

const STORAGE_KEY = 'primecell_erp_clean_v1';
const AUTH_SESSION_KEY = 'primecell_auth_session_v1';

function addDays(baseDateStr: string, days: number): string {
  const d = new Date(`${baseDateStr}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

function getTodayStr(): string {
  return new Date().toISOString().split('T')[0];
}

// Avisos de falha de gravação: a tela mostra um alerta em vez de fingir que salvou.
let reportSyncError: (message: string) => void = () => {};
let reportUnauthorized: () => void = () => {};

async function postToStoreApi(body: unknown, context: string) {
  try {
    const res = await fetch('/api/store', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) return;
    // Sem Supabase configurado o sistema roda só com o cache local deste navegador
    if (res.status === 400) return;
    if (res.status === 401) {
      reportUnauthorized();
      return;
    }
    let detail = '';
    try {
      detail = (await res.json()).error || '';
    } catch {
      // ignore
    }
    reportSyncError(`${context}: ${detail || `erro ${res.status}`}`);
  } catch (err) {
    console.error(context, err);
    reportSyncError(`${context}: sem conexão com o servidor`);
  }
}

function persistTableToApi(table: string, data: unknown) {
  return postToStoreApi({ table, data }, `Falha ao gravar em ${table}`);
}

function deleteRowFromApi(table: string, idOrIds: string | string[]) {
  return postToStoreApi(
    Array.isArray(idOrIds)
      ? { action: 'delete_row', table, ids: idOrIds }
      : { action: 'delete_row', table, id: idOrIds },
    `Falha ao excluir de ${table}`
  );
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function newApprovalToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Próximo código sequencial (VEN-101, OS-0012...) sem repetir após exclusões
function nextCode(existing: string[], prefix: string, start: number, pad = 0) {
  const max = existing.reduce((acc, code) => {
    const m = code.match(/(\d+)\s*$/);
    return m ? Math.max(acc, Number(m[1])) : acc;
  }, start - 1);
  return `${prefix}${String(max + 1).padStart(pad, '0')}`;
}

function buildPaymentRecord(
  amount: number,
  method: PaymentMethod,
  userName: string
): PaymentRecord {
  return {
    id: newId('pay'),
    amount: Number(amount.toFixed(2)),
    method,
    at: new Date().toISOString(),
    user_name: userName,
  };
}

// Peças que saem do estoque da loja (as compradas sob encomenda já nascem com o saldo descontado)
function stockPartQuantities(parts: ServiceOrderPartUsage[] = []) {
  const map = new Map<string, number>();
  for (const p of parts) {
    if (!p.inventory_item_id || p.need_to_buy) continue;
    map.set(
      p.inventory_item_id,
      (map.get(p.inventory_item_id) || 0) + (Number(p.quantity) || 1)
    );
  }
  return map;
}

function sumPartsCost(parts: ServiceOrderPartUsage[] = []) {
  return parts.reduce(
    (acc, p) => acc + (Number(p.unit_cost) || 0) * (Number(p.quantity) || 1),
    0
  );
}

export interface CreateCrediarioSaleInput {
  customerId: string;
  soldItemId: string;
  quantitySold?: number;
  salePrice: number;
  discount: number;
  cashDownPayment: number;
  hasTradeIn: boolean;
  tradeInBrand?: string;
  tradeInModel?: string;
  tradeInStorage?: string;
  tradeInColor?: string;
  tradeInImei?: string;
  tradeInBattery?: number;
  tradeInValue: number;
  tradeInSuggestedResalePrice?: number;
  tradeInNeedsRepair?: boolean;
  tradeInRepairDefect?: string;
  tradeInRepairPartsCost?: number;
  paymentType: 'avista' | 'crediario' | 'cartao';
  monthlyRatePercent: number;
  installmentsCount: number;
  suggestedInstallmentValue: number;
  finalInstallmentValue: number;
  firstDueDate: string;
  downPaymentMethod?: PaymentMethod;
  warrantyDays?: number;
  notes?: string;
}

export interface CreateMultiItemSaleInput {
  customerId?: string;
  items: Array<{
    itemId: string;
    quantity: number;
    isGift?: boolean; // Brinde: baixa o estoque, preço zero
    warrantyDays?: number;
  }>;
  discount: number;
  discountReason?: string;
  paymentType: 'avista' | 'cartao';
  paymentBreakdown?: SalePaymentBreakdown;
  hasTradeIn?: boolean;
  tradeInBrand?: string;
  tradeInModel?: string;
  tradeInStorage?: string;
  tradeInColor?: string;
  tradeInImei?: string;
  tradeInBattery?: number;
  tradeInValue?: number;
  tradeInSuggestedResalePrice?: number;
  tradeInNeedsRepair?: boolean;
  tradeInRepairDefect?: string;
  tradeInRepairPartsCost?: number;
  notes?: string;
}

export interface CreateWithdrawalInput {
  investmentId: string;
  assetType: 'cash' | 'device';
  reasonType: WithdrawalReasonType;
  amount: number;
  inventoryItemId?: string | null;
  targetInvestmentId?: string | null;
  notes?: string;
}

interface StoreContextType {
  isHydrated: boolean;
  supabaseConnected: boolean;
  isAuthenticated: boolean;
  schemaOutdated: boolean;
  syncError: string | null;
  clearSyncError: () => void;
  refreshData: () => Promise<void>;
  settings: StoreSettings;
  users: AppUser[];
  currentUser: AppUser;
  setCurrentUserId: (userId: string) => void;
  login: (
    identifier: string,
    password: string
  ) => Promise<{
    ok: boolean;
    error?: string;
  }>;
  logout: () => void;
  hasRole: (role: UserRole) => boolean;
  canAccessInvestment: (investmentId: string) => boolean;
  investments: Investment[];
  visibleInvestments: Investment[];
  withdrawals: InvestmentWithdrawal[];
  customers: Customer[];
  inventory: InventoryItem[];
  sales: Sale[];
  installments: Installment[];
  serviceOrders: ServiceOrder[];
  collectionLogs: CollectionLog[];
  cashMovements: CashMovement[];
  updateSettings: (partial: Partial<StoreSettings>) => void;
  addUser: (input: {
    name: string;
    username: string;
    email: string;
    password: string;
    roles: UserRole[];
    allowed_investment_ids: string[];
  }) => void;
  updateUser: (
    userId: string,
    partial: Partial<
      Pick<
        AppUser,
        | 'name'
        | 'username'
        | 'email'
        | 'password'
        | 'roles'
        | 'allowed_investment_ids'
        | 'active'
      >
    >
  ) => void;
  deleteUser: (userId: string) => void;
  toggleUserAccessOnInvestment: (investmentId: string, userId: string) => void;
  addInvestment: (input: {
    name: string;
    description: string;
    initial_capital: number;
    start_date: string;
    allowed_user_ids?: string[];
    notes?: string;
  }) => void;
  updateInvestment: (
    investmentId: string,
    partial: Partial<Omit<Investment, 'id' | 'created_at'>>
  ) => void;
  deleteInvestment: (investmentId: string) => void;
  createWithdrawal: (input: CreateWithdrawalInput) => void;
  updateWithdrawal: (
    withdrawalId: string,
    partial: Partial<Omit<InvestmentWithdrawal, 'id' | 'created_at'>>
  ) => void;
  deleteWithdrawal: (withdrawalId: string) => void;
  addCustomer: (input: Omit<Customer, 'id' | 'created_at'>) => Customer;
  updateCustomer: (
    customerId: string,
    partial: Partial<Omit<Customer, 'id' | 'created_at'>>
  ) => void;
  deleteCustomer: (customerId: string) => void;
  toggleCustomerOptIn: (customerId: string) => void;
  addInventoryItem: (
    input: Omit<InventoryItem, 'id' | 'created_at' | 'generation'> & {
      repair_cost?: number;
      initialPurchase?: {
        supplier_name?: string;
        payment_method: PaymentMethod | 'a_prazo';
        due_date?: string | null;
      };
    }
  ) => void;
  updateInventoryItem: (
    itemId: string,
    partial: Partial<InventoryItem>
  ) => void;
  deleteInventoryItem: (itemId: string) => void;
  addPurchaseToInventoryItem: (
    itemId: string,
    entry: {
      quantity: number;
      unit_cost: number;
      extra_cost?: number;
      supplier_or_notes?: string;
      supplier_name?: string;
      suggested_price?: number;
      payment_method: PaymentMethod | 'a_prazo';
      due_date?: string | null;
    }
  ) => void;
  payPurchase: (input: {
    itemId: string;
    purchaseId: string;
    amount: number;
    method: PaymentMethod;
  }) => void;
  updatePurchaseInInventoryItem: (
    itemId: string,
    purchaseId: string,
    partial: {
      quantity: number;
      unit_cost: number;
      extra_cost?: number;
      supplier_or_notes?: string;
    }
  ) => void;
  deletePurchaseFromInventoryItem: (
    itemId: string,
    purchaseId: string,
    deductFromStock?: boolean
  ) => void;
  createSaleWithTradeIn: (input: CreateCrediarioSaleInput) => Sale;
  createMultiItemSale: (input: CreateMultiItemSaleInput) => Sale;
  updateSale: (saleId: string, partial: Partial<Sale>) => void;
  deleteSale: (
    saleId: string,
    options?: { restoreStock?: boolean }
  ) => void;
  settleSalePendingAmount: (input: {
    saleId: string;
    amountPaidNow: number;
    paymentMethodLabel: string;
  }) => void;
  registerSaleReturn: (input: {
    saleId: string;
    lines: Array<{ saleItemId: string; quantity: number }>;
    restock: boolean;
    refundAmount: number;
    refundMethod: PaymentMethod | 'sem_reembolso';
    reason: string;
  }) => void;
  payInstallment: (input: {
    installmentId: string;
    paidAmount: number;
    lateFeeApplied: number;
    interestApplied: number;
    discountApplied?: number;
    paidMethod?: PaymentMethod;
  }) => void;
  markInstallmentLoss: (installmentId: string) => void;
  updateInstallment: (
    installmentId: string,
    partial: Partial<Installment>
  ) => void;
  deleteInstallment: (installmentId: string) => void;
  addServiceOrder: (
    input: Omit<ServiceOrder, 'id' | 'code' | 'created_at'>
  ) => void;
  updateServiceOrder: (
    id: string,
    partial: Partial<Omit<ServiceOrder, 'id' | 'code' | 'created_at'>>
  ) => void;
  deleteServiceOrder: (id: string, options?: { restoreParts?: boolean }) => void;
  updateServiceOrderStatus: (
    id: string,
    status: ServiceOrder['status']
  ) => void;
  receiveServiceOrderPayment: (input: {
    serviceOrderId: string;
    amount: number;
    method: PaymentMethod;
  }) => void;
  /** Gera (ou reutiliza) o link público para o cliente aprovar o orçamento. Devolve o token. */
  requestServiceOrderApproval: (serviceOrderId: string) => string | null;
  addCashMovement: (input: {
    kind: CashMovementKind;
    direction: 'in' | 'out';
    method: PaymentMethod;
    amount: number;
    description: string;
  }) => void;
  deleteCashMovement: (id: string) => void;
  confirmServiceOrderPartPurchase: (input: {
    serviceOrderId: string;
    partUsageId: string;
    unitCost: number;
    quantityBought?: number;
    suggestedResalePrice?: number;
    supplierNotes?: string;
    paymentMethod?: PaymentMethod | 'a_prazo';
    dueDate?: string | null;
  }) => void;
  recordCollectionSent: (input: {
    installmentId: string;
    customerId: string;
    customerName: string;
    phoneWhatsapp: string;
    messageSent: string;
    delaySeconds: number;
    dispatchMode: 'connector' | 'web_fallback';
  }) => void;
  syncAllToSupabase: () => Promise<{ ok: boolean; message: string }>;
  resetDemoData: () => void;
}

const StoreContext = createContext<StoreContextType | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const seed = buildInitialSeed();
  const [isHydrated, setIsHydrated] = useState(false);
  const [supabaseConnected, setSupabaseConnected] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [settings, setSettings] = useState<StoreSettings>(seed.settings);
  const [users, setUsers] = useState<AppUser[]>(seed.users);
  const [currentUserId, setCurrentUserId] = useState<string>(seed.users[0].id);
  const [investments, setInvestments] = useState<Investment[]>([]);
  const [withdrawals, setWithdrawals] = useState<InvestmentWithdrawal[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [installments, setInstallments] = useState<Installment[]>([]);
  const [serviceOrders, setServiceOrders] = useState<ServiceOrder[]>([]);
  const [collectionLogs, setCollectionLogs] = useState<CollectionLog[]>([]);
  const [cashMovements, setCashMovements] = useState<CashMovement[]>([]);
  const [schemaOutdated, setSchemaOutdated] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const clearOperationalState = () => {
    setInvestments([]);
    setWithdrawals([]);
    setCustomers([]);
    setInventory([]);
    setSales([]);
    setInstallments([]);
    setServiceOrders([]);
    setCollectionLogs([]);
    setCashMovements([]);
  };

  useEffect(() => {
    reportSyncError = (message) => setSyncError(message);
    reportUnauthorized = () => {
      setIsAuthenticated(false);
      clearOperationalState();
    };
    return () => {
      reportSyncError = () => {};
      reportUnauthorized = () => {};
    };
  }, []);

  const loadData = async () => {
    {
      // Limpa chaves antigas de demonstração
      try {
        localStorage.removeItem('istore_erp_state_v2');
      } catch {
        // ignore
      }

      let loadedUsers: AppUser[] = seed.users;

      try {
        const res = await fetch('/api/store', { cache: 'no-store' });
        if (res.status === 401) {
          // Banco conectado, mas sem sessão: nenhum dado é carregado até o login
          const data = await res.json().catch(() => ({}));
          setSupabaseConnected(true);
          if (data.storeName) {
            setSettings((prev) => ({ ...prev, store_name: data.storeName }));
          }
          setIsAuthenticated(false);
          clearOperationalState();
          try {
            localStorage.removeItem(STORAGE_KEY);
          } catch {
            // ignore
          }
          setIsHydrated(true);
          return;
        }
        if (res.ok) {
          const data = await res.json();
          if (data.connected) {
            setSupabaseConnected(true);
            if (data.settings) setSettings(data.settings);
            if (data.users && data.users.length > 0) {
              loadedUsers = data.users;
              setUsers(data.users);
            }
            setInvestments(data.investments || []);
            setWithdrawals(data.withdrawals || []);
            setCustomers(data.customers || []);
            setInventory(data.inventory || []);
            setSales(data.sales || []);
            setInstallments(data.installments || []);
            setServiceOrders(data.serviceOrders || []);
            setCollectionLogs(data.collectionLogs || []);
            setCashMovements(data.cashMovements || []);
            setSchemaOutdated(Boolean(data.schemaOutdated));

            // A sessão é validada no servidor (cookie httpOnly)
            const sessionUser = loadedUsers.find(
              (u) => u.id === data.currentUserId
            );
            if (sessionUser) {
              setCurrentUserId(sessionUser.id);
              setIsAuthenticated(true);
            } else {
              setIsAuthenticated(false);
            }

            setIsHydrated(true);
            return;
          }
        }
      } catch (err) {
        console.error('Fallback para cache local:', err);
      }

      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.settings) setSettings(parsed.settings);
          if (parsed.users && parsed.users.length > 0) {
            loadedUsers = parsed.users;
            setUsers(parsed.users);
          }
          if (parsed.investments) setInvestments(parsed.investments);
          if (parsed.withdrawals) setWithdrawals(parsed.withdrawals);
          if (parsed.customers) setCustomers(parsed.customers);
          if (parsed.inventory) setInventory(parsed.inventory);
          if (parsed.sales) setSales(parsed.sales);
          if (parsed.installments) setInstallments(parsed.installments);
          if (parsed.serviceOrders) setServiceOrders(parsed.serviceOrders);
          if (parsed.collectionLogs) setCollectionLogs(parsed.collectionLogs);
          if (parsed.cashMovements) setCashMovements(parsed.cashMovements);
        }

        const savedAuthUserId = localStorage.getItem(AUTH_SESSION_KEY);
        if (savedAuthUserId) {
          const found = loadedUsers.find(
            (u) => u.id === savedAuthUserId && u.active !== false
          );
          if (found) {
            setCurrentUserId(found.id);
            setIsAuthenticated(true);
          }
        }
      } catch (e) {
        console.error('Erro ao hidratar estado local:', e);
      } finally {
        setIsHydrated(true);
      }
    }
  };

  useEffect(() => {
    // Carga inicial dos dados (busca no servidor e só então atualiza o estado)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isHydrated) return;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          settings,
          users,
          currentUserId,
          investments,
          withdrawals,
          customers,
          inventory,
          sales,
          installments,
          serviceOrders,
          collectionLogs,
          cashMovements,
        })
      );
    } catch (e) {
      console.error('Erro ao salvar estado:', e);
    }
  }, [
    isHydrated,
    settings,
    users,
    currentUserId,
    investments,
    withdrawals,
    customers,
    inventory,
    sales,
    installments,
    serviceOrders,
    collectionLogs,
    cashMovements,
  ]);

  const currentUser =
    users.find((u) => u.id === currentUserId) || users[0] || seed.users[0];

  const login = async (
    identifier: string,
    password: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (supabaseConnected) {
      // Com banco conectado a senha é conferida no servidor
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier, password }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error || 'Falha ao autenticar.' };
        }
        await loadData();
        return { ok: true };
      } catch {
        return { ok: false, error: 'Sem conexão com o servidor.' };
      }
    }

    // Modo local (sem Supabase configurado): dados só neste navegador
    const cleanId = identifier.trim().toLowerCase();
    const target = users.find(
      (u) =>
        u.username?.toLowerCase() === cleanId ||
        u.email?.toLowerCase() === cleanId ||
        u.name?.toLowerCase() === cleanId
    );

    if (!target) {
      return { ok: false, error: 'Usuário ou e-mail não encontrado.' };
    }
    if (target.active === false) {
      return {
        ok: false,
        error: 'Este usuário está desativado. Contate o Administrador.',
      };
    }
    const expectedPwd = target.password || 'admin123';
    if (password !== expectedPwd) {
      return { ok: false, error: 'Senha incorreta.' };
    }

    setCurrentUserId(target.id);
    setIsAuthenticated(true);
    try {
      localStorage.setItem(AUTH_SESSION_KEY, target.id);
    } catch {
      // ignore
    }
    return { ok: true };
  };

  const logout = () => {
    setIsAuthenticated(false);
    try {
      localStorage.removeItem(AUTH_SESSION_KEY);
    } catch {
      // ignore
    }
    if (supabaseConnected) {
      clearOperationalState();
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore
      }
      fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    }
  };

  const hasRole = (role: UserRole): boolean => {
    if (!currentUser) return false;
    if (currentUser.roles.includes('admin')) return true;
    return currentUser.roles.includes(role);
  };

  const canAccessInvestment = (investmentId: string): boolean => {
    if (!currentUser) return false;
    if (currentUser.roles.includes('admin')) return true;
    if (investmentId === 'loja') return hasRole('venda_loja');
    const inv = investments.find((i) => i.id === investmentId);
    const inUserList = currentUser.allowed_investment_ids?.includes(investmentId);
    const inInvList = inv?.allowed_user_ids?.includes(currentUser.id);
    return Boolean(inUserList || inInvList);
  };

  const visibleInvestments = investments.filter((inv) =>
    canAccessInvestment(inv.id)
  );

  const updateSettings = (partial: Partial<StoreSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...partial };
      persistTableToApi('store_settings', next);
      return next;
    });
  };

  const addUser: StoreContextType['addUser'] = (input) => {
    const newUserId = `user-${Date.now()}`;
    const cleanUsername =
      input.username.trim().toLowerCase() ||
      input.email.split('@')[0].toLowerCase();
    const newUser: AppUser = {
      id: newUserId,
      name: input.name.trim(),
      username: cleanUsername,
      email: input.email.trim() || `${cleanUsername}@loja.com`,
      password: input.password || '123456',
      roles: input.roles.length > 0 ? input.roles : ['cobranca'],
      allowed_investment_ids: input.allowed_investment_ids,
      active: true,
      created_at: new Date().toISOString(),
    };
    persistTableToApi('app_users', newUser);
    if (supabaseConnected) {
      const { password: _pwd, ...withoutPwd } = newUser;
      void _pwd;
      setUsers((prev) => [...prev, withoutPwd]);
    } else {
      setUsers((prev) => [...prev, newUser]);
    }

    setInvestments((prev) =>
      prev.map((inv) => {
        if (!input.allowed_investment_ids.includes(inv.id)) return inv;
        const updated = {
          ...inv,
          allowed_user_ids: Array.from(
            new Set([...(inv.allowed_user_ids || []), newUserId])
          ),
        };
        persistTableToApi('investments', updated);
        return updated;
      })
    );
  };

  const updateUser: StoreContextType['updateUser'] = (userId, partial) => {
    setUsers((prev) =>
      prev.map((u) => {
        if (u.id !== userId) return u;
        const updated = { ...u, ...partial };
        persistTableToApi('app_users', updated);
        if (!supabaseConnected) return updated;
        // Conectado: a senha vai só para o servidor (hash); não fica no navegador
        const { password: _pwd, ...withoutPwd } = updated;
        void _pwd;
        return withoutPwd;
      })
    );
  };

  const deleteUser: StoreContextType['deleteUser'] = (userId) => {
    if (userId === currentUser.id) return;
    setUsers((prev) => prev.filter((u) => u.id !== userId));
    deleteRowFromApi('app_users', userId);
  };

  const toggleUserAccessOnInvestment = (
    investmentId: string,
    userId: string
  ) => {
    const inv = investments.find((i) => i.id === investmentId);
    if (!inv) return;
    const hasAccess = (inv.allowed_user_ids || []).includes(userId);

    setInvestments((prev) =>
      prev.map((i) => {
        if (i.id !== investmentId) return i;
        const current = new Set(i.allowed_user_ids || []);
        if (hasAccess) current.delete(userId);
        else current.add(userId);
        const updated = { ...i, allowed_user_ids: Array.from(current) };
        persistTableToApi('investments', updated);
        return updated;
      })
    );

    setUsers((prev) =>
      prev.map((u) => {
        if (u.id !== userId) return u;
        const current = new Set(u.allowed_investment_ids || []);
        if (hasAccess) current.delete(investmentId);
        else current.add(investmentId);
        const updated = { ...u, allowed_investment_ids: Array.from(current) };
        persistTableToApi('app_users', updated);
        return updated;
      })
    );
  };

  const addInvestment: StoreContextType['addInvestment'] = (input) => {
    const newInvId = `inv-${Date.now()}`;
    const allowedUsers =
      input.allowed_user_ids && input.allowed_user_ids.length > 0
        ? input.allowed_user_ids
        : [currentUser.id];

    const newInv: Investment = {
      id: newInvId,
      name: input.name,
      description: input.description,
      initial_capital: Number(input.initial_capital),
      start_date: input.start_date || getTodayStr(),
      status: 'active',
      allowed_user_ids: allowedUsers,
      notes: input.notes,
      created_at: new Date().toISOString(),
    };
    setInvestments((prev) => [newInv, ...prev]);
    persistTableToApi('investments', newInv);
  };

  const updateInvestment: StoreContextType['updateInvestment'] = (
    investmentId,
    partial
  ) => {
    setInvestments((prev) =>
      prev.map((inv) => {
        if (inv.id !== investmentId) return inv;
        const updated: Investment = { ...inv, ...partial };
        persistTableToApi('investments', updated);
        return updated;
      })
    );
  };

  const deleteInvestment: StoreContextType['deleteInvestment'] = (
    investmentId
  ) => {
    setInvestments((prev) => prev.filter((inv) => inv.id !== investmentId));
    deleteRowFromApi('investments', investmentId);
  };

  const createWithdrawal: StoreContextType['createWithdrawal'] = (input) => {
    const sourceInv = investments.find((i) => i.id === input.investmentId);
    if (!sourceInv) return;

    const targetInv = input.targetInvestmentId
      ? investments.find((i) => i.id === input.targetInvestmentId)
      : null;

    let itemName: string | null = null;
    let effectiveAmount = Number(input.amount) || 0;

    if (input.assetType === 'device' && input.inventoryItemId) {
      const targetItem = inventory.find((i) => i.id === input.inventoryItemId);
      if (targetItem) {
        itemName = `${targetItem.brand} ${targetItem.model} (${targetItem.imei || 'S/N'})`;
        if (effectiveAmount <= 0) {
          effectiveAmount =
            (targetItem.purchase_cost || 0) + (targetItem.repair_cost || 0);
        }

        if (
          input.reasonType === 'mover_planilha' &&
          input.targetInvestmentId
        ) {
          setInventory((prev) =>
            prev.map((item) => {
              if (item.id !== targetItem.id) return item;
              const updated = {
                ...item,
                investment_id: input.targetInvestmentId!,
                notes: `${item.notes || ''} [Movido da ${sourceInv.name}]`.trim(),
              };
              persistTableToApi('inventory_items', updated);
              return updated;
            })
          );
        } else {
          setInventory((prev) =>
            prev.map((item) => {
              if (item.id !== targetItem.id) return item;
              const updated: InventoryItem = {
                ...item,
                status: 'withdrawn',
                quantity: 0,
              };
              persistTableToApi('inventory_items', updated);
              return updated;
            })
          );
        }
      }
    }

    const newWithdrawal: InvestmentWithdrawal = {
      id: `wd-${Date.now()}`,
      investment_id: input.investmentId,
      target_investment_id:
        input.reasonType === 'mover_planilha'
          ? input.targetInvestmentId || null
          : null,
      target_investment_name:
        input.reasonType === 'mover_planilha' ? targetInv?.name || null : null,
      asset_type: input.assetType,
      reason_type: input.reasonType,
      amount: effectiveAmount,
      inventory_item_id: input.inventoryItemId || null,
      inventory_item_name: itemName,
      performed_by_user_id: currentUser.id,
      performed_by_user_name: currentUser.name,
      notes: input.notes,
      created_at: new Date().toISOString(),
    };

    setWithdrawals((prev) => [newWithdrawal, ...prev]);
    persistTableToApi('investment_withdrawals', newWithdrawal);
  };

  const updateWithdrawal: StoreContextType['updateWithdrawal'] = (
    withdrawalId,
    partial
  ) => {
    setWithdrawals((prev) =>
      prev.map((w) => {
        if (w.id !== withdrawalId) return w;
        const updated: InvestmentWithdrawal = { ...w, ...partial };
        persistTableToApi('investment_withdrawals', updated);
        return updated;
      })
    );
  };

  const deleteWithdrawal: StoreContextType['deleteWithdrawal'] = (
    withdrawalId
  ) => {
    const target = withdrawals.find((w) => w.id === withdrawalId);
    if (target && target.asset_type === 'device' && target.inventory_item_id) {
      setInventory((prev) =>
        prev.map((item) => {
          if (item.id !== target.inventory_item_id) return item;
          const updated: InventoryItem = {
            ...item,
            investment_id: target.investment_id,
            status: 'in_stock',
            quantity: Math.max(1, item.quantity || 1),
          };
          persistTableToApi('inventory_items', updated);
          return updated;
        })
      );
    }
    setWithdrawals((prev) => prev.filter((w) => w.id !== withdrawalId));
    deleteRowFromApi('investment_withdrawals', withdrawalId);
  };

  const addCustomer: StoreContextType['addCustomer'] = (input) => {
    const cleanCpf = input.cpf?.trim() ? formatCPF(input.cpf) : '';
    const newCust: Customer = {
      ...input,
      cpf: cleanCpf,
      id: `cust-${Date.now()}`,
      created_at: new Date().toISOString(),
    };
    setCustomers((prev) => [newCust, ...prev]);
    persistTableToApi('customers', newCust);
    return newCust;
  };

  const updateCustomer: StoreContextType['updateCustomer'] = (
    customerId,
    partial
  ) => {
    const formattedPartial = { ...partial };
    if (typeof formattedPartial.cpf === 'string') {
      formattedPartial.cpf = formattedPartial.cpf.trim()
        ? formatCPF(formattedPartial.cpf)
        : '';
    }

    setCustomers((prev) =>
      prev.map((c) => {
        if (c.id !== customerId) return c;
        const updated: Customer = { ...c, ...formattedPartial };
        persistTableToApi('customers', updated);
        return updated;
      })
    );

    if (formattedPartial.name || formattedPartial.phone_whatsapp) {
      setSales((prev) =>
        prev.map((s) => {
          if (s.customer_id !== customerId) return s;
          const updated = {
            ...s,
            customer_name: formattedPartial.name || s.customer_name,
          };
          persistTableToApi('sales', updated);
          return updated;
        })
      );

      setInstallments((prev) =>
        prev.map((inst) => {
          if (inst.customer_id !== customerId) return inst;
          const updated = {
            ...inst,
            customer_name: formattedPartial.name || inst.customer_name,
            customer_phone:
              formattedPartial.phone_whatsapp || inst.customer_phone,
          };
          persistTableToApi('installments', updated);
          return updated;
        })
      );

      setServiceOrders((prev) =>
        prev.map((so) => {
          if (so.customer_id !== customerId) return so;
          const updated = {
            ...so,
            customer_name: formattedPartial.name || so.customer_name,
            customer_phone:
              formattedPartial.phone_whatsapp || so.customer_phone,
            customer_cpf:
              typeof formattedPartial.cpf === 'string'
                ? formattedPartial.cpf
                : so.customer_cpf,
          };
          persistTableToApi('service_orders', updated);
          return updated;
        })
      );
    }
  };

  const deleteCustomer: StoreContextType['deleteCustomer'] = (customerId) => {
    setCustomers((prev) => prev.filter((c) => c.id !== customerId));
    deleteRowFromApi('customers', customerId);
  };

  const toggleCustomerOptIn = (customerId: string) => {
    setCustomers((prev) =>
      prev.map((c) => {
        if (c.id !== customerId) return c;
        const updated = { ...c, whatsapp_opt_in: !c.whatsapp_opt_in };
        persistTableToApi('customers', updated);
        return updated;
      })
    );
  };

  const addInventoryItem: StoreContextType['addInventoryItem'] = (input) => {
    const { initialPurchase, ...itemInput } = input;
    const nowIso = new Date().toISOString();
    const initialQty = Math.max(1, Number(itemInput.quantity) || 1);
    const initialUnitCost = Number(itemInput.purchase_cost) || 0;
    const initialExtraCost = Number(itemInput.repair_cost) || 0;

    const firstEntry: PurchaseHistoryEntry = {
      id: newId('ph'),
      date: nowIso,
      quantity: initialQty,
      unit_cost: initialUnitCost,
      extra_cost: initialExtraCost,
      supplier_or_notes: itemInput.notes || 'Cadastro inicial do produto',
      supplier_name: initialPurchase?.supplier_name || undefined,
      payment_method: initialPurchase?.payment_method,
      due_date:
        initialPurchase?.payment_method === 'a_prazo'
          ? initialPurchase.due_date || null
          : null,
    };
    if (
      initialPurchase &&
      initialPurchase.payment_method !== 'a_prazo' &&
      purchaseTotal(firstEntry) > 0
    ) {
      firstEntry.payments = [
        buildPaymentRecord(
          purchaseTotal(firstEntry),
          initialPurchase.payment_method,
          currentUser.name
        ),
      ];
    }

    const newItem: InventoryItem = {
      ...itemInput,
      id: newId('item'),
      generation: 1,
      repair_cost: initialExtraCost,
      purchase_history:
        itemInput.purchase_history && itemInput.purchase_history.length > 0
          ? itemInput.purchase_history
          : [firstEntry],
      created_at: nowIso,
    };
    setInventory((prev) => [newItem, ...prev]);
    persistTableToApi('inventory_items', newItem);
  };

  const updateInventoryItem: StoreContextType['updateInventoryItem'] = (
    itemId,
    partial
  ) => {
    setInventory((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        const updated: InventoryItem = { ...item, ...partial };
        persistTableToApi('inventory_items', updated);
        return updated;
      })
    );
  };

  const addPurchaseToInventoryItem: StoreContextType['addPurchaseToInventoryItem'] =
    (itemId, entry) => {
      const nowIso = new Date().toISOString();
      const addedQty = Math.max(1, Number(entry.quantity) || 1);
      const unitCost = Number(entry.unit_cost) || 0;
      const extraCost = Number(entry.extra_cost) || 0;

      const newEntry: PurchaseHistoryEntry = {
        id: newId('ph'),
        date: nowIso,
        quantity: addedQty,
        unit_cost: unitCost,
        extra_cost: extraCost,
        supplier_or_notes:
          entry.supplier_or_notes || 'Reposição / Nova compra de estoque',
        supplier_name: entry.supplier_name || undefined,
        payment_method: entry.payment_method,
        due_date: entry.payment_method === 'a_prazo' ? entry.due_date || null : null,
        cost_folded: true,
      };
      // Compra paga na hora já sai do caixa; a prazo fica em Contas a Pagar
      if (entry.payment_method !== 'a_prazo' && purchaseTotal(newEntry) > 0) {
        newEntry.payments = [
          buildPaymentRecord(
            purchaseTotal(newEntry),
            entry.payment_method,
            currentUser.name
          ),
        ];
      }

      setInventory((prev) =>
        prev.map((item) => {
          if (item.id !== itemId) return item;
          const prevQty = Math.max(0, Number(item.quantity) || 0);
          const updated: InventoryItem = {
            ...item,
            quantity: prevQty + addedQty,
            // O custo pertence à compra: o item guarda o custo médio do saldo
            purchase_cost: weightedAverageCost(
              prevQty,
              Number(item.purchase_cost) || 0,
              addedQty,
              purchaseUnitCostWithExtra(newEntry)
            ),
            suggested_price:
              entry.suggested_price && entry.suggested_price > 0
                ? Number(entry.suggested_price)
                : item.suggested_price,
            status: 'in_stock',
            purchase_history: [newEntry, ...(item.purchase_history || [])],
          };
          persistTableToApi('inventory_items', updated);
          return updated;
        })
      );
    };

  const payPurchase: StoreContextType['payPurchase'] = ({
    itemId,
    purchaseId,
    amount,
    method,
  }) => {
    const value = Math.max(0, Number(amount) || 0);
    if (value <= 0) return;
    setInventory((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        const updated: InventoryItem = {
          ...item,
          purchase_history: (item.purchase_history || []).map((ph) =>
            ph.id === purchaseId
              ? {
                  ...ph,
                  payments: [
                    ...(ph.payments || []),
                    buildPaymentRecord(value, method, currentUser.name),
                  ],
                }
              : ph
          ),
        };
        persistTableToApi('inventory_items', updated);
        return updated;
      })
    );
  };

  const deleteInventoryItem: StoreContextType['deleteInventoryItem'] = (
    itemId
  ) => {
    setInventory((prev) => prev.filter((item) => item.id !== itemId));
    deleteRowFromApi('inventory_items', itemId);
  };

  // Custo médio ponderado pelas compras que restaram no histórico
  const averageCostFromHistory = (
    history: PurchaseHistoryEntry[],
    fallback: number
  ): number => {
    const totalQty = history.reduce(
      (acc, p) => acc + (Number(p.quantity) || 0),
      0
    );
    if (totalQty <= 0) return fallback;
    const totalCost = history.reduce(
      (acc, p) =>
        acc +
        (Number(p.quantity) || 0) *
          (p.cost_folded ? purchaseUnitCostWithExtra(p) : Number(p.unit_cost) || 0),
      0
    );
    return Number((totalCost / totalQty).toFixed(2));
  };

  const updatePurchaseInInventoryItem: StoreContextType['updatePurchaseInInventoryItem'] =
    (itemId, purchaseId, partial) => {
      setInventory((prev) =>
        prev.map((item) => {
          if (item.id !== itemId) return item;
          const prevHistory = item.purchase_history || [];
          const oldEntry = prevHistory.find((p) => p.id === purchaseId);
          if (!oldEntry) return item;

          const newQty = Math.max(1, Number(partial.quantity) || 1);
          const qtyDiff = newQty - (Number(oldEntry.quantity) || 0);
          const newUnitCost = Math.max(0, Number(partial.unit_cost) || 0);
          const newExtraCost = Math.max(0, Number(partial.extra_cost) || 0);
          const extraDiff = newExtraCost - (Number(oldEntry.extra_cost) || 0);

          const updatedHistory = prevHistory.map((p) => {
            if (p.id !== purchaseId) return p;
            const next: PurchaseHistoryEntry = {
              ...p,
              quantity: newQty,
              unit_cost: newUnitCost,
              extra_cost: newExtraCost,
              supplier_or_notes:
                partial.supplier_or_notes !== undefined
                  ? partial.supplier_or_notes
                  : p.supplier_or_notes,
            };
            // Compra paga à vista em um único pagamento: o valor pago acompanha a correção
            if (
              next.payment_method &&
              next.payment_method !== 'a_prazo' &&
              next.payments?.length === 1
            ) {
              next.payments = [
                { ...next.payments[0], amount: purchaseTotal(next) },
              ];
            }
            return next;
          });

          const nextItemQty = Math.max(0, (item.quantity || 0) + qtyDiff);
          const folded = Boolean(oldEntry.cost_folded);
          const updated: InventoryItem = {
            ...item,
            quantity: nextItemQty,
            purchase_cost: averageCostFromHistory(
              updatedHistory,
              newUnitCost > 0 ? newUnitCost : item.purchase_cost
            ),
            // Compras antigas somavam o extra em repair_cost; as novas rateiam no custo médio
            repair_cost: folded
              ? item.repair_cost
              : Math.max(0, (item.repair_cost || 0) + extraDiff),
            status: nextItemQty > 0 ? 'in_stock' : item.status,
            purchase_history: updatedHistory,
          };
          persistTableToApi('inventory_items', updated);
          return updated;
        })
      );
    };

  const deletePurchaseFromInventoryItem: StoreContextType['deletePurchaseFromInventoryItem'] =
    (itemId, purchaseId, deductFromStock = true) => {
      setInventory((prev) =>
        prev.map((item) => {
          if (item.id !== itemId) return item;
          const prevHistory = item.purchase_history || [];
          const oldEntry = prevHistory.find((p) => p.id === purchaseId);
          if (!oldEntry) return item;

          const updatedHistory = prevHistory.filter((p) => p.id !== purchaseId);
          const nextQty = deductFromStock
            ? Math.max(
                0,
                (item.quantity || 0) - (Number(oldEntry.quantity) || 0)
              )
            : item.quantity;
          const nextRepairCost =
            deductFromStock && !oldEntry.cost_folded
              ? Math.max(
                  0,
                  (item.repair_cost || 0) - (Number(oldEntry.extra_cost) || 0)
                )
              : item.repair_cost;

          const updated: InventoryItem = {
            ...item,
            quantity: nextQty,
            purchase_cost: averageCostFromHistory(
              updatedHistory,
              item.purchase_cost
            ),
            repair_cost: nextRepairCost,
            purchase_history: updatedHistory,
          };
          persistTableToApi('inventory_items', updated);
          return updated;
        })
      );
    };

  const createSaleWithTradeIn: StoreContextType['createSaleWithTradeIn'] = (
    input
  ) => {
    const customer = customers.find((c) => c.id === input.customerId);
    const soldItem = inventory.find((i) => i.id === input.soldItemId);

    if (!soldItem) {
      throw new Error('Produto não encontrado.');
    }
    if (input.paymentType === 'crediario' && !customer) {
      throw new Error('Selecione um cliente cadastrado para vendas no crediário.');
    }
    if (input.paymentType === 'crediario' && !isValidCPF(customer?.cpf)) {
      throw new Error(
        'Para vendas no Crediário é obrigatório que o cliente possua um CPF válido cadastrado.'
      );
    }

    const customerIdVal = customer ? customer.id : null;
    const customerNameVal = customer
      ? customer.name
      : 'Cliente Balcão (À Vista)';
    const customerPhoneVal = customer ? customer.phone_whatsapp : '-';

    const saleId = `sale-${Date.now()}`;
    const saleCode = nextCode(
      sales.map((x) => x.code),
      'VEN-',
      101
    );
    const investmentId = soldItem.investment_id;
    const parentGeneration = soldItem.generation || 1;

    let tradeInItemId: string | null = null;
    let tradeInDisplayModel: string | null = null;

    const qtySold = Math.max(
      1,
      Math.min(soldItem.quantity || 1, Number(input.quantitySold) || 1)
    );
    const remainingQty = Math.max(0, (soldItem.quantity || 1) - qtySold);

    const updatedSoldItem: InventoryItem = {
      ...soldItem,
      quantity: remainingQty,
      status: remainingQty <= 0 ? 'sold' : 'in_stock',
    };

    if (input.hasTradeIn && input.tradeInModel && input.tradeInValue > 0) {
      tradeInItemId = `item-trade-${Date.now()}`;
      tradeInDisplayModel = `${input.tradeInBrand || 'Apple'} ${input.tradeInModel} ${input.tradeInStorage || ''}`.trim();
      const repairCost = input.tradeInNeedsRepair
        ? Number(input.tradeInRepairPartsCost || 0)
        : 0;

      const tradeInItem: InventoryItem = {
        id: tradeInItemId,
        investment_id: investmentId,
        origin_sale_id: saleId,
        generation: parentGeneration + 1,
        category: 'device',
        brand: input.tradeInBrand || 'Apple',
        model: `${input.tradeInModel} (Troca ${saleCode})`,
        storage: input.tradeInStorage || '128GB',
        color: input.tradeInColor || 'Preto',
        imei: input.tradeInImei || '',
        battery_health: input.tradeInBattery || 88,
        condition: 'troca',
        purchase_cost: Number(input.tradeInValue),
        repair_cost: repairCost,
        suggested_price:
          Number(input.tradeInSuggestedResalePrice) ||
          Number((input.tradeInValue * 1.45).toFixed(0)),
        quantity: 1,
        status: input.tradeInNeedsRepair ? 'in_repair' : 'in_stock',
        notes: `Entrou na venda ${saleCode} (${customerNameVal}).`,
        created_at: new Date().toISOString(),
      };

      setInventory((prev) => [
        tradeInItem,
        ...prev.map((item) => (item.id === soldItem.id ? updatedSoldItem : item)),
      ]);
      persistTableToApi('inventory_items', [tradeInItem, updatedSoldItem]);

      if (input.tradeInNeedsRepair) {
        const internalOs: ServiceOrder = {
          id: `os-int-${Date.now()}`,
          code: nextCode(
            serviceOrders.map((x) => x.code),
            'OS-',
            1,
            3
          ),
          order_type: 'internal_stock',
          customer_id: null,
          customer_name: `Estoque Interno (Troca ${saleCode})`,
          customer_phone: '-',
          inventory_item_id: tradeInItemId,
          investment_id: investmentId,
          device_model: tradeInDisplayModel,
          imei: input.tradeInImei || '',
          reported_defect:
            input.tradeInRepairDefect || 'Revisão para revenda (Troca)',
          technical_diagnosis: 'Aberto automaticamente na entrada da troca.',
          parts_cost: repairCost,
          service_price: 0,
          status: 'em_bancada',
          warranty_days: 90,
          created_at: new Date().toISOString(),
          completed_at: null,
        };
        setServiceOrders((prev) => [internalOs, ...prev]);
        persistTableToApi('service_orders', internalOs);
      }
    } else {
      setInventory((prev) =>
        prev.map((item) => (item.id === soldItem.id ? updatedSoldItem : item))
      );
      persistTableToApi('inventory_items', updatedSoldItem);
    }

    const netSalePrice = Math.max(0, input.salePrice - (input.discount || 0));
    const tradeInAmount = input.hasTradeIn ? input.tradeInValue || 0 : 0;
    const isAvista = input.paymentType !== 'crediario';

    const effectiveCashPaid = isAvista
      ? Math.max(0, Number((netSalePrice - tradeInAmount).toFixed(2)))
      : Number(input.cashDownPayment || 0);

    const totalEntry = effectiveCashPaid + tradeInAmount;
    const financedPrincipal = isAvista
      ? 0
      : Math.max(0, netSalePrice - totalEntry);
    const totalFinancedWithInterest = isAvista
      ? 0
      : Number(
          (input.finalInstallmentValue * input.installmentsCount).toFixed(2)
        );
    const totalSaleFinal = Number(
      (totalEntry + totalFinancedWithInterest).toFixed(2)
    );

    const newSale: Sale = {
      id: saleId,
      code: saleCode,
      customer_id: customerIdVal,
      customer_name: customerNameVal,
      investment_id: investmentId,
      sold_item_id: soldItem.id,
      sold_item_name:
        qtySold > 1
          ? `${qtySold}x ${soldItem.brand} ${soldItem.model}`
          : `${soldItem.brand} ${soldItem.model}`,
      sale_price: input.salePrice,
      discount: input.discount || 0,
      cash_down_payment: effectiveCashPaid,
      trade_in_item_id: tradeInItemId,
      trade_in_model: tradeInDisplayModel,
      trade_in_value: tradeInAmount,
      financed_principal: financedPrincipal,
      monthly_rate_percent: isAvista ? 0 : input.monthlyRatePercent,
      installments_count: isAvista ? 0 : input.installmentsCount,
      suggested_installment_value: isAvista
        ? 0
        : input.suggestedInstallmentValue,
      final_installment_value: isAvista ? 0 : input.finalInstallmentValue,
      is_manual_override: isAvista
        ? false
        : Math.abs(
            input.finalInstallmentValue - input.suggestedInstallmentValue
          ) >= 0.01,
      total_financed_with_interest: totalFinancedWithInterest,
      total_sale_final: totalSaleFinal,
      payment_type: input.paymentType,
      items: [
        {
          id: newId('si'),
          inventory_item_id: soldItem.id,
          name: `${soldItem.brand} ${soldItem.model}`,
          category: soldItem.category,
          quantity: qtySold,
          unit_price: Number((input.salePrice / qtySold).toFixed(2)),
          unit_cost: unitCostOf(soldItem),
          is_gift: false,
          warranty_days: Math.max(0, Number(input.warrantyDays) || 0),
          returned_quantity: 0,
        },
      ],
      down_payment_method:
        effectiveCashPaid > 0 ? input.downPaymentMethod : undefined,
      notes: input.notes,
      created_at: new Date().toISOString(),
    };

    setSales((prev) => [newSale, ...prev]);
    persistTableToApi('sales', newSale);

    if (input.paymentType === 'crediario' && financedPrincipal > 0 && customerIdVal) {
      const generatedInstallments: Installment[] = [];
      for (let i = 1; i <= input.installmentsCount; i++) {
        const dueDate = addDays(
          input.firstDueDate || getTodayStr(),
          (i - 1) * 30
        );
        generatedInstallments.push({
          id: `inst-${saleId}-${i}`,
          sale_id: saleId,
          sale_code: saleCode,
          investment_id: investmentId,
          customer_id: customerIdVal,
          customer_name: customerNameVal,
          customer_phone: customerPhoneVal,
          sold_item_name: `${soldItem.brand} ${soldItem.model}`,
          installment_number: i,
          total_installments: input.installmentsCount,
          due_date: dueDate,
          original_amount: input.finalInstallmentValue,
          late_fee_applied: 0,
          interest_applied: 0,
          discount_applied: 0,
          paid_amount: 0,
          status: 'pending',
          collection_count: 0,
        });
      }
      setInstallments((prev) => [...generatedInstallments, ...prev]);
      persistTableToApi('installments', generatedInstallments);
    }

    return newSale;
  };

  const createMultiItemSale: StoreContextType['createMultiItemSale'] = (
    input
  ) => {
    if (!input.items || input.items.length === 0) {
      throw new Error('Adicione ao menos 1 produto ao carrinho da venda.');
    }
    if (input.discount > 0 && !input.discountReason?.trim()) {
      throw new Error(
        'Informe obrigatoriamente a nota/motivo do desconto concedido.'
      );
    }

    const customer = input.customerId
      ? customers.find((c) => c.id === input.customerId)
      : undefined;
    const customerIdVal = customer ? customer.id : null;
    const customerNameVal = customer
      ? customer.name
      : 'Cliente Balcão (À Vista)';

    // Valida cada item do carrinho
    const resolvedItems = input.items.map((cartRow) => {
      const invItem = inventory.find((i) => i.id === cartRow.itemId);
      if (!invItem) {
        throw new Error('Um dos produtos selecionados não foi encontrado.');
      }
      const qty = Math.max(
        1,
        Math.min(invItem.quantity || 1, Number(cartRow.quantity) || 1)
      );
      return {
        invItem,
        qty,
        isGift: Boolean(cartRow.isGift),
        warrantyDays: Math.max(0, Number(cartRow.warrantyDays) || 0),
      };
    });

    const primaryItem = resolvedItems[0].invItem;
    const investmentId = primaryItem.investment_id;
    const saleId = `sale-${Date.now()}`;
    const saleCode = nextCode(
      sales.map((x) => x.code),
      'VEN-',
      101
    );

    // Calcula valor bruto tabelado pelo estoque
    // Brinde não entra no valor da venda (só baixa o estoque e registra o custo)
    const grossSalePrice = resolvedItems.reduce(
      (acc, { invItem, qty, isGift }) =>
        acc + (isGift ? 0 : Number(invItem.suggested_price || 0) * qty),
      0
    );

    const saleItems: SaleItem[] = resolvedItems.map(
      ({ invItem, qty, isGift, warrantyDays }, idx) => ({
        id: `${newId('si')}-${idx}`,
        inventory_item_id: invItem.id,
        name: `${invItem.brand} ${invItem.model}`,
        category: invItem.category,
        quantity: qty,
        unit_price: isGift ? 0 : Number(invItem.suggested_price || 0),
        unit_cost: unitCostOf(invItem),
        is_gift: isGift,
        warranty_days: warrantyDays,
        returned_quantity: 0,
      })
    );

    const updatedInventoryItems: InventoryItem[] = resolvedItems.map(
      ({ invItem, qty }) => {
        const remaining = Math.max(0, (invItem.quantity || 1) - qty);
        return {
          ...invItem,
          quantity: remaining,
          status: remaining <= 0 ? 'sold' : 'in_stock',
        };
      }
    );

    let tradeInItemId: string | null = null;
    let tradeInDisplayModel: string | null = null;
    const tradeInAmount =
      input.hasTradeIn && input.tradeInValue ? Number(input.tradeInValue) : 0;

    if (input.hasTradeIn && input.tradeInModel && tradeInAmount > 0) {
      tradeInItemId = `item-trade-${Date.now()}`;
      tradeInDisplayModel = `${input.tradeInBrand || 'Apple'} ${input.tradeInModel} ${input.tradeInStorage || ''}`.trim();
      const repairCost = input.tradeInNeedsRepair
        ? Number(input.tradeInRepairPartsCost || 0)
        : 0;

      const tradeInItem: InventoryItem = {
        id: tradeInItemId,
        investment_id: investmentId,
        origin_sale_id: saleId,
        generation: (primaryItem.generation || 1) + 1,
        category: 'device',
        subcategory: 'celular',
        brand: input.tradeInBrand || 'Apple',
        model: `${input.tradeInModel} (Troca ${saleCode})`,
        storage: input.tradeInStorage || '128GB',
        color: input.tradeInColor || 'Preto',
        imei: input.tradeInImei || '',
        battery_health: input.tradeInBattery || 88,
        condition: 'troca',
        purchase_cost: tradeInAmount,
        repair_cost: repairCost,
        suggested_price:
          Number(input.tradeInSuggestedResalePrice) ||
          Number((tradeInAmount * 1.45).toFixed(0)),
        quantity: 1,
        status: input.tradeInNeedsRepair ? 'in_repair' : 'in_stock',
        notes: `Entrou na venda ${saleCode} (${customerNameVal}).`,
        created_at: new Date().toISOString(),
      };

      const updatedIds = new Set(updatedInventoryItems.map((u) => u.id));
      setInventory((prev) => [
        tradeInItem,
        ...prev.map((item) =>
          updatedIds.has(item.id)
            ? updatedInventoryItems.find((u) => u.id === item.id)!
            : item
        ),
      ]);
      persistTableToApi('inventory_items', [
        tradeInItem,
        ...updatedInventoryItems,
      ]);

      if (input.tradeInNeedsRepair) {
        const internalOs: ServiceOrder = {
          id: `os-int-${Date.now()}`,
          code: nextCode(
            serviceOrders.map((x) => x.code),
            'OS-',
            1,
            3
          ),
          order_type: 'internal_stock',
          customer_id: null,
          customer_name: `Estoque Interno (Troca ${saleCode})`,
          customer_phone: '-',
          inventory_item_id: tradeInItemId,
          investment_id: investmentId,
          device_brand: input.tradeInBrand || 'Apple',
          device_model: tradeInDisplayModel,
          device_color: input.tradeInColor || '',
          imei: input.tradeInImei || '',
          reported_defect:
            input.tradeInRepairDefect || 'Revisão para revenda (Troca)',
          technical_diagnosis: 'Aberto automaticamente na entrada da troca.',
          parts_cost: repairCost,
          service_price: 0,
          status: 'em_bancada',
          warranty_days: 90,
          created_at: new Date().toISOString(),
          completed_at: null,
        };
        setServiceOrders((prev) => [internalOs, ...prev]);
        persistTableToApi('service_orders', internalOs);
      }
    } else {
      const updatedIds = new Set(updatedInventoryItems.map((u) => u.id));
      setInventory((prev) =>
        prev.map((item) =>
          updatedIds.has(item.id)
            ? updatedInventoryItems.find((u) => u.id === item.id)!
            : item
        )
      );
      persistTableToApi('inventory_items', updatedInventoryItems);
    }

    const discountVal = Number(input.discount) || 0;
    const netSalePrice = Math.max(0, grossSalePrice - discountVal);
    const totalDueAfterTradeIn = Math.max(
      0,
      Number((netSalePrice - tradeInAmount).toFixed(2))
    );

    const pb = input.paymentBreakdown;
    const actualPaidNow = pb
      ? Math.max(
          0,
          Number(
            (
              (pb.cash_net || 0) +
              (pb.pix_amount || 0) +
              (pb.credit_card_amount || 0) +
              (pb.debit_card_amount || 0)
            ).toFixed(2)
          )
        )
      : totalDueAfterTradeIn;

    const pendingAmount = pb
      ? Math.max(0, Number((pb.pending_amount || 0).toFixed(2)))
      : 0;

    const totalSaleFinal = Number(
      (actualPaidNow + pendingAmount + tradeInAmount).toFixed(2)
    );

    const summarySoldName = resolvedItems
      .map(({ invItem, qty, isGift }) => {
        const base =
          qty > 1
            ? `${qty}x ${invItem.brand} ${invItem.model}`
            : `${invItem.brand} ${invItem.model}`;
        return isGift ? `${base} (brinde)` : base;
      })
      .join(' + ');

    const combinedNotes = [
      discountVal > 0 && input.discountReason?.trim()
        ? `Motivo Desconto (R$ ${discountVal.toFixed(2)}): ${input.discountReason.trim()}`
        : '',
      input.notes?.trim() || '',
    ]
      .filter(Boolean)
      .join(' | ');

    const newSale: Sale = {
      id: saleId,
      code: saleCode,
      customer_id: customerIdVal,
      customer_name: customerNameVal,
      investment_id: investmentId,
      sold_item_id: primaryItem.id,
      sold_item_name: summarySoldName,
      sale_price: grossSalePrice,
      discount: discountVal,
      cash_down_payment: actualPaidNow,
      trade_in_item_id: tradeInItemId,
      trade_in_model: tradeInDisplayModel,
      trade_in_value: tradeInAmount,
      financed_principal: pendingAmount,
      monthly_rate_percent: 0,
      installments_count: 0,
      suggested_installment_value: 0,
      final_installment_value: 0,
      is_manual_override: false,
      total_financed_with_interest: pendingAmount,
      total_sale_final: totalSaleFinal,
      payment_type: input.paymentType,
      payment_breakdown: pb
        ? {
            ...pb,
            original_pending_amount: pendingAmount,
          }
        : undefined,
      items: saleItems,
      notes: combinedNotes || undefined,
      created_at: new Date().toISOString(),
    };

    setSales((prev) => [newSale, ...prev]);
    persistTableToApi('sales', newSale);
    return newSale;
  };

  const updateSale: StoreContextType['updateSale'] = (saleId, partial) => {
    setSales((prev) =>
      prev.map((s) => {
        if (s.id !== saleId) return s;
        const updated: Sale = { ...s, ...partial };
        persistTableToApi('sales', updated);
        return updated;
      })
    );
  };

  const deleteSale: StoreContextType['deleteSale'] = (
    saleId,
    options = { restoreStock: true }
  ) => {
    const targetSale = sales.find((s) => s.id === saleId);
    if (!targetSale) return;

    // 1. Remove parcelas associadas a esta venda
    const relatedInstIds = installments
      .filter((inst) => inst.sale_id === saleId)
      .map((inst) => inst.id);
    if (relatedInstIds.length > 0) {
      setInstallments((prev) =>
        prev.filter((inst) => inst.sale_id !== saleId)
      );
      deleteRowFromApi('installments', relatedInstIds);
    }

    // 2. Opcionalmente devolve o item vendido ao estoque e remove aparelho/OS de troca gerado na venda
    if (options.restoreStock !== false) {
      const tradeInId = targetSale.trade_in_item_id;
      if (tradeInId) {
        const relatedOsIds = serviceOrders
          .filter((so) => so.inventory_item_id === tradeInId)
          .map((so) => so.id);
        if (relatedOsIds.length > 0) {
          setServiceOrders((prev) =>
            prev.filter((so) => so.inventory_item_id !== tradeInId)
          );
          deleteRowFromApi('service_orders', relatedOsIds);
        }
        deleteRowFromApi('inventory_items', tradeInId);
      }

      // Devolve ao estoque todos os itens da venda (menos o que já voltou por devolução)
      const restoreById = new Map<string, number>();
      for (const it of getSaleItems(targetSale, inventory)) {
        if (!it.inventory_item_id) continue;
        const qty = Math.max(0, it.quantity - (it.returned_quantity || 0));
        if (qty <= 0) continue;
        restoreById.set(
          it.inventory_item_id,
          (restoreById.get(it.inventory_item_id) || 0) + qty
        );
      }

      setInventory((prev) =>
        prev
          .filter(
            (item) =>
              item.id !== tradeInId && item.origin_sale_id !== saleId
          )
          .map((item) => {
            const qtyToRestore = restoreById.get(item.id);
            if (!qtyToRestore) return item;
            const updatedItem: InventoryItem = {
              ...item,
              quantity: (item.quantity || 0) + qtyToRestore,
              status: 'in_stock',
            };
            persistTableToApi('inventory_items', updatedItem);
            return updatedItem;
          })
      );
    }

    // 3. Remove a venda
    setSales((prev) => prev.filter((s) => s.id !== saleId));
    deleteRowFromApi('sales', saleId);
  };

  const normalizeMethod = (label: string): PaymentMethod => {
    const v = label.toLowerCase();
    if (v.includes('pix')) return 'pix';
    if (v.includes('dinheiro')) return 'dinheiro';
    if (v.includes('débito') || v.includes('debito')) return 'debito';
    if (v.includes('crédito') || v.includes('credito')) return 'credito';
    return 'nao_informado';
  };

  // Vendas antigas guardavam só o último recebimento do pendente: preserva-o ao criar o histórico
  const legacyPendingPayments = (pb: SalePaymentBreakdown): PaymentRecord[] => {
    const alreadyPaid =
      (pb.original_pending_amount || 0) - (pb.pending_amount || 0);
    if (!pb.pending_paid_at || alreadyPaid <= 0) return [];
    return [
      {
        id: 'pay-legacy',
        amount: Number(alreadyPaid.toFixed(2)),
        method: normalizeMethod(pb.pending_paid_method || ''),
        at: pb.pending_paid_at,
      },
    ];
  };

  const registerSaleReturn: StoreContextType['registerSaleReturn'] = ({
    saleId,
    lines,
    restock,
    refundAmount,
    refundMethod,
    reason,
  }) => {
    const sale = sales.find((x) => x.id === saleId);
    if (!sale) return;

    const currentItems = getSaleItems(sale, inventory);
    const returnedLines: SaleReturn['items'] = [];
    const restockById = new Map<string, number>();

    const nextItems = currentItems.map((it) => {
      const line = lines.find((l) => l.saleItemId === it.id);
      if (!line) return it;
      const available = it.quantity - (it.returned_quantity || 0);
      const qty = Math.max(0, Math.min(available, Number(line.quantity) || 0));
      if (qty <= 0) return it;
      const canRestock = restock && Boolean(it.inventory_item_id);
      returnedLines.push({
        sale_item_id: it.id,
        name: it.name,
        quantity: qty,
        restocked: canRestock,
      });
      if (canRestock && it.inventory_item_id) {
        restockById.set(
          it.inventory_item_id,
          (restockById.get(it.inventory_item_id) || 0) + qty
        );
      }
      return { ...it, returned_quantity: (it.returned_quantity || 0) + qty };
    });

    if (returnedLines.length === 0) return;

    const newReturn: SaleReturn = {
      id: newId('ret'),
      at: new Date().toISOString(),
      items: returnedLines,
      refund_amount:
        refundMethod === 'sem_reembolso'
          ? 0
          : Math.max(0, Number(Number(refundAmount).toFixed(2)) || 0),
      refund_method: refundMethod,
      reason: reason.trim(),
      user_name: currentUser.name,
    };

    const updatedSale: Sale = {
      ...sale,
      items: nextItems,
      returns: [...(sale.returns || []), newReturn],
    };
    setSales((prev) => prev.map((x) => (x.id === saleId ? updatedSale : x)));
    persistTableToApi('sales', updatedSale);

    if (restockById.size > 0) {
      setInventory((prev) =>
        prev.map((item) => {
          const qty = restockById.get(item.id);
          if (!qty) return item;
          const updated: InventoryItem = {
            ...item,
            quantity: (item.quantity || 0) + qty,
            status: 'in_stock',
          };
          persistTableToApi('inventory_items', updated);
          return updated;
        })
      );
    }
  };

  const settleSalePendingAmount: StoreContextType['settleSalePendingAmount'] =
    ({ saleId, amountPaidNow, paymentMethodLabel }) => {
      const nowIso = new Date().toISOString();
      setSales((prev) =>
        prev.map((s) => {
          if (s.id !== saleId) return s;
          const prevPending = Number(
            s.payment_breakdown?.pending_amount ?? s.financed_principal ?? 0
          );
          const paidVal = Math.max(
            0,
            Math.min(prevPending, Number(amountPaidNow) || prevPending)
          );
          const nextPending = Math.max(
            0,
            Number((prevPending - paidVal).toFixed(2))
          );

          const receipt: PaymentRecord = {
            id: `pay-${nowIso}`,
            amount: paidVal,
            method: normalizeMethod(paymentMethodLabel),
            at: nowIso,
            user_name: currentUser.name,
          };
          const updatedBreakdown: SalePaymentBreakdown = s.payment_breakdown
            ? {
                ...s.payment_breakdown,
                pending_amount: nextPending,
                pending_paid_at: nowIso,
                pending_paid_method: paymentMethodLabel,
                pending_payments: [
                  ...(s.payment_breakdown.pending_payments ||
                    legacyPendingPayments(s.payment_breakdown)),
                  receipt,
                ],
              }
            : {
                cash_received: 0,
                change_cash: 0,
                change_pix: 0,
                cash_net: 0,
                pix_amount: 0,
                credit_card_amount: 0,
                debit_card_amount: 0,
                pending_amount: nextPending,
                original_pending_amount: prevPending,
                pending_paid_at: nowIso,
                pending_paid_method: paymentMethodLabel,
                pending_payments: [receipt],
              };

          const updatedSale: Sale = {
            ...s,
            cash_down_payment: Number(
              ((s.cash_down_payment || 0) + paidVal).toFixed(2)
            ),
            financed_principal: nextPending,
            total_financed_with_interest: nextPending,
            payment_breakdown: updatedBreakdown,
          };
          persistTableToApi('sales', updatedSale);
          return updatedSale;
        })
      );
    };

  const payInstallment: StoreContextType['payInstallment'] = ({
    installmentId,
    paidAmount,
    lateFeeApplied,
    interestApplied,
    discountApplied = 0,
    paidMethod,
  }) => {
    const nowIso = new Date().toISOString();
    setInstallments((prev) =>
      prev.map((inst) => {
        if (inst.id !== installmentId) return inst;
        const updated: Installment = {
          ...inst,
          paid_amount: Number(paidAmount.toFixed(2)),
          late_fee_applied: Number(lateFeeApplied.toFixed(2)),
          interest_applied: Number(interestApplied.toFixed(2)),
          discount_applied: Number(discountApplied.toFixed(2)),
          paid_at: nowIso,
          paid_method: paidMethod || null,
          status: 'paid',
        };
        persistTableToApi('installments', updated);
        return updated;
      })
    );
  };

  const markInstallmentLoss = (installmentId: string) => {
    setInstallments((prev) =>
      prev.map((inst) => {
        if (inst.id !== installmentId) return inst;
        const updated: Installment = { ...inst, status: 'loss' };
        persistTableToApi('installments', updated);
        return updated;
      })
    );
  };

  const updateInstallment: StoreContextType['updateInstallment'] = (
    installmentId,
    partial
  ) => {
    setInstallments((prev) =>
      prev.map((inst) => {
        if (inst.id !== installmentId) return inst;
        const updated: Installment = { ...inst, ...partial };
        persistTableToApi('installments', updated);
        return updated;
      })
    );
  };

  const deleteInstallment: StoreContextType['deleteInstallment'] = (
    installmentId
  ) => {
    setInstallments((prev) => prev.filter((inst) => inst.id !== installmentId));
    deleteRowFromApi('installments', installmentId);
  };

  const addServiceOrder: StoreContextType['addServiceOrder'] = (input) => {
    const usedParts = input.used_parts || [];
    const hasPendingPartToBuy = usedParts.some(
      (p) => p.need_to_buy && !p.bought
    );
    const computedPartsCost =
      usedParts.length > 0
        ? usedParts.reduce(
            (acc, p) => acc + (Number(p.unit_cost) || 0) * (Number(p.quantity) || 1),
            0
          )
        : Number(input.parts_cost) || 0;

    // Em orçamento a OS espera o OK do cliente antes de qualquer outra etapa
    const effectiveStatus: ServiceOrder['status'] =
      input.status === 'orcamento'
        ? 'orcamento'
        : hasPendingPartToBuy
        ? 'aguardando_peca'
        : input.status;

    const newOs: ServiceOrder = {
      ...input,
      service_price: input.is_warranty ? 0 : input.service_price,
      approval_token:
        effectiveStatus === 'orcamento' ? newApprovalToken() : null,
      approval_status: effectiveStatus === 'orcamento' ? 'pending' : null,
      payments: [],
      id: `os-${Date.now()}`,
      code: nextCode(
        serviceOrders.map((x) => x.code),
        'OS-',
        1,
        3
      ),
      parts_cost: computedPartsCost,
      status: effectiveStatus,
      created_at: new Date().toISOString(),
    };
    setServiceOrders((prev) => [newOs, ...prev]);
    persistTableToApi('service_orders', newOs);

    // Deduz do estoque peças que já estavam em estoque
    const stockPartsUsed = usedParts.filter(
      (p) => p.inventory_item_id && !p.need_to_buy
    );
    if (stockPartsUsed.length > 0) {
      setInventory((prev) =>
        prev.map((item) => {
          const usedEntry = stockPartsUsed.find(
            (p) => p.inventory_item_id === item.id
          );
          if (!usedEntry) return item;
          const remaining = Math.max(
            0,
            (item.quantity || 1) - (Number(usedEntry.quantity) || 1)
          );
          const updated: InventoryItem = {
            ...item,
            quantity: remaining,
            status: remaining <= 0 ? 'sold' : 'in_stock',
          };
          persistTableToApi('inventory_items', updated);
          return updated;
        })
      );
    }

    if (input.order_type === 'internal_stock' && input.inventory_item_id) {
      setInventory((prev) =>
        prev.map((item) => {
          if (item.id !== input.inventory_item_id) return item;
          const updated: InventoryItem = {
            ...item,
            repair_cost: (item.repair_cost || 0) + computedPartsCost,
            status:
              effectiveStatus === 'pronto' || effectiveStatus === 'entregue'
                ? 'in_stock'
                : 'in_repair',
          };
          persistTableToApi('inventory_items', updated);
          return updated;
        })
      );
    }
  };

  const confirmServiceOrderPartPurchase: StoreContextType['confirmServiceOrderPartPurchase'] =
    ({
      serviceOrderId,
      partUsageId,
      unitCost,
      quantityBought,
      suggestedResalePrice,
      supplierNotes,
      paymentMethod,
      dueDate,
    }) => {
      const targetOs = serviceOrders.find((so) => so.id === serviceOrderId);
      if (!targetOs || !targetOs.used_parts) return;

      const targetPart = targetOs.used_parts.find((p) => p.id === partUsageId);
      if (!targetPart) return;

      const nowIso = new Date().toISOString();
      const qtyUsedInOs = Math.max(1, Number(targetPart.quantity) || 1);
      const qtyPurchased = Math.max(
        qtyUsedInOs,
        Number(quantityBought) || qtyUsedInOs
      );
      const remainingInStock = Math.max(0, qtyPurchased - qtyUsedInOs);
      const cleanUnitCost = Math.max(0, Number(unitCost) || 0);

      // 1. Cria a peça no Estoque de Peças com histórico da compra e saldo restante após uso na OS
      const newPartItemId = `item-part-${Date.now()}`;
      const partPurchaseEntry: PurchaseHistoryEntry = {
        id: newId('ph'),
        date: nowIso,
        quantity: qtyPurchased,
        unit_cost: cleanUnitCost,
        extra_cost: 0,
        supplier_or_notes: `Comprada via ${targetOs.code} (${qtyUsedInOs} un. usada na OS)${supplierNotes ? ` • ${supplierNotes}` : ''}`,
        supplier_name: supplierNotes || undefined,
        payment_method: paymentMethod,
        due_date: paymentMethod === 'a_prazo' ? dueDate || null : null,
        cost_folded: true,
      };
      if (
        paymentMethod &&
        paymentMethod !== 'a_prazo' &&
        purchaseTotal(partPurchaseEntry) > 0
      ) {
        partPurchaseEntry.payments = [
          buildPaymentRecord(
            purchaseTotal(partPurchaseEntry),
            paymentMethod,
            currentUser.name
          ),
        ];
      }
      const newPartInventoryItem: InventoryItem = {
        id: newPartItemId,
        investment_id: targetOs.investment_id || 'loja',
        origin_sale_id: null,
        generation: 1,
        category: 'part',
        subcategory: 'peca_outros',
        brand: targetOs.device_brand || 'Peça Manutenção',
        model: targetPart.part_name,
        storage: '',
        color: targetOs.device_color || '',
        imei: '',
        battery_health: 100,
        condition: 'novo',
        purchase_cost: cleanUnitCost,
        repair_cost: 0,
        suggested_price:
          Number(suggestedResalePrice) > 0
            ? Number(suggestedResalePrice)
            : Number((cleanUnitCost * 1.8).toFixed(2)),
        quantity: remainingInStock,
        status: remainingInStock > 0 ? 'in_stock' : 'sold',
        notes: `Peça comprada para ${targetOs.code} (${targetOs.device_model}). ${supplierNotes || ''}`.trim(),
        purchase_history: [partPurchaseEntry],
        created_at: nowIso,
      };

      setInventory((prev) => [newPartInventoryItem, ...prev]);
      persistTableToApi('inventory_items', newPartInventoryItem);

      // 2. Atualiza a OS com o custo real da peça comprada e muda status se todas as peças já foram compradas
      const updatedUsedParts = targetOs.used_parts.map((p) =>
        p.id === partUsageId
          ? {
              ...p,
              inventory_item_id: newPartItemId,
              unit_cost: cleanUnitCost,
              bought: true,
            }
          : p
      );

      const newTotalPartsCost = updatedUsedParts.reduce(
        (acc, p) => acc + (Number(p.unit_cost) || 0) * (Number(p.quantity) || 1),
        0
      );

      const stillWaitingParts = updatedUsedParts.some(
        (p) => p.need_to_buy && !p.bought
      );

      const nextStatus: ServiceOrder['status'] =
        targetOs.status === 'aguardando_peca' && !stillWaitingParts
          ? 'em_bancada'
          : targetOs.status;

      const updatedOs: ServiceOrder = {
        ...targetOs,
        used_parts: updatedUsedParts,
        parts_cost: newTotalPartsCost,
        status: nextStatus,
      };

      setServiceOrders((prev) =>
        prev.map((so) => (so.id === serviceOrderId ? updatedOs : so))
      );
      persistTableToApi('service_orders', updatedOs);

      // 3. Se for reforma interna de aparelho do estoque, atualiza o custo de reparo do aparelho
      if (
        targetOs.order_type === 'internal_stock' &&
        targetOs.inventory_item_id
      ) {
        const diffCost = newTotalPartsCost - (targetOs.parts_cost || 0);
        if (diffCost !== 0) {
          setInventory((prev) =>
            prev.map((item) => {
              if (item.id !== targetOs.inventory_item_id) return item;
              const updatedDevice: InventoryItem = {
                ...item,
                repair_cost: Math.max(0, (item.repair_cost || 0) + diffCost),
              };
              persistTableToApi('inventory_items', updatedDevice);
              return updatedDevice;
            })
          );
        }
      }
    };

  const updateServiceOrderStatus: StoreContextType['updateServiceOrderStatus'] =
    (id, status) => {
      const target = serviceOrders.find((so) => so.id === id);
      const completedAt =
        status === 'pronto' || status === 'entregue'
          ? new Date().toISOString()
          : target?.completed_at;
      setServiceOrders((prev) =>
        prev.map((so) => {
          if (so.id !== id) return so;
          const updated: ServiceOrder = {
            ...so,
            status,
            completed_at: completedAt,
          };
          persistTableToApi('service_orders', updated);
          return updated;
        })
      );

      if (
        target &&
        target.order_type === 'internal_stock' &&
        target.inventory_item_id &&
        (status === 'pronto' || status === 'entregue')
      ) {
        setInventory((prev) =>
          prev.map((item) => {
            if (item.id !== target.inventory_item_id) return item;
            const updated: InventoryItem = { ...item, status: 'in_stock' };
            persistTableToApi('inventory_items', updated);
            return updated;
          })
        );
      }
    };

  const updateServiceOrder: StoreContextType['updateServiceOrder'] = (
    id,
    partial
  ) => {
    const target = serviceOrders.find((so) => so.id === id);
    if (!target) return;

    const next: Partial<ServiceOrder> = { ...partial };
    const stockDeltas = new Map<string, number>();

    if (partial.used_parts) {
      // Peças alteradas na edição: baixa (ou devolve) a diferença no estoque
      const before = stockPartQuantities(target.used_parts);
      const after = stockPartQuantities(partial.used_parts);
      const ids = new Set([...before.keys(), ...after.keys()]);
      ids.forEach((itemId) => {
        const delta = (after.get(itemId) || 0) - (before.get(itemId) || 0);
        if (delta !== 0) stockDeltas.set(itemId, delta);
      });
      next.parts_cost = sumPartsCost(partial.used_parts);

      const stillWaiting = partial.used_parts.some(
        (p) => p.need_to_buy && !p.bought
      );
      const status = next.status || target.status;
      if (stillWaiting && status === 'em_bancada') {
        next.status = 'aguardando_peca';
      }
    }

    const nextStatus = next.status || target.status;
    const completedAt =
      nextStatus === 'pronto' || nextStatus === 'entregue'
        ? target.completed_at || new Date().toISOString()
        : target.completed_at;
    const updatedOs: ServiceOrder = {
      ...target,
      ...next,
      service_price: (next.is_warranty ?? target.is_warranty)
        ? 0
        : next.service_price ?? target.service_price,
      completed_at: completedAt,
    };

    setServiceOrders((prev) => prev.map((so) => (so.id === id ? updatedOs : so)));
    persistTableToApi('service_orders', updatedOs);

    // Reforma interna: o custo das peças acompanha o custo de reparo do aparelho
    const repairCostDiff =
      target.order_type === 'internal_stock' && target.inventory_item_id
        ? (updatedOs.parts_cost || 0) - (target.parts_cost || 0)
        : 0;

    if (stockDeltas.size > 0 || repairCostDiff !== 0) {
      setInventory((prev) =>
        prev.map((item) => {
          const delta = stockDeltas.get(item.id);
          const isRepairedDevice =
            repairCostDiff !== 0 && item.id === target.inventory_item_id;
          if (!delta && !isRepairedDevice) return item;

          let updated: InventoryItem = item;
          if (delta) {
            const remaining = Math.max(0, (item.quantity || 0) - delta);
            updated = {
              ...updated,
              quantity: remaining,
              status: remaining <= 0 ? 'sold' : 'in_stock',
            };
          }
          if (isRepairedDevice) {
            updated = {
              ...updated,
              repair_cost: Math.max(0, (item.repair_cost || 0) + repairCostDiff),
            };
          }
          persistTableToApi('inventory_items', updated);
          return updated;
        })
      );
    }
  };

  const deleteServiceOrder: StoreContextType['deleteServiceOrder'] = (
    id,
    options = { restoreParts: true }
  ) => {
    const target = serviceOrders.find((so) => so.id === id);

    if (target && options.restoreParts !== false) {
      // Devolve ao estoque as peças que estavam separadas/usadas nesta OS
      const restoreById = new Map<string, number>();
      for (const part of target.used_parts || []) {
        if (!part.inventory_item_id) continue;
        if (part.need_to_buy && !part.bought) continue;
        restoreById.set(
          part.inventory_item_id,
          (restoreById.get(part.inventory_item_id) || 0) +
            (Number(part.quantity) || 1)
        );
      }
      if (restoreById.size > 0) {
        setInventory((prev) =>
          prev.map((item) => {
            const qty = restoreById.get(item.id);
            if (!qty) return item;
            const updated: InventoryItem = {
              ...item,
              quantity: (item.quantity || 0) + qty,
              status: 'in_stock',
            };
            persistTableToApi('inventory_items', updated);
            return updated;
          })
        );
      }
    }

    setServiceOrders((prev) => prev.filter((so) => so.id !== id));
    deleteRowFromApi('service_orders', id);
  };

  const receiveServiceOrderPayment: StoreContextType['receiveServiceOrderPayment'] =
    ({ serviceOrderId, amount, method }) => {
      const target = serviceOrders.find((so) => so.id === serviceOrderId);
      const value = Math.max(0, Number(amount) || 0);
      if (!target || value <= 0) return;
      const updated: ServiceOrder = {
        ...target,
        payments: [
          ...(target.payments || []),
          buildPaymentRecord(value, method, currentUser.name),
        ],
      };
      setServiceOrders((prev) =>
        prev.map((so) => (so.id === serviceOrderId ? updated : so))
      );
      persistTableToApi('service_orders', updated);
    };

  const requestServiceOrderApproval: StoreContextType['requestServiceOrderApproval'] =
    (serviceOrderId) => {
      const target = serviceOrders.find((so) => so.id === serviceOrderId);
      if (!target || target.order_type !== 'customer') return null;
      if (target.status === 'pronto' || target.status === 'entregue') return null;

      const token = target.approval_token || newApprovalToken();
      const updated: ServiceOrder = {
        ...target,
        approval_token: token,
        approval_status: 'pending',
        approval_at: null,
        approval_note: null,
        status: 'orcamento',
      };
      setServiceOrders((prev) =>
        prev.map((so) => (so.id === serviceOrderId ? updated : so))
      );
      persistTableToApi('service_orders', updated);
      return token;
    };

  const addCashMovement: StoreContextType['addCashMovement'] = (input) => {
    const amount = Math.max(0, Number(Number(input.amount).toFixed(2)) || 0);
    if (amount <= 0) return;
    const movement: CashMovement = {
      id: newId('cash'),
      kind: input.kind,
      direction: input.direction,
      method: input.method,
      amount,
      description: input.description.trim(),
      user_id: currentUser.id,
      user_name: currentUser.name,
      created_at: new Date().toISOString(),
    };
    setCashMovements((prev) => [movement, ...prev]);
    persistTableToApi('cash_movements', movement);
  };

  const deleteCashMovement: StoreContextType['deleteCashMovement'] = (id) => {
    setCashMovements((prev) => prev.filter((m) => m.id !== id));
    deleteRowFromApi('cash_movements', id);
  };

  const recordCollectionSent: StoreContextType['recordCollectionSent'] = (
    input
  ) => {
    const nowIso = new Date().toISOString();
    const newLog: CollectionLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      installment_id: input.installmentId,
      customer_id: input.customerId,
      customer_name: input.customerName,
      phone_whatsapp: input.phoneWhatsapp,
      message_sent: input.messageSent,
      delay_seconds: input.delaySeconds,
      dispatch_mode: input.dispatchMode,
      status: 'sent',
      sent_at: nowIso,
    };
    setCollectionLogs((prev) => [newLog, ...prev]);
    persistTableToApi('collection_logs', newLog);

    setInstallments((prev) =>
      prev.map((inst) => {
        if (inst.id !== input.installmentId) return inst;
        const updated: Installment = {
          ...inst,
          collection_count: (inst.collection_count || 0) + 1,
          last_collection_at: nowIso,
        };
        persistTableToApi('installments', updated);
        return updated;
      })
    );
  };

  const syncAllToSupabase = async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    try {
      const res = await fetch('/api/store', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'sync_all',
          payload: {
            settings,
            users,
            investments,
            customers,
            inventory,
            sales,
            installments,
            withdrawals,
            serviceOrders,
            collectionLogs,
            cashMovements,
          },
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setSupabaseConnected(true);
        return { ok: true, message: data.message };
      }
      return { ok: false, message: data.error || 'Erro ao sincronizar' };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Erro ao sincronizar',
      };
    }
  };

  const resetDemoData = () => {
    setInvestments([]);
    setWithdrawals([]);
    setCustomers([]);
    setInventory([]);
    setSales([]);
    setInstallments([]);
    setServiceOrders([]);
    setCollectionLogs([]);
    setCashMovements([]);
    localStorage.removeItem(STORAGE_KEY);
    fetch('/api/store', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'clear_all_data' }),
    }).catch((err) => console.error('Erro ao limpar dados no Supabase:', err));
  };

  return (
    <StoreContext.Provider
      value={{
        isHydrated,
        supabaseConnected,
        isAuthenticated,
        schemaOutdated,
        syncError,
        clearSyncError: () => setSyncError(null),
        refreshData: loadData,
        settings,
        users,
        currentUser,
        setCurrentUserId,
        login,
        logout,
        hasRole,
        canAccessInvestment,
        investments,
        visibleInvestments,
        withdrawals,
        customers,
        inventory,
        sales,
        installments,
        serviceOrders,
        collectionLogs,
        cashMovements,
        updateSettings,
        addUser,
        updateUser,
        deleteUser,
        toggleUserAccessOnInvestment,
        addInvestment,
        updateInvestment,
        deleteInvestment,
        createWithdrawal,
        updateWithdrawal,
        deleteWithdrawal,
        addCustomer,
        updateCustomer,
        deleteCustomer,
        toggleCustomerOptIn,
        addInventoryItem,
        updateInventoryItem,
        deleteInventoryItem,
        addPurchaseToInventoryItem,
        payPurchase,
        updatePurchaseInInventoryItem,
        deletePurchaseFromInventoryItem,
        createSaleWithTradeIn,
        createMultiItemSale,
        updateSale,
        deleteSale,
        settleSalePendingAmount,
        registerSaleReturn,
        payInstallment,
        markInstallmentLoss,
        updateInstallment,
        deleteInstallment,
        addServiceOrder,
        updateServiceOrder,
        deleteServiceOrder,
        updateServiceOrderStatus,
        receiveServiceOrderPayment,
        requestServiceOrderApproval,
        addCashMovement,
        deleteCashMovement,
        confirmServiceOrderPartPurchase,
        recordCollectionSent,
        syncAllToSupabase,
        resetDemoData,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error('useStore deve ser usado dentro de StoreProvider');
  }
  return ctx;
}
