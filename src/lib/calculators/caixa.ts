import {
  CASH_MOVEMENT_KIND_LABELS,
  CashMovement,
  Installment,
  InventoryItem,
  InvestmentWithdrawal,
  PaymentMethod,
  PurchaseHistoryEntry,
  Sale,
  SaleItem,
  ServiceOrder,
} from '@/types/domain';

// ---------------------------------------------------------------------------
// Itens da venda
// ---------------------------------------------------------------------------

/** Custo unitário de um item do estoque. Reparo só entra em aparelho (controlado por unidade). */
export function unitCostOf(item: InventoryItem): number {
  const base = Number(item.purchase_cost) || 0;
  return item.category === 'device'
    ? base + (Number(item.repair_cost) || 0)
    : base;
}

/**
 * Itens de uma venda. Vendas antigas não gravavam itens: monta uma linha única
 * a partir do produto principal registrado na venda.
 */
export function getSaleItems(sale: Sale, inventory: InventoryItem[]): SaleItem[] {
  if (sale.items && sale.items.length > 0) return sale.items;
  const qtyMatch = sale.sold_item_name.match(/^(\d+)x\s/);
  const quantity = qtyMatch ? Math.max(1, Number(qtyMatch[1])) : 1;
  const invItem = inventory.find((i) => i.id === sale.sold_item_id);
  return [
    {
      id: `legacy-${sale.id}`,
      inventory_item_id: sale.sold_item_id || null,
      name: sale.sold_item_name.replace(/^\d+x\s/, ''),
      category: invItem?.category || 'device',
      quantity,
      unit_price: Number(((sale.sale_price || 0) / quantity).toFixed(2)),
      unit_cost: invItem ? unitCostOf(invItem) : 0,
      is_gift: false,
      warranty_days: 0,
      returned_quantity: 0,
    },
  ];
}

/** Custo das mercadorias que efetivamente saíram na venda (descontando devoluções). */
export function saleCostTotal(sale: Sale, inventory: InventoryItem[]): number {
  return getSaleItems(sale, inventory).reduce(
    (acc, it) =>
      acc +
      (Number(it.unit_cost) || 0) *
        Math.max(0, it.quantity - (it.returned_quantity || 0)),
    0
  );
}

/** Custo dos brindes entregues na venda. */
export function saleGiftCost(sale: Sale): number {
  return (sale.items || [])
    .filter((it) => it.is_gift)
    .reduce(
      (acc, it) =>
        acc +
        (Number(it.unit_cost) || 0) *
          Math.max(0, it.quantity - (it.returned_quantity || 0)),
      0
    );
}

export function saleRefundTotal(sale: Sale): number {
  return (sale.returns || []).reduce(
    (acc, r) =>
      acc + (r.refund_method === 'sem_reembolso' ? 0 : r.refund_amount || 0),
    0
  );
}

export function warrantyEndDate(startIso: string, days: number): Date {
  const d = new Date(startIso);
  d.setDate(d.getDate() + (Number(days) || 0));
  return d;
}

export function isWarrantyActive(startIso: string, days: number): boolean {
  return (Number(days) || 0) > 0 && warrantyEndDate(startIso, days) >= new Date();
}

// ---------------------------------------------------------------------------
// Compras (ficam no histórico de compras de cada produto)
// ---------------------------------------------------------------------------

export function purchaseTotal(entry: PurchaseHistoryEntry): number {
  return Number(
    (
      (Number(entry.quantity) || 0) * (Number(entry.unit_cost) || 0) +
      (Number(entry.extra_cost) || 0)
    ).toFixed(2)
  );
}

export function purchasePaid(entry: PurchaseHistoryEntry): number {
  return Number(
    (entry.payments || []).reduce((acc, p) => acc + (p.amount || 0), 0).toFixed(2)
  );
}

/** Saldo em aberto com o fornecedor. Compras antigas (sem meio de pagamento) contam como quitadas. */
export function purchaseOpenAmount(entry: PurchaseHistoryEntry): number {
  if (!entry.payment_method) return 0;
  return Math.max(
    0,
    Number((purchaseTotal(entry) - purchasePaid(entry)).toFixed(2))
  );
}

/** Custo unitário de uma compra com frete/extra rateado. */
export function purchaseUnitCostWithExtra(entry: PurchaseHistoryEntry): number {
  const qty = Math.max(1, Number(entry.quantity) || 1);
  return (Number(entry.unit_cost) || 0) + (Number(entry.extra_cost) || 0) / qty;
}

/** Custo médio ponderado ao somar uma nova compra ao saldo existente. */
export function weightedAverageCost(
  prevQty: number,
  prevUnitCost: number,
  addedQty: number,
  addedUnitCost: number
): number {
  const total = prevQty + addedQty;
  if (total <= 0) return addedUnitCost;
  if (prevQty <= 0) return Number(addedUnitCost.toFixed(2));
  return Number(
    ((prevQty * prevUnitCost + addedQty * addedUnitCost) / total).toFixed(2)
  );
}

