'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Plus,
  Scale,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useStore } from '@/lib/context/StoreContext';
import { formatCurrencyBRL } from '@/lib/calculators/spintax-whatsapp';
import {
  buildCashLedger,
  CASH_METHODS,
  LedgerEntry,
  sumLedgerByMethod,
} from '@/lib/calculators/caixa';
import {
  CASH_MOVEMENT_KIND_LABELS,
  CashMovementKind,
  PAYMENT_METHOD_LABELS,
  PaymentMethod,
} from '@/types/domain';

const METHOD_TITLES: Record<PaymentMethod, string> = {
  dinheiro: 'Dinheiro (gaveta)',
  pix: 'PIX / Conta',
  credito: 'Cartão de Crédito',
  debito: 'Cartão de Débito',
  nao_informado: 'Não informado',
};

// Data local (AAAA-MM-DD) de um registro, para agrupar por dia sem erro de fuso
function localDay(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

type ModalKind = CashMovementKind | null;

export default function CaixaPage() {
  const {
    sales,
    installments,
    serviceOrders,
    inventory,
    cashMovements,
    withdrawals,
    hasRole,
    addCashMovement,
    deleteCashMovement,
  } = useStore();
  const isAdmin = hasRole('admin');

  const [selectedDay, setSelectedDay] = useState(localDay(new Date().toISOString()));
  const [methodFilter, setMethodFilter] = useState<PaymentMethod | 'all'>('all');
  const [modalKind, setModalKind] = useState<ModalKind>(null);
  const [formAmount, setFormAmount] = useState('');
  const [formMethod, setFormMethod] = useState<PaymentMethod>('dinheiro');
  const [formDescription, setFormDescription] = useState('');
  const [formDirection, setFormDirection] = useState<'in' | 'out'>('out');
  const [countedAmount, setCountedAmount] = useState('');

  const ledger = useMemo(
    () =>
      buildCashLedger({
        sales,
        installments,
        serviceOrders,
        inventory,
        cashMovements,
        withdrawals,
      }),
    [sales, installments, serviceOrders, inventory, cashMovements, withdrawals]
  );

  const balances = sumLedgerByMethod(ledger);
  const totalBalance = CASH_METHODS.reduce((acc, m) => acc + balances[m], 0);

  const dayEntries = ledger.filter(
    (e) =>
      localDay(e.at) === selectedDay &&
      (methodFilter === 'all' || e.method === methodFilter)
  );
  const dayIn = dayEntries
    .filter((e) => e.direction === 'in')
    .reduce((acc, e) => acc + e.amount, 0);
  const dayOut = dayEntries
    .filter((e) => e.direction === 'out')
    .reduce((acc, e) => acc + e.amount, 0);

  // Saldo no início do dia selecionado (tudo que aconteceu antes dele)
  const openingBalance = ledger
    .filter(
      (e) =>
        localDay(e.at) < selectedDay &&
        (methodFilter === 'all' || e.method === methodFilter)
    )
    .reduce((acc, e) => acc + (e.direction === 'in' ? e.amount : -e.amount), 0);

  const openModal = (kind: CashMovementKind) => {
    setModalKind(kind);
    setFormAmount('');
    setFormDescription('');
    setCountedAmount('');
    setFormMethod('dinheiro');
    setFormDirection(kind === 'suprimento' ? 'in' : 'out');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalKind) return;

    if (modalKind === 'ajuste') {
      // Conferência: informa quanto existe de verdade e o sistema lança a diferença
      const counted = Number(countedAmount);
      if (Number.isNaN(counted)) return;
      const diff = Number((counted - balances[formMethod]).toFixed(2));
      if (diff === 0) {
        setModalKind(null);
        return;
      }
      addCashMovement({
        kind: 'ajuste',
        direction: diff > 0 ? 'in' : 'out',
        method: formMethod,
        amount: Math.abs(diff),
        description:
          formDescription.trim() ||
          `Conferência de caixa: contado ${formatCurrencyBRL(counted)}`,
      });
      setModalKind(null);
      return;
    }

    const amount = Number(formAmount) || 0;
    if (amount <= 0 || !formDescription.trim()) return;
    addCashMovement({
      kind: modalKind,
      direction: modalKind === 'suprimento' ? 'in' : formDirection,
      method: formMethod,
      amount,
      description: formDescription.trim(),
    });
    setModalKind(null);
  };

  const renderEntry = (entry: LedgerEntry) => (
    <tr key={entry.id}>
      <td className="py-2 px-3 whitespace-nowrap text-slate-500">
        {formatTime(entry.at)}
      </td>
      <td className="py-2 px-3">
        <div className="font-semibold text-slate-900">{entry.label}</div>
        <div className="text-[11px] text-slate-500">{entry.description}</div>
      </td>
      <td className="py-2 px-3 whitespace-nowrap">
        {PAYMENT_METHOD_LABELS[entry.method]}
      </td>
      <td
        className={`py-2 px-3 text-right font-bold whitespace-nowrap ${
          entry.direction === 'in' ? 'text-emerald-700' : 'text-rose-700'
        }`}
      >
        {entry.direction === 'in' ? '+' : '−'} {formatCurrencyBRL(entry.amount)}
      </td>
      <td className="py-2 px-3 text-right">
        {isAdmin && entry.manualMovementId && (
          <button
            onClick={() => {
              if (
                window.confirm('Excluir este lançamento manual do caixa?')
              ) {
                deleteCashMovement(entry.manualMovementId as string);
              }
            }}
            className="text-slate-400 hover:text-rose-600 cursor-pointer"
            title="Excluir lançamento manual"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </td>
    </tr>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Caixa</h1>
          <p className="text-xs text-slate-500">
            Vendas, OS recebidas, parcelas e pagamentos a fornecedor entram
            sozinhos. Aqui você lança despesas, sangrias e confere o saldo.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => openModal('despesa')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Despesa
          </button>
          <button
            onClick={() => openModal('sangria')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold cursor-pointer"
          >
            <ArrowUpCircle className="w-3.5 h-3.5" />
            Sangria
          </button>
          <button
            onClick={() => openModal('suprimento')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold cursor-pointer"
          >
            <ArrowDownCircle className="w-3.5 h-3.5" />
            Suprimento
          </button>
          {isAdmin && (
            <button
              onClick={() => openModal('ajuste')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              <Scale className="w-3.5 h-3.5" />
              Conferir saldo
            </button>
          )}
        </div>
      </div>

      {/* Quanto tem em caixa agora, por meio */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="col-span-2 bg-slate-900 text-white rounded-xl px-4 py-3">
          <span className="text-[11px] text-slate-300 flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5" />
            Total em caixa agora
          </span>
          <strong className="text-2xl font-black">
            {formatCurrencyBRL(totalBalance)}
          </strong>
        </div>
        {CASH_METHODS.filter(
          (m) => m !== 'nao_informado' || balances.nao_informado !== 0
        ).map((m) => (
          <button
            key={m}
            onClick={() => setMethodFilter(methodFilter === m ? 'all' : m)}
            className={`text-left rounded-xl px-3.5 py-2.5 border cursor-pointer ${
              methodFilter === m
                ? 'bg-emerald-50 border-emerald-400'
                : 'bg-white border-slate-200 hover:border-slate-300'
            }`}
            title="Clique para filtrar os lançamentos por este meio"
          >
            <span className="text-[11px] text-slate-500 block">
              {METHOD_TITLES[m]}
            </span>
            <strong
              className={`text-sm font-bold ${
                balances[m] < 0 ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {formatCurrencyBRL(balances[m])}
            </strong>
          </button>
        ))}
      </div>

      {balances.nao_informado !== 0 && (
        <p className="text-[11px] text-slate-500">
          &quot;Não informado&quot; reúne lançamentos antigos, feitos antes de o
          sistema registrar o meio de pagamento. Use &quot;Conferir saldo&quot;
          para acertar cada meio com o valor real.
        </p>
      )}

      {/* Movimento do dia */}
      <div className="bg-white border border-slate-200 rounded-xl">
        <div className="p-3 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-800">Movimento do dia</span>
            <input
              type="date"
              value={selectedDay}
              onChange={(e) => setSelectedDay(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-slate-300 font-semibold"
            />
            {methodFilter !== 'all' && (
              <button
                onClick={() => setMethodFilter('all')}
                className="px-2 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-semibold cursor-pointer"
              >
                {METHOD_TITLES[methodFilter]} ✕
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              Saldo inicial:{' '}
              <strong>{formatCurrencyBRL(openingBalance)}</strong>
            </span>
            <span className="text-emerald-700">
              Entradas: <strong>{formatCurrencyBRL(dayIn)}</strong>
            </span>
            <span className="text-rose-700">
              Saídas: <strong>{formatCurrencyBRL(dayOut)}</strong>
            </span>
            <span>
              Saldo final:{' '}
              <strong>
                {formatCurrencyBRL(openingBalance + dayIn - dayOut)}
              </strong>
            </span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 text-[11px] uppercase">
              <tr>
                <th className="py-2 px-3 text-left">Hora</th>
                <th className="py-2 px-3 text-left">Lançamento</th>
                <th className="py-2 px-3 text-left">Meio</th>
                <th className="py-2 px-3 text-right">Valor</th>
                <th className="py-2 px-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {dayEntries.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Nenhum lançamento neste dia.
                  </td>
                </tr>
              )}
              {dayEntries.map(renderEntry)}
            </tbody>
          </table>
        </div>
      </div>

      {modalKind && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-5 space-y-3.5 shadow-xl text-xs">
            <h3 className="text-sm font-bold text-slate-900">
              {modalKind === 'ajuste'
                ? 'Conferir saldo do caixa'
                : CASH_MOVEMENT_KIND_LABELS[modalKind]}
            </h3>
            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {modalKind === 'ajuste' ? 'Qual meio foi conferido?' : 'Meio'}
                </label>
                <select
                  value={formMethod}
                  onChange={(e) =>
                    setFormMethod(e.target.value as PaymentMethod)
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  {CASH_METHODS.filter(
                    (m) => modalKind === 'ajuste' || m !== 'nao_informado'
                  ).map((m) => (
                    <option key={m} value={m}>
                      {METHOD_TITLES[m]}
                    </option>
                  ))}
                </select>
              </div>

              {modalKind === 'ajuste' ? (
                <div>
                  <p className="text-slate-600 mb-2">
                    Saldo no sistema:{' '}
                    <strong>{formatCurrencyBRL(balances[formMethod])}</strong>
                  </p>
                  <label className="block font-bold text-slate-700 mb-1">
                    Valor real contado (R$) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={countedAmount}
                    onChange={(e) => setCountedAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-400 font-bold"
                  />
                  {countedAmount !== '' && (
                    <p className="mt-1.5 text-slate-600">
                      Diferença lançada como ajuste:{' '}
                      <strong>
                        {formatCurrencyBRL(
                          Number(countedAmount) - balances[formMethod]
                        )}
                      </strong>
                    </p>
                  )}
                </div>
              ) : (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Valor (R$) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={formAmount}
                    onChange={(e) => setFormAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-400 font-bold"
                  />
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Descrição {modalKind === 'ajuste' ? '(opcional)' : '*'}
                </label>
                <input
                  type="text"
                  required={modalKind !== 'ajuste'}
                  placeholder={
                    modalKind === 'despesa'
                      ? 'Ex: Conta de luz, aluguel, motoboy'
                      : modalKind === 'sangria'
                      ? 'Ex: Retirada para depósito no banco'
                      : modalKind === 'suprimento'
                      ? 'Ex: Troco inicial do dia'
                      : 'Ex: Abertura do controle de caixa'
                  }
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalKind(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer"
                >
                  Lançar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
