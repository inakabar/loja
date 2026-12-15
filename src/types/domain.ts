export type UserRole =
  | 'admin'
  | 'cobranca'
  | 'crediario'
  | 'venda_loja'
  | 'venda_investimento'
  | 'manutencao';

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin',
  cobranca: 'Cobrança',
  crediario: 'Crediário',
  venda_loja: 'Venda da Loja',
  venda_investimento: 'Venda dos Investimentos',
  manutencao: 'Manutenção',
};

export interface AppUser {
  id: string;
  name: string;
  username: string; // Login de acesso (ex: 'admin', 'bruno')
  email: string;
  password?: string; // Senha de acesso controlada pelo Admin
  roles: UserRole[]; // N perfis por usuário
  allowed_investment_ids: string[]; // Quais planilhas/investimentos este usuário pode acessar/cobrar
  active: boolean;
  created_at: string;
}

export type WithdrawalReasonType =
  | 'mover_planilha'
  | 'uso_proprio'
  | 'custos_loja';

export const WITHDRAWAL_REASON_LABELS: Record<WithdrawalReasonType, string> = {
  mover_planilha: 'Mover para outra planilha',
  uso_proprio: 'Retirada para uso próprio',
  custos_loja: 'Retirada para custos da loja',
};

export interface InvestmentWithdrawal {
  id: string;
  investment_id: string; // Planilha de origem
  target_investment_id?: string | null; // Preenchido quando reason_type === 'mover_planilha'
  target_investment_name?: string | null;
  asset_type: 'cash' | 'device';
  reason_type: WithdrawalReasonType;
  amount: number; // Valor em R$ retirado (ou valor de custo/avaliação do aparelho retirado)
  inventory_item_id?: string | null;
  inventory_item_name?: string | null;
  performed_by_user_id: string;
  performed_by_user_name: string;
  notes?: string;
  created_at: string;
}

export interface StoreSettings {
  id: string;
  store_name: string;
  default_monthly_rate_percent: number;
  late_fee_percent: number;
  daily_interest_percent: number;
  pix_key: string;
  store_whatsapp: string;
  min_delay_seconds: number;
  max_delay_seconds: number;
  product_subcategories?: ProductSubcategoryDef[] | null; // Tipos de produto editáveis (Configurações)
}

export interface Investment {
  id: string;
  name: string;
  description: string;
  initial_capital: number;
  start_date: string;
  status: 'active' | 'closed';
  allowed_user_ids: string[]; // Usuários com acesso a esta planilha
  notes?: string;
  created_at: string;
}

export interface Customer {
  id: string;
  name: string;
  cpf: string;
  phone_whatsapp: string;
  address?: string;
  whatsapp_opt_in: boolean;
  credit_score: 'excelente' | 'bom' | 'atencao' | 'bloqueado';
  notes?: string;
  created_at: string;
}

export type ProductCategory = 'device' | 'accessory' | 'part';

export const PRODUCT_CATEGORY_LABELS: Record<ProductCategory, string> = {
  device: 'Aparelho',
  accessory: 'Acessório',
  part: 'Peça de manutenção',
};

// Chave livre: os tipos são cadastrados em Configurações (settings.product_subcategories)
export type ProductSubcategory = string;

export interface ProductSubcategoryDef {
  key: string;
  label: string;
  category: ProductCategory;
}

export const DEFAULT_PRODUCT_SUBCATEGORIES: ProductSubcategoryDef[] = [
  { key: 'celular', label: '📱 Celular / Smartphone', category: 'device' },
  { key: 'tablet_relogio', label: '⌚ Tablet / Smartwatch', category: 'device' },
  { key: 'capinha', label: '🛡️ Capinha / Case', category: 'accessory' },
  { key: 'pelicula', label: '✨ Película Protetora', category: 'accessory' },
  { key: 'carregador_cabo', label: '🔌 Carregador / Cabo / Fonte', category: 'accessory' },
  { key: 'fone_audio', label: '🎧 Fone / Caixa de Som', category: 'accessory' },
  { key: 'peca_tela', label: '🔧 Peça: Tela / Display', category: 'part' },
  { key: 'peca_bateria', label: '🔋 Peça: Bateria', category: 'part' },
  { key: 'peca_conector', label: '⚡ Peça: Conector / Flex', category: 'part' },
  { key: 'peca_outros', label: '🔩 Peça: Outros Componentes', category: 'part' },
  { key: 'outros', label: '📦 Outros Produtos', category: 'accessory' },
];

export function getProductSubcategories(
  settings?: Pick<StoreSettings, 'product_subcategories'> | null
): ProductSubcategoryDef[] {
  const custom = settings?.product_subcategories;
  return Array.isArray(custom) && custom.length > 0
    ? custom
    : DEFAULT_PRODUCT_SUBCATEGORIES;
}

