'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Receipt, AlertTriangle, CheckCircle2, Package } from 'lucide-react';
import { useStore } from '@/lib/context/StoreContext';
import {
  formatCurrencyBRL,
  formatDateBR,
} from '@/lib/calculators/spintax-whatsapp';
import { listPurchases, PurchaseRow } from '@/lib/calculators/caixa';
import { PAYMENT_METHOD_LABELS, PaymentMethod } from '@/types/domain';

type Filter = 'open' | 'all';

const PAY_METHODS: PaymentMethod[] = ['pix', 'dinheiro', 'credito', 'debito'];

function paymentLabel(row: PurchaseRow): string {
  const m = row.entry.payment_method;
  if (!m) return 'Não registrado (compra antiga)';
  if (m === 'a_prazo') return 'A prazo';
  return PAYMENT_METHOD_LABELS[m];
}

export default function ComprasPage() {
  const { inventory, canAccessInvestment, payPurchase } = useStore();
  const [filter, setFilter] = useState<Filter>('open');
  const [search, setSearch] = useState('');
  const [paying, setPaying] = useState<PurchaseRow | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('pix');

  const today = new Date().toISOString().split('T')[0];
  const allRows = listPurchases(
    inventory.filter((i) => canAccessInvestment(i.investment_id))
  );
  const openRows = allRows.filter((r) => r.open > 0);
  const totalOpen = openRows.reduce((acc, r) => acc + r.open, 0);
  const overdueRows = openRows.filter(
    (r) => r.entry.due_date && r.entry.due_date < today
  );
  const totalOverdue = overdueRows.reduce((acc, r) => acc + r.open, 0);

  const monthPrefix = today.slice(0, 7);
  const totalBoughtThisMonth = allRows
    .filter((r) => r.entry.date.slice(0, 7) === monthPrefix)
    .reduce((acc, r) => acc + r.total, 0);

  const q = search.trim().toLowerCase();
  const rows = (filter === 'open' ? openRows : allRows)
    .filter((r) => {
      if (!q) return true;
      return `${r.item.brand} ${r.item.model} ${r.entry.supplier_name || ''} ${r.entry.supplier_or_notes || ''}`
        .toLowerCase()
        .includes(q);
    })
    .sort((a, b) => {
      if (filter !== 'open') return 0;
      // Em aberto: vencimento mais próximo primeiro
      return (a.entry.due_date || '9999') < (b.entry.due_date || '9999') ? -1 : 1;
    });

  const openPayModal = (row: PurchaseRow) => {
    setPaying(row);
    setPayAmount(String(row.open));
    setPayMethod('pix');
  };

  const handleConfirmPay = (e: React.FormEvent) => {
    e.preventDefault();
    if (!paying) return;
    const value = Math.min(paying.open, Math.max(0, Number(payAmount) || 0));
    if (value <= 0) return;
    payPurchase({
      itemId: paying.item.id,
      purchaseId: paying.entry.id,
      amount: value,
      method: payMethod,
    });
    setPaying(null);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Compras & Contas a Pagar
          </h1>
          <p className="text-xs text-slate-500">
            Cada compra guarda o seu próprio custo, fornecedor e pagamento. O
            estoque mostra apenas o saldo e o custo médio.
          </p>
        </div>
        <Link
          href="/estoque"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold"
        >
          <Package className="w-3.5 h-3.5" />
          <span>Lançar compra pelo Estoque</span>
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5">
          <span className="text-[11px] text-slate-500 block">
            A pagar a fornecedores
          </span>
          <strong className="text-base font-bold text-slate-900">
            {formatCurrencyBRL(totalOpen)}
          </strong>
          <span className="text-[11px] text-slate-500 block">
            {openRows.length} compra(s) em aberto
          </span>
        </div>
        <div
          className={`border rounded-xl px-3.5 py-2.5 ${
            totalOverdue > 0
              ? 'bg-rose-50 border-rose-200'
              : 'bg-white border-slate-200'
          }`}
        >
          <span className="text-[11px] text-slate-500 block">Vencido</span>
          <strong
            className={`text-base font-bold ${
              totalOverdue > 0 ? 'text-rose-700' : 'text-slate-900'
            }`}
          >
            {formatCurrencyBRL(totalOverdue)}
          </strong>
          <span className="text-[11px] text-slate-500 block">
            {overdueRows.length} compra(s) vencida(s)
          </span>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5">
          <span className="text-[11px] text-slate-500 block">
            Comprado neste mês
          </span>
          <strong className="text-base font-bold text-slate-900">
            {formatCurrencyBRL(totalBoughtThisMonth)}
          </strong>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          {(
            [
              { id: 'open', label: `Em aberto (${openRows.length})` },
              { id: 'all', label: `Todas as compras (${allRows.length})` },
            ] as Array<{ id: Filter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                filter === tab.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <input
          type="text"
          placeholder="Buscar por produto ou fornecedor..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="flex-1 max-w-xs px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 focus:bg-white"
        />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-500 text-[11px] uppercase">
            <tr>
              <th className="py-2.5 px-3 text-left">Data</th>
              <th className="py-2.5 px-3 text-left">Produto</th>
              <th className="py-2.5 px-3 text-left">Fornecedor</th>
              <th className="py-2.5 px-3 text-right">Qtd × Custo</th>
              <th className="py-2.5 px-3 text-right">Total</th>
              <th className="py-2.5 px-3 text-left">Pagamento</th>
              <th className="py-2.5 px-3 text-right">Em aberto</th>
              <th className="py-2.5 px-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="py-8 text-center text-slate-500">
                  {filter === 'open'
                    ? 'Nenhuma compra em aberto com fornecedores.'
                    : 'Nenhuma compra registrada.'}
                </td>
              </tr>
            )}
            {rows.map((row) => {
              const overdue =
                row.open > 0 &&
                Boolean(row.entry.due_date) &&
                (row.entry.due_date as string) < today;
              return (
                <tr key={`${row.item.id}-${row.entry.id}`}>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    {formatDateBR(row.entry.date)}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-slate-900">
                      {row.item.brand} {row.item.model}
                    </div>
                    {row.entry.supplier_or_notes && (
                      <div className="text-[11px] text-slate-500">
                        {row.entry.supplier_or_notes}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3">
                    {row.entry.supplier_name || '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    {row.entry.quantity} × {formatCurrencyBRL(row.entry.unit_cost)}
                    {row.entry.extra_cost > 0 && (
                      <div className="text-[11px] text-slate-500">
                        + {formatCurrencyBRL(row.entry.extra_cost)} extra/frete
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold">
                    {formatCurrencyBRL(row.total)}
                  </td>
                  <td className="py-2.5 px-3">
                    <div>{paymentLabel(row)}</div>
                    {row.entry.due_date && (
                      <div
                        className={`text-[11px] ${
                          overdue ? 'text-rose-700 font-bold' : 'text-slate-500'
                        }`}
                      >
                        Vence em {formatDateBR(row.entry.due_date)}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {row.open > 0 ? (
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${
                          overdue ? 'text-rose-700' : 'text-amber-700'
                        }`}
                      >
                        {overdue && <AlertTriangle className="w-3.5 h-3.5" />}
                        {formatCurrencyBRL(row.open)}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Quitada
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {row.open > 0 && (
                      <button
                        onClick={() => openPayModal(row)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                      >
                        <Receipt className="w-3.5 h-3.5" />
                        Pagar
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {paying && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-5 space-y-3.5 shadow-xl text-xs">
            <h3 className="text-sm font-bold text-slate-900">
              Pagar fornecedor
            </h3>
            <p className="text-slate-600">
              {paying.item.brand} {paying.item.model}
              {paying.entry.supplier_name
                ? ` • ${paying.entry.supplier_name}`
                : ''}
              <br />
              Em aberto: <strong>{formatCurrencyBRL(paying.open)}</strong>
            </p>
            <form onSubmit={handleConfirmPay} className="space-y-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Valor pago agora (R$) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={paying.open}
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-emerald-400 font-bold text-emerald-800"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Saiu de onde?
                </label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  {PAY_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPaying(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer"
                >
                  Confirmar pagamento
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