export interface PurchaseRow {
  item: InventoryItem;
  entry: PurchaseHistoryEntry;
  total: number;
  paid: number;
  open: number;
}

/** Todas as compras registradas, da mais recente para a mais antiga. */
export function listPurchases(inventory: InventoryItem[]): PurchaseRow[] {
  const rows: PurchaseRow[] = [];
  for (const item of inventory) {
    for (const entry of item.purchase_history || []) {
      rows.push({
        item,
        entry,
        total: purchaseTotal(entry),
        paid: purchasePaid(entry),
        open: purchaseOpenAmount(entry),
      });
    }
  }
  return rows.sort((a, b) => (a.entry.date < b.entry.date ? 1 : -1));
}

// ---------------------------------------------------------------------------
// Ordens de serviço
// ---------------------------------------------------------------------------

export function serviceOrderPaid(os: ServiceOrder): number {
  return Number(
    (os.payments || []).reduce((acc, p) => acc + (p.amount || 0), 0).toFixed(2)
  );
}

export function serviceOrderOpenAmount(os: ServiceOrder): number {
  if (os.order_type !== 'customer' || os.is_warranty) return 0;
  return Math.max(
    0,
    Number(((os.service_price || 0) - serviceOrderPaid(os)).toFixed(2))
  );
}

// ---------------------------------------------------------------------------
// Livro-caixa: montado a partir dos próprios registros (venda, OS, parcela, compra)
// mais os lançamentos manuais. Excluir ou editar um registro já corrige o caixa.
// ---------------------------------------------------------------------------

export type LedgerSource =
  | 'venda'
  | 'troco'
  | 'pendente'
  | 'parcela'
  | 'os'
  | 'compra'
  | 'devolucao'
  | 'retirada'
  | 'manual';

export const LEDGER_SOURCE_LABELS: Record<LedgerSource, string> = {
  venda: 'Venda',
  troco: 'Troco',
  pendente: 'Recebimento de pendente',
  parcela: 'Parcela do crediário',
  os: 'Manutenção (OS)',
  compra: 'Pagamento a fornecedor',
  devolucao: 'Devolução de cliente',
  retirada: 'Retirada de planilha',
  manual: 'Lançamento manual',
};

export interface LedgerEntry {
  id: string;
  at: string;
  direction: 'in' | 'out';
  method: PaymentMethod;
  amount: number;
  source: LedgerSource;
  label: string;
  description: string;
  manualMovementId?: string;
}

export function normalizePaymentMethod(raw?: string | null): PaymentMethod {
  const v = (raw || '').toLowerCase();
  if (!v) return 'nao_informado';
  if (v.includes('pix')) return 'pix';
  if (v.includes('dinheiro') || v.includes('espécie') || v.includes('especie')) {
    return 'dinheiro';
  }
  if (v.includes('débito') || v.includes('debito')) return 'debito';
  if (v.includes('crédito') || v.includes('credito')) return 'credito';
  return 'nao_informado';
}