export function getSubcategoryLabel(
  settings: Pick<StoreSettings, 'product_subcategories'> | null | undefined,
  key?: string | null
): string {
  if (!key) return '';
  const found =
    getProductSubcategories(settings).find((s) => s.key === key) ||
    DEFAULT_PRODUCT_SUBCATEGORIES.find((s) => s.key === key);
  return found ? found.label : key;
}

// Meios de pagamento usados no caixa. 'nao_informado' = lançamentos antigos sem o meio registrado.
export type PaymentMethod =
  | 'dinheiro'
  | 'pix'
  | 'credito'
  | 'debito'
  | 'nao_informado';

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  dinheiro: 'Dinheiro',
  pix: 'PIX',
  credito: 'Cartão de Crédito',
  debito: 'Cartão de Débito',
  nao_informado: 'Não informado',
};

export interface PaymentRecord {
  id: string;
  amount: number;
  method: PaymentMethod;
  at: string;
  user_name?: string;
}

export interface PurchaseHistoryEntry {
  id: string;
  date: string;
  quantity: number;
  unit_cost: number;
  extra_cost: number;
  supplier_or_notes?: string;
  supplier_name?: string;
  // Ausente = compra antiga (sem controle de pagamento, não entra no caixa)
  payment_method?: PaymentMethod | 'a_prazo';
  due_date?: string | null; // Vencimento quando comprado a prazo
  payments?: PaymentRecord[]; // Pagamentos feitos ao fornecedor
  cost_folded?: boolean; // true = frete/extra já rateado no custo médio do item
}

export interface InventoryItem {
  id: string;
  investment_id: string; // ID da planilha ou 'loja' para estoque próprio da loja
  origin_sale_id?: string | null;
  generation: number; // 1 = Lote inicial, 2 = 1ª Troca, 3 = 2ª Troca...
  category: ProductCategory;
  subcategory?: ProductSubcategory;
  brand: string;
  model: string;
  storage?: string;
  color?: string;
  imei?: string;
  battery_health?: number;
  condition: 'novo' | 'seminovo' | 'troca';
  purchase_cost: number;
  repair_cost: number;
  suggested_price: number;
  quantity: number;
  status: 'in_stock' | 'in_repair' | 'sold' | 'withdrawn';
  notes?: string;
  purchase_history?: PurchaseHistoryEntry[];
  created_at: string;
}

export interface SalePaymentBreakdown {
  cash_received: number; // Quanto entrou fisicamente em dinheiro
  change_cash: number; // Quanto saiu de troco em dinheiro
  change_pix: number; // Quanto saiu de troco em PIX
  cash_net: number; // Líquido em dinheiro (cash_received - change_cash - change_pix)
  pix_amount: number; // Pago via PIX
  credit_card_amount: number; // Pago no Cartão de Crédito
  debit_card_amount: number; // Pago no Cartão de Débito
  pending_amount: number; // Saldo que ficou pendente
  original_pending_amount?: number; // Valor pendente original antes da quitação
  pending_paid_at?: string | null;
  pending_paid_method?: string | null;
  pending_payments?: PaymentRecord[]; // Cada recebimento do saldo pendente
}

export interface SaleItem {
  id: string;
  inventory_item_id: string | null;
  name: string;
  category: ProductCategory;
  quantity: number;
  unit_price: number; // Preço cobrado por unidade (0 quando é brinde)
  unit_cost: number; // Custo unitário no momento da venda
  is_gift: boolean;
  warranty_days: number;
  returned_quantity: number;
}

export interface SaleReturn {
  id: string;
  at: string;
  items: Array<{
    sale_item_id: string;
    name: string;
    quantity: number;
    restocked: boolean;
  }>;
  refund_amount: number;
  refund_method: PaymentMethod | 'sem_reembolso';
  reason: string;
  user_name: string;
}

export interface Sale {
  id: string;
  code: string;
  customer_id: string | null;
  customer_name: string;
  investment_id: string; // ID da planilha ou 'loja'
  sold_item_id: string;
  sold_item_name: string;
  sale_price: number;
  discount: number;
  cash_down_payment: number;
  trade_in_item_id?: string | null;
  trade_in_model?: string | null;
  trade_in_value: number;
  financed_principal: number;
  monthly_rate_percent: number;
  installments_count: number;
  suggested_installment_value: number;
  final_installment_value: number;
  is_manual_override: boolean;
  total_financed_with_interest: number;
  total_sale_final: number;
  payment_type: 'avista' | 'crediario' | 'cartao';
  payment_breakdown?: SalePaymentBreakdown;
  items?: SaleItem[]; // Itens da venda (vendas antigas não têm)
  returns?: SaleReturn[]; // Devoluções do cliente
  down_payment_method?: PaymentMethod; // Meio da entrada (crediário)
  notes?: string;
  created_at: string;
}

