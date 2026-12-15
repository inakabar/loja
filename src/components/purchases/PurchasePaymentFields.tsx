'use client';

import React from 'react';
import { PAYMENT_METHOD_LABELS, PaymentMethod } from '@/types/domain';

export type PurchasePaymentChoice = PaymentMethod | 'a_prazo';

export const PURCHASE_PAYMENT_OPTIONS: Array<{
  value: PurchasePaymentChoice;
  label: string;
}> = [
  { value: 'pix', label: PAYMENT_METHOD_LABELS.pix },
  { value: 'dinheiro', label: PAYMENT_METHOD_LABELS.dinheiro },
  { value: 'credito', label: PAYMENT_METHOD_LABELS.credito },
  { value: 'debito', label: PAYMENT_METHOD_LABELS.debito },
  { value: 'a_prazo', label: 'A prazo (pagar depois ao fornecedor)' },
];

interface Props {
  supplierName: string;
  onSupplierNameChange: (value: string) => void;
  paymentMethod: PurchasePaymentChoice;
  onPaymentMethodChange: (value: PurchasePaymentChoice) => void;
  dueDate: string;
  onDueDateChange: (value: string) => void;
}

/** Campos da compra: fornecedor, forma de pagamento e vencimento (quando a prazo). */
export function PurchasePaymentFields({
  supplierName,
  onSupplierNameChange,
  paymentMethod,
  onPaymentMethodChange,
  dueDate,
  onDueDateChange,
}: Props) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
      <div>
        <label className="block font-bold text-slate-700 mb-1">Fornecedor</label>
        <input
          type="text"
          placeholder="Ex: Distribuidora Centro"
          value={supplierName}
          onChange={(e) => onSupplierNameChange(e.target.value)}
          className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
        />
      </div>
      <div>
        <label className="block font-bold text-slate-700 mb-1">
          Pagamento da Compra *
        </label>
        <select
          value={paymentMethod}
          onChange={(e) =>
            onPaymentMethodChange(e.target.value as PurchasePaymentChoice)
          }
          className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
        >
          {PURCHASE_PAYMENT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="block font-bold text-slate-700 mb-1">
          Vencimento {paymentMethod === 'a_prazo' ? '*' : '(só a prazo)'}
        </label>
        <input
          type="date"
          required={paymentMethod === 'a_prazo'}
          disabled={paymentMethod !== 'a_prazo'}
          value={paymentMethod === 'a_prazo' ? dueDate : ''}
          onChange={(e) => onDueDateChange(e.target.value)}
          className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white disabled:bg-slate-100"
        />
      </div>
      <p className="sm:col-span-3 text-[11px] text-slate-500">
        {paymentMethod === 'a_prazo'
          ? 'A compra entra em Compras & Contas a Pagar e só sai do caixa quando for paga.'
          : 'O valor total desta compra sai do caixa agora, no meio escolhido.'}
      </p>
    </div>
  );
}