export function buildCashLedger(input: {
  sales: Sale[];
  installments: Installment[];
  serviceOrders: ServiceOrder[];
  inventory: InventoryItem[];
  cashMovements: CashMovement[];
  withdrawals: InvestmentWithdrawal[];
}): LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  const push = (e: LedgerEntry) => {
    if (e.amount > 0.004) entries.push({ ...e, amount: Number(e.amount.toFixed(2)) });
  };

  for (const s of input.sales) {
    const who = `${s.code} • ${s.customer_name}`;
    const pb = s.payment_breakdown;
    if (pb) {
      const parts: Array<[PaymentMethod, number]> = [
        ['dinheiro', pb.cash_received || 0],
        ['pix', pb.pix_amount || 0],
        ['credito', pb.credit_card_amount || 0],
        ['debito', pb.debit_card_amount || 0],
      ];
      for (const [method, amount] of parts) {
        push({
          id: `sale-${s.id}-${method}`,
          at: s.created_at,
          direction: 'in',
          method,
          amount,
          source: 'venda',
          label: LEDGER_SOURCE_LABELS.venda,
          description: who,
        });
      }
      push({
        id: `sale-${s.id}-troco-dinheiro`,
        at: s.created_at,
        direction: 'out',
        method: 'dinheiro',
        amount: pb.change_cash || 0,
        source: 'troco',
        label: 'Troco em dinheiro',
        description: who,
      });
      push({
        id: `sale-${s.id}-troco-pix`,
        at: s.created_at,
        direction: 'out',
        method: 'pix',
        amount: pb.change_pix || 0,
        source: 'troco',
        label: 'Troco via PIX',
        description: who,
      });

      if (pb.pending_payments && pb.pending_payments.length > 0) {
        for (const p of pb.pending_payments) {
          push({
            id: `sale-${s.id}-pend-${p.id}`,
            at: p.at,
            direction: 'in',
            method: p.method,
            amount: p.amount,
            source: 'pendente',
            label: LEDGER_SOURCE_LABELS.pendente,
            description: who,
          });
        }
      } else if (pb.pending_paid_at) {
        // Formato antigo: só guardava o último recebimento
        push({
          id: `sale-${s.id}-pend-legacy`,
          at: pb.pending_paid_at,
          direction: 'in',
          method: normalizePaymentMethod(pb.pending_paid_method),
          amount: (pb.original_pending_amount || 0) - (pb.pending_amount || 0),
          source: 'pendente',
          label: LEDGER_SOURCE_LABELS.pendente,
          description: who,
        });
      }
    } else {
      push({
        id: `sale-${s.id}-entrada`,
        at: s.created_at,
        direction: 'in',
        method: s.down_payment_method || 'nao_informado',
        amount: s.cash_down_payment || 0,
        source: 'venda',
        label: s.payment_type === 'crediario' ? 'Entrada do crediário' : 'Venda',
        description: who,
      });
    }

    for (const r of s.returns || []) {
      if (r.refund_method === 'sem_reembolso') continue;
      push({
        id: `sale-${s.id}-ret-${r.id}`,
        at: r.at,
        direction: 'out',
        method: r.refund_method,
        amount: r.refund_amount || 0,
        source: 'devolucao',
        label: LEDGER_SOURCE_LABELS.devolucao,
        description: `${who} • ${r.reason}`,
      });
    }
  }

  for (const inst of input.installments) {
    if (inst.status !== 'paid' || !inst.paid_at) continue;
    push({
      id: `inst-${inst.id}`,
      at: inst.paid_at,
      direction: 'in',
      method: inst.paid_method || 'nao_informado',
      amount: inst.paid_amount || inst.original_amount || 0,
      source: 'parcela',
      label: LEDGER_SOURCE_LABELS.parcela,
      description: `${inst.sale_code} • ${inst.customer_name} • ${inst.installment_number}/${inst.total_installments}`,
    });
  }

  for (const os of input.serviceOrders) {
    for (const p of os.payments || []) {
      push({
        id: `os-${os.id}-${p.id}`,
        at: p.at,
        direction: 'in',
        method: p.method,
        amount: p.amount,
        source: 'os',
        label: LEDGER_SOURCE_LABELS.os,
        description: `${os.code} • ${os.customer_name} • ${os.device_model}`,
      });
    }
  }

  for (const item of input.inventory) {
    for (const ph of item.purchase_history || []) {
      for (const p of ph.payments || []) {
        push({
          id: `buy-${item.id}-${ph.id}-${p.id}`,
          at: p.at,
          direction: 'out',
          method: p.method,
          amount: p.amount,
          source: 'compra',
          label: LEDGER_SOURCE_LABELS.compra,
          description: `${item.brand} ${item.model}${ph.supplier_name ? ` • ${ph.supplier_name}` : ''}`,
        });
      }
    }
  }

  for (const w of input.withdrawals) {
    if (w.asset_type !== 'cash' || w.reason_type === 'mover_planilha') continue;
    push({
      id: `wd-${w.id}`,
      at: w.created_at,
      direction: 'out',
      method: 'nao_informado',
      amount: w.amount || 0,
      source: 'retirada',
      label: LEDGER_SOURCE_LABELS.retirada,
      description: `${w.performed_by_user_name}${w.notes ? ` • ${w.notes}` : ''}`,
    });
  }

  for (const m of input.cashMovements) {
    push({
      id: `man-${m.id}`,
      at: m.created_at,
      direction: m.direction,
      method: m.method,
      amount: m.amount,
      source: 'manual',
      label: CASH_MOVEMENT_KIND_LABELS[m.kind] || 'Lançamento manual',
      description: `${m.description}${m.user_name ? ` • ${m.user_name}` : ''}`,
      manualMovementId: m.id,
    });
  }

  return entries.sort((a, b) => (a.at < b.at ? 1 : -1));
}

export const CASH_METHODS: PaymentMethod[] = [
  'dinheiro',
  'pix',
  'credito',
  'debito',
  'nao_informado',
];

export function sumLedgerByMethod(
  entries: LedgerEntry[]
): Record<PaymentMethod, number> {
  const totals: Record<PaymentMethod, number> = {
    dinheiro: 0,
    pix: 0,
    credito: 0,
    debito: 0,
    nao_informado: 0,
  };
  for (const e of entries) {
    totals[e.method] += e.direction === 'in' ? e.amount : -e.amount;
  }
  for (const k of CASH_METHODS) totals[k] = Number(totals[k].toFixed(2));
  return totals;
}
