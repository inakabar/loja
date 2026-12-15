'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  HandCoins,
  Link2,
  Send,
  ShieldCheck,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useStore } from '@/lib/context/StoreContext';
import {
  buildWhatsAppWebUrl,
  formatCurrencyBRL,
} from '@/lib/calculators/spintax-whatsapp';
import {
  serviceOrderOpenAmount,
  serviceOrderPaid,
} from '@/lib/calculators/caixa';
import {
  PAYMENT_METHOD_LABELS,
  PaymentMethod,
  ServiceOrder,
  ServiceOrderPartUsage,
} from '@/types/domain';

const RECEIVE_METHODS: PaymentMethod[] = ['pix', 'dinheiro', 'credito', 'debito'];

function newPartId() {
  return `osp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
}

/**
 * Ações do dia a dia de uma OS: aprovação do cliente por link, recebimento e peças.
 * Fica disponível para quem opera a manutenção (não só Admin).
 */
export function ServiceOrderRowExtras({ os }: { os: ServiceOrder }) {
  const {
    settings,
    inventory,
    requestServiceOrderApproval,
    receiveServiceOrderPayment,
    updateServiceOrder,
  } = useStore();

  const [showReceive, setShowReceive] = useState(false);
  const [receiveAmount, setReceiveAmount] = useState('');
  const [receiveMethod, setReceiveMethod] = useState<PaymentMethod>('pix');

  const [showParts, setShowParts] = useState(false);
  const [parts, setParts] = useState<ServiceOrderPartUsage[]>([]);
  const [partMode, setPartMode] = useState<'stock' | 'buy'>('stock');
  const [stockItemId, setStockItemId] = useState('');
  const [partQty, setPartQty] = useState('1');
  const [buyName, setBuyName] = useState('');
  const [buyCost, setBuyCost] = useState('');
  const [linkCopied, setLinkCopied] = useState(false);

  const isCustomerOs = os.order_type === 'customer';
  const paid = serviceOrderPaid(os);
  const open = serviceOrderOpenAmount(os);
  const finished = os.status === 'pronto' || os.status === 'entregue';

  // ---------------------------------------------------------------- aprovação
  const buildApprovalLink = (): string | null => {
    if (
      os.status !== 'orcamento' &&
      !window.confirm(
        'A OS volta para "Orçamento" e fica aguardando o OK do cliente. Continuar?'
      )
    ) {
      return null;
    }
    const token = requestServiceOrderApproval(os.id);
    return token ? `${window.location.origin}/orcamento/${token}` : null;
  };

  const handleSendApproval = () => {
    const link = buildApprovalLink();
    if (!link) return;
    const text = [
      `Olá ${os.customer_name.split(' ')[0]}! Aqui é da *${settings.store_name}*.`,
      `O orçamento do seu ${[os.device_brand, os.device_model].filter(Boolean).join(' ')} (${os.code}) ficou em *${os.is_warranty ? 'sem custo (garantia)' : formatCurrencyBRL(os.service_price)}*.`,
      `Para ver os detalhes e *aprovar* o serviço, é só abrir este link:`,
      link,
    ].join('\n');
    window.open(
      buildWhatsAppWebUrl(os.customer_phone, text),
      '_blank',
      'noopener,noreferrer'
    );
  };

  const handleCopyLink = async () => {
    const link = buildApprovalLink();
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2500);
    } catch {
      window.prompt('Copie o link do orçamento:', link);
    }
  };

  // ---------------------------------------------------------------- recebimento
  const openReceive = () => {
    setReceiveAmount(String(open));
    setReceiveMethod('pix');
    setShowReceive(true);
  };

  const handleReceive = (e: React.FormEvent) => {
    e.preventDefault();
    const value = Math.min(open, Math.max(0, Number(receiveAmount) || 0));
    if (value <= 0) return;
    receiveServiceOrderPayment({
      serviceOrderId: os.id,
      amount: value,
      method: receiveMethod,
    });
    setShowReceive(false);
  };

  // ---------------------------------------------------------------- peças
  const openParts = () => {
    setParts(os.used_parts || []);
    setPartMode('stock');
    setStockItemId('');
    setPartQty('1');
    setBuyName('');
    setBuyCost('');
    setShowParts(true);
  };

  // Quanto desta peça já está reservado nesta OS (salvo) e no rascunho atual
  const reservedSaved = (itemId: string) =>
    (os.used_parts || [])
      .filter((p) => p.inventory_item_id === itemId && !p.need_to_buy)
      .reduce((acc, p) => acc + (Number(p.quantity) || 0), 0);
  const reservedDraft = (itemId: string) =>
    parts
      .filter((p) => p.inventory_item_id === itemId && !p.need_to_buy)
      .reduce((acc, p) => acc + (Number(p.quantity) || 0), 0);
  const availableFor = (itemId: string) => {
    const item = inventory.find((i) => i.id === itemId);
    if (!item) return 0;
    return (item.quantity || 0) + reservedSaved(itemId) - reservedDraft(itemId);
  };

  // Peças primeiro; acessórios (película, capinha) também podem ser usados no serviço
  const stockOptions = inventory
    .filter(
      (i) =>
        (i.category === 'part' || i.category === 'accessory') &&
        i.status !== 'withdrawn' &&
        availableFor(i.id) > 0
    )
    .sort((a, b) =>
      a.category === b.category ? 0 : a.category === 'part' ? -1 : 1
    );

  const handleAddPart = () => {
    const qty = Math.max(1, Number(partQty) || 1);
    if (partMode === 'stock') {
      const item = inventory.find((i) => i.id === stockItemId);
      if (!item) return;
      const usable = Math.min(qty, availableFor(item.id));
      if (usable <= 0) return;
      setParts((prev) => [
        ...prev,
        {
          id: newPartId(),
          inventory_item_id: item.id,
          part_name: `${item.brand} ${item.model}`.trim(),
          quantity: usable,
          unit_cost: Number(item.purchase_cost) || 0,
          need_to_buy: false,
          bought: true,
        },
      ]);
      setStockItemId('');
    } else {
      if (!buyName.trim()) return;
      setParts((prev) => [
        ...prev,
        {
          id: newPartId(),
          inventory_item_id: null,
          part_name: buyName.trim(),
          quantity: qty,
          unit_cost: Number(buyCost) || 0,
          need_to_buy: true,
          bought: false,
        },
      ]);
      setBuyName('');
      setBuyCost('');
    }
    setPartQty('1');
  };

  const handleSaveParts = () => {
    updateServiceOrder(os.id, { used_parts: parts });
    setShowParts(false);
  };

  const draftPartsCost = parts.reduce(
    (acc, p) => acc + (Number(p.unit_cost) || 0) * (Number(p.quantity) || 1),
    0
  );

  return (
    <div className="space-y-1.5">
      {/* Selos de situação */}
      <div className="flex flex-wrap justify-end gap-1">
        {os.is_warranty && (
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-100 text-violet-900 text-[10px] font-bold"
            title={os.warranty_origin ? `Origem: ${os.warranty_origin}` : ''}
          >
            <ShieldCheck className="w-3 h-3" />
            Garantia{os.warranty_origin ? ` • ${os.warranty_origin}` : ''}
          </span>
        )}
        {os.approval_status === 'approved' && (
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold"
            title={os.approval_note || ''}
          >
            <CheckCircle2 className="w-3 h-3" />
            Cliente aprovou
            {os.approval_at
              ? ` em ${new Date(os.approval_at).toLocaleDateString('pt-BR')}`
              : ''}
          </span>
        )}
        {os.approval_status === 'rejected' && (
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-900 text-[10px] font-bold"
            title={os.approval_note || ''}
          >
            <XCircle className="w-3 h-3" />
            Cliente recusou
          </span>
        )}
        {os.approval_status === 'pending' && os.status === 'orcamento' && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
            <Clock className="w-3 h-3" />
            Aguardando OK do cliente
          </span>
        )}
        {isCustomerOs && !os.is_warranty && paid > 0 && open <= 0 && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">
            Pago
          </span>
        )}
        {isCustomerOs && open > 0 && (paid > 0 || finished) && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-900 text-[10px] font-bold">
            Falta receber {formatCurrencyBRL(open)}
          </span>
        )}
      </div>
      {os.approval_note && (
        <div className="text-[10px] text-slate-500 text-right">
          Obs. do cliente: {os.approval_note}
        </div>
      )}

      {/* Ações */}
      <div className="flex flex-wrap justify-end gap-1.5">
        {isCustomerOs && !finished && (
          <>
            <button
              type="button"
              onClick={handleSendApproval}
              title="Envia ao cliente, pelo WhatsApp, o link para aprovar o orçamento"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
            >
              <Send className="w-3 h-3" />
              Pedir OK do cliente
            </button>
            <button
              type="button"
              onClick={handleCopyLink}
              title="Copiar o link de aprovação"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-bold cursor-pointer"
            >
              <Link2 className="w-3 h-3" />
              {linkCopied ? 'Copiado!' : 'Link'}
            </button>
          </>
        )}
        {open > 0 && (
          <button
            type="button"
            onClick={openReceive}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-[11px] font-bold cursor-pointer"
          >
            <HandCoins className="w-3 h-3" />
            Receber
          </button>
        )}
        <button
          type="button"
          onClick={openParts}
          title="Adicionar ou remover peças desta OS (baixa o estoque)"
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-bold cursor-pointer"
        >
          <Wrench className="w-3 h-3" />
          Peças
        </button>
      </div>

      {showReceive && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 text-left">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-sm w-full p-5 space-y-3.5 shadow-xl text-xs">
            <h3 className="text-sm font-bold text-slate-900">
              Receber {os.code}
            </h3>
            <p className="text-slate-600">
              {os.customer_name} • Serviço:{' '}
              <strong>{formatCurrencyBRL(os.service_price)}</strong> • Já
              recebido: <strong>{formatCurrencyBRL(paid)}</strong>
            </p>
            <form onSubmit={handleReceive} className="space-y-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Valor recebido agora (R$) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={open}
                  required
                  value={receiveAmount}
                  onChange={(e) => setReceiveAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-emerald-400 font-bold text-emerald-800"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Forma de pagamento
                </label>
                <select
                  value={receiveMethod}
                  onChange={(e) =>
                    setReceiveMethod(e.target.value as PaymentMethod)
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  {RECEIVE_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowReceive(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer"
                >
                  Confirmar recebimento
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showParts && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 text-left">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-lg w-full p-5 space-y-3.5 shadow-xl text-xs max-h-[92vh] overflow-y-auto">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Peças da {os.code}
              </h3>
              <p className="text-slate-500">
                Ao salvar, o estoque é baixado (ou devolvido) pela diferença.
              </p>
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {parts.length === 0 && (
                <div className="p-3 text-center text-slate-400">
                  Nenhuma peça nesta OS.
                </div>
              )}
              {parts.map((p) => {
                // Peça comprada sob encomenda já virou item de estoque: não se remove por aqui
                const locked = p.need_to_buy && p.bought;
                return (
                  <div
                    key={p.id}
                    className="px-2.5 py-2 flex items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-bold text-slate-900">
                        {p.quantity}x {p.part_name}
                      </span>{' '}
                      <span className="text-slate-500">
                        {p.need_to_buy && !p.bought
                          ? '(a comprar)'
                          : locked
                          ? '(comprada para esta OS)'
                          : '(do estoque)'}{' '}
                        • {formatCurrencyBRL(p.unit_cost)}/un.
                      </span>
                    </div>
                    {!locked && (
                      <button
                        type="button"
                        onClick={() =>
                          setParts((prev) => prev.filter((x) => x.id !== p.id))
                        }
                        className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                        title="Remover peça (devolve ao estoque ao salvar)"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex gap-1.5">
                {(
                  [
                    { id: 'stock', label: 'Usar peça do estoque' },
                    { id: 'buy', label: 'Peça a comprar' },
                  ] as Array<{ id: 'stock' | 'buy'; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPartMode(tab.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                      partMode === tab.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-white border border-slate-300 text-slate-700'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-end gap-2">
                {partMode === 'stock' ? (
                  <select
                    value={stockItemId}
                    onChange={(e) => setStockItemId(e.target.value)}
                    className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">Selecione a peça...</option>
                    {stockOptions.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.category === 'accessory' ? '[Acessório] ' : ''}
                        {i.brand} {i.model} — {availableFor(i.id)} un. •{' '}
                        {formatCurrencyBRL(i.purchase_cost)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <>
                    <input
                      type="text"
                      placeholder="Nome da peça"
                      value={buyName}
                      onChange={(e) => setBuyName(e.target.value)}
                      className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border border-slate-300"
                    />
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Custo estimado"
                      value={buyCost}
                      onChange={(e) => setBuyCost(e.target.value)}
                      className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-300"
                    />
                  </>
                )}
                <input
                  type="number"
                  min="1"
                  value={partQty}
                  onChange={(e) => setPartQty(e.target.value)}
                  className="w-16 px-2 py-1.5 rounded-lg border border-slate-300 text-center font-bold"
                  title="Quantidade"
                />
                <button
                  type="button"
                  onClick={handleAddPart}
                  className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white font-bold cursor-pointer"
                >
                  Adicionar
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span>
                Custo de peças:{' '}
                <strong>{formatCurrencyBRL(draftPartsCost)}</strong>
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowParts(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleSaveParts}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer"
                >
                  Salvar peças
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
