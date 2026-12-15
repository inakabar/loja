'use client';

import React, { useState } from 'react';
import { Gift, RotateCcw, ShieldCheck } from 'lucide-react';
import { useStore } from '@/lib/context/StoreContext';
import {
  formatCurrencyBRL,
  formatDateBR,
} from '@/lib/calculators/spintax-whatsapp';
import {
  getSaleItems,
  isWarrantyActive,
  warrantyEndDate,
} from '@/lib/calculators/caixa';
import { PAYMENT_METHOD_LABELS, PaymentMethod } from '@/types/domain';

type RefundChoice = PaymentMethod | 'sem_reembolso';

const REFUND_OPTIONS: Array<{ value: RefundChoice; label: string }> = [
  { value: 'dinheiro', label: 'Devolver em dinheiro' },
  { value: 'pix', label: 'Devolver via PIX' },
  { value: 'credito', label: 'Estorno no cartão de crédito' },
  { value: 'debito', label: 'Estorno no cartão de débito' },
  { value: 'sem_reembolso', label: 'Sem reembolso (troca / crédito na loja)' },
];

/**
 * Itens da venda (com garantia e brindes) e devoluções do cliente.
 * Lê a venda direto do estado global para refletir a devolução assim que é registrada.
 */
export function SaleItemsAndReturns({ saleId }: { saleId: string }) {
  const { sales, inventory, registerSaleReturn } = useStore();
  const sale = sales.find((s) => s.id === saleId);

  const [showForm, setShowForm] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [restock, setRestock] = useState(true);
  const [refundMethod, setRefundMethod] = useState<RefundChoice>('dinheiro');
  const [refundAmount, setRefundAmount] = useState('');
  const [reason, setReason] = useState('');

  if (!sale) return null;

  const items = getSaleItems(sale, inventory);
  const returns = sale.returns || [];
  const canReturnAny = items.some(
    (it) => it.quantity - (it.returned_quantity || 0) > 0
  );

  // Sugestão de reembolso: proporcional ao que o cliente pagou (desconto rateado)
  const grossItems = items.reduce(
    (acc, it) => acc + it.unit_price * it.quantity,
    0
  );
  const paidFactor =
    grossItems > 0
      ? Math.max(0, grossItems - (sale.discount || 0)) / grossItems
      : 0;
  const suggestedRefund = Number(
    items
      .reduce((acc, it) => {
        const qty = Math.max(
          0,
          Math.min(
            it.quantity - (it.returned_quantity || 0),
            Number(quantities[it.id]) || 0
          )
        );
        return acc + qty * it.unit_price * paidFactor;
      }, 0)
      .toFixed(2)
  );

  const openForm = () => {
    setQuantities({});
    setRestock(true);
    setRefundMethod('dinheiro');
    setRefundAmount('');
    setReason('');
    setShowForm(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const lines = items
      .map((it) => ({
        saleItemId: it.id,
        quantity: Math.max(0, Number(quantities[it.id]) || 0),
      }))
      .filter((l) => l.quantity > 0);
    if (lines.length === 0 || !reason.trim()) return;
    registerSaleReturn({
      saleId: sale.id,
      lines,
      restock,
      refundMethod,
      refundAmount:
        refundMethod === 'sem_reembolso'
          ? 0
          : refundAmount === ''
          ? suggestedRefund
          : Math.max(0, Number(refundAmount) || 0),
      reason,
    });
    setShowForm(false);
  };

  return (
    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="font-bold text-slate-700 uppercase text-[11px]">
          Itens da Venda, Garantia & Devoluções
        </div>
        {canReturnAny && !showForm && (
          <button
            type="button"
            onClick={openForm}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold text-[11px] cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Registrar devolução
          </button>
        )}
      </div>

      <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
        {items.map((it) => {
          const returned = it.returned_quantity || 0;
          const active = isWarrantyActive(sale.created_at, it.warranty_days);
          return (
            <div
              key={it.id}
              className="px-2.5 py-2 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                  {it.quantity}x {it.name}
                  {it.is_gift && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                      <Gift className="w-3 h-3" />
                      Brinde
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3">
                  {it.warranty_days > 0 ? (
                    <span
                      className={`inline-flex items-center gap-1 ${
                        active ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      <ShieldCheck className="w-3 h-3" />
                      Garantia de {it.warranty_days} dias •{' '}
                      {active ? 'válida até' : 'venceu em'}{' '}
                      {formatDateBR(
                        warrantyEndDate(
                          sale.created_at,
                          it.warranty_days
                        ).toISOString()
                      )}
                    </span>
                  ) : (
                    <span>Sem garantia registrada</span>
                  )}
                  {returned > 0 && (
                    <span className="text-rose-700 font-semibold">
                      {returned} devolvido(s)
                    </span>
                  )}
                </div>
              </div>
              <div className="text-right font-bold text-slate-900">
                {it.is_gift
                  ? formatCurrencyBRL(0)
                  : formatCurrencyBRL(it.unit_price * it.quantity)}
              </div>
            </div>
          );
        })}
      </div>

      {returns.length > 0 && (
        <div className="space-y-1">
          {returns.map((r) => (
            <div
              key={r.id}
              className="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-950"
            >
              <strong>Devolução em {formatDateBR(r.at)}</strong> •{' '}
              {r.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')} •{' '}
              {r.refund_method === 'sem_reembolso'
                ? 'sem reembolso'
                : `${formatCurrencyBRL(r.refund_amount)} (${PAYMENT_METHOD_LABELS[r.refund_method]})`}{' '}
              • {r.items.some((i) => i.restocked) ? 'voltou ao estoque' : 'não voltou ao estoque'}{' '}
              • Motivo: {r.reason} • {r.user_name}
            </div>
          ))}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="p-3 rounded-lg bg-white border border-slate-300 space-y-2.5"
        >
          <div className="font-bold text-slate-900">Nova devolução</div>
          {items.map((it) => {
            const available = it.quantity - (it.returned_quantity || 0);
            if (available <= 0) return null;
            return (
              <label
                key={it.id}
                className="flex items-center justify-between gap-2"
              >
                <span>
                  {it.name}{' '}
                  <span className="text-slate-500">(até {available})</span>
                </span>
                <input
                  type="number"
                  min="0"
                  max={available}
                  placeholder="0"
                  value={quantities[it.id] || ''}
                  onChange={(e) =>
                    setQuantities((prev) => ({
                      ...prev,
                      [it.id]: e.target.value,
                    }))
                  }
                  className="w-16 px-2 py-1 rounded border border-slate-300 text-center font-bold"
                />
              </label>
            );
          })}

          <label className="flex items-center gap-1.5 font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={restock}
              onChange={(e) => setRestock(e.target.checked)}
            />
            Produto volta para o estoque (desmarque se voltou com defeito)
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block font-bold text-slate-700 mb-1">
                Reembolso
              </label>
              <select
                value={refundMethod}
                onChange={(e) => setRefundMethod(e.target.value as RefundChoice)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold"
              >
                {REFUND_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            {refundMethod !== 'sem_reembolso' && (
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Valor devolvido (R$)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder={String(suggestedRefund)}
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-bold"
                />
                <span className="text-[10px] text-slate-500">
                  Em branco usa o sugerido: {formatCurrencyBRL(suggestedRefund)}
                </span>
              </div>
            )}
          </div>

          <div>
            <label className="block font-bold text-slate-700 mb-1">
              Motivo da devolução *
            </label>
            <input
              type="text"
              required
              placeholder="Ex: Defeito na tela, arrependimento, produto errado"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
            />
          </div>

          {sale.payment_type === 'crediario' && (
            <p className="text-[11px] text-amber-800">
              Venda no crediário: as parcelas em aberto não são alteradas
              automaticamente. Ajuste ou exclua as parcelas em Cobranças.
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
            >
              Confirmar devolução
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