export interface Installment {
  id: string;
  sale_id: string;
  sale_code: string;
  investment_id: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  sold_item_name: string;
  installment_number: number;
  total_installments: number;
  due_date: string;
  original_amount: number;
  late_fee_applied: number;
  interest_applied: number;
  discount_applied: number;
  paid_amount: number;
  paid_at?: string | null;
  paid_method?: PaymentMethod | null;
  status: 'pending' | 'paid' | 'overdue' | 'renegotiated' | 'loss';
  last_collection_at?: string | null;
  collection_count: number;
}

export interface ServiceOrderPartUsage {
  id: string;
  inventory_item_id?: string | null;
  part_name: string;
  quantity: number;
  unit_cost: number;
  need_to_buy: boolean;
  bought: boolean;
}

export interface ServiceOrder {
  id: string;
  code: string;
  order_type: 'customer' | 'internal_stock';
  customer_id?: string | null;
  customer_name: string;
  customer_phone: string;
  customer_cpf?: string;
  inventory_item_id?: string | null;
  investment_id?: string | null;
  device_brand?: string;
  device_model: string;
  device_color?: string;
  device_password?: string;
  imei?: string;
  entry_checklist?: string;
  reported_defect: string;
  technical_diagnosis?: string;
  used_parts?: ServiceOrderPartUsage[];
  parts_cost: number;
  service_price: number;
  status: 'orcamento' | 'aprovado' | 'aguardando_peca' | 'em_bancada' | 'pronto' | 'entregue';
  warranty_days: number;
  payments?: PaymentRecord[]; // Recebimentos do cliente por esta OS
  is_warranty?: boolean; // Atendimento em garantia (sem cobrança, custo separado)
  warranty_origin?: string; // Código da venda/OS de origem (ex: VEN-120, OS-0015)
  approval_token?: string | null; // Token do link público de aprovação do orçamento
  approval_status?: 'pending' | 'approved' | 'rejected' | null;
  approval_at?: string | null;
  approval_note?: string | null;
  created_at: string;
  completed_at?: string | null;
}

export type CashMovementKind = 'despesa' | 'sangria' | 'suprimento' | 'ajuste';

export const CASH_MOVEMENT_KIND_LABELS: Record<CashMovementKind, string> = {
  despesa: 'Despesa',
  sangria: 'Sangria / Retirada',
  suprimento: 'Suprimento / Entrada',
  ajuste: 'Ajuste de saldo',
};

// Lançamentos manuais do caixa. Vendas, OS, parcelas e compras entram no caixa automaticamente.
export interface CashMovement {
  id: string;
  kind: CashMovementKind;
  direction: 'in' | 'out';
  method: PaymentMethod;
  amount: number;
  description: string;
  user_id: string;
  user_name: string;
  created_at: string;
}

export interface CollectionLog {
  id: string;
  installment_id: string;
  customer_id: string;
  customer_name: string;
  phone_whatsapp: string;
  message_sent: string;
  delay_seconds: number;
  dispatch_mode: 'connector' | 'web_fallback';
  status: 'sent' | 'failed';
  sent_at: string;
}

export interface InvestmentMetrics {
  investment: Investment;
  initialCapital: number;
  transfersInTotal: number; // Recebido de outra planilha
  additionalStockCost: number;
  internalRepairCosts: number;
  serviceOrdersRevenue: number;
  cashDownPaymentsReceived: number;
  installmentsPaidTotal: number;
  lateFeesAndInterestEarned: number;
  grossCashGenerated: number; // Bruto gerado antes das retiradas
  cashWithdrawalsTotal: number; // Dinheiro retirado da planilha
  deviceWithdrawalsTotal: number; // Valor dos aparelhos retirados da planilha
  totalWithdrawalsDeducted: number; // Soma de retiradas abatidas desta planilha
  totalCashRealized: number; // Caixa líquido restante na planilha após retiradas em dinheiro
  netCashFlow: number;
  paybackProgressPercent: number;
  pendingReceivablesOnTime: number;
  overdueReceivablesWithFees: number;
  lossesTotal: number;
  stockValueAtCost: number;
  stockValueAtSuggestedPrice: number;
  initialDevicesCount: number;
  tradeInDevicesReceivedCount: number;
  tradeInDevicesSoldCount: number;
  tradeInDevicesInStockCount: number;
  projectedTotalPatrimony: number; // Patrimônio líquido atual da planilha (já descontando retiradas)
  projectedNetProfit: number; // Lucro gerado líquido após retiradas
  projectedRoiPercent: number;
}
