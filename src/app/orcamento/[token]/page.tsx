'use client';

import React, { use, useEffect, useState } from 'react';
import { CheckCircle2, ShieldCheck, Smartphone, XCircle } from 'lucide-react';

interface PublicOrder {
  storeName: string;
  code: string;
  customerFirstName: string;
  device: string;
  reportedDefect: string;
  technicalDiagnosis: string;
  parts: string[];
  servicePrice: number;
  isWarranty: boolean;
  warrantyDays: number;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  approvalAt: string | null;
  canRespond: boolean;
}

function formatBRL(value: number) {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/** Página pública: o cliente abre o link recebido no WhatsApp e aprova ou recusa o orçamento. */
export default function OrcamentoPublicoPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/public/os-approval?token=${encodeURIComponent(token)}`, {
      cache: 'no-store',
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && data.ok) setOrder(data.order);
        else setError(data.error || 'Orçamento não encontrado.');
      })
      .catch(() => {
        if (!cancelled) setError('Sem conexão. Tente novamente.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const respond = async (decision: 'approve' | 'reject') => {
    if (sending) return;
    setSending(true);
    setError('');
    try {
      const res = await fetch('/api/public/os-approval', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, decision, note }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) setOrder(data.order);
      else setError(data.error || 'Não foi possível registrar sua resposta.');
    } catch {
      setError('Sem conexão. Tente novamente.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex items-start justify-center p-4 sm:p-8">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-500 flex items-center justify-center text-slate-950">
            <Smartphone className="w-5 h-5" />
          </div>
          <div>
            <div className="font-bold text-sm">
              {order?.storeName || 'Assistência Técnica'}
            </div>
            <div className="text-[11px] text-slate-300">
              Orçamento de manutenção {order ? `• ${order.code}` : ''}
            </div>
          </div>
        </div>

        <div className="p-5 space-y-4 text-sm text-slate-800">
          {loading && <p className="text-slate-500">Carregando orçamento...</p>}

          {!loading && !order && (
            <p className="text-rose-700 font-semibold">
              {error || 'Orçamento não encontrado.'}
            </p>
          )}

          {order && (
            <>
              <p>
                Olá{order.customerFirstName ? `, ${order.customerFirstName}` : ''}!
                Confira o orçamento do seu aparelho.
              </p>

              <dl className="space-y-2.5 text-[13px]">
                <div>
                  <dt className="text-[11px] uppercase text-slate-500 font-semibold">
                    Aparelho
                  </dt>
                  <dd className="font-semibold">{order.device}</dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase text-slate-500 font-semibold">
                    Defeito informado
                  </dt>
                  <dd>{order.reportedDefect}</dd>
                </div>
                {order.technicalDiagnosis && (
                  <div>
                    <dt className="text-[11px] uppercase text-slate-500 font-semibold">
                      Diagnóstico técnico
                    </dt>
                    <dd>{order.technicalDiagnosis}</dd>
                  </div>
                )}
                {order.parts.length > 0 && (
                  <div>
                    <dt className="text-[11px] uppercase text-slate-500 font-semibold">
                      Peças
                    </dt>
                    <dd>{order.parts.join(', ')}</dd>
                  </div>
                )}
              </dl>

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex items-center justify-between">
                <div>
                  <div className="text-[11px] uppercase text-slate-500 font-semibold">
                    Valor total do serviço
                  </div>
                  <div className="text-2xl font-black text-slate-900">
                    {order.isWarranty
                      ? 'Sem custo (garantia)'
                      : formatBRL(order.servicePrice)}
                  </div>
                </div>
                {order.warrantyDays > 0 && (
                  <div className="flex items-center gap-1.5 text-[12px] text-emerald-800 font-semibold">
                    <ShieldCheck className="w-4 h-4" />
                    {order.warrantyDays} dias de garantia
                  </div>
                )}
              </div>

              {order.approvalStatus === 'approved' && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-2.5 text-emerald-900">
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">Orçamento aprovado</div>
                    <div className="text-[12px]">
                      Recebemos o seu OK
                      {order.approvalAt
                        ? ` em ${new Date(order.approvalAt).toLocaleString('pt-BR')}`
                        : ''}
                      . Vamos dar andamento ao serviço e avisar quando estiver
                      pronto.
                    </div>
                  </div>
                </div>
              )}

              {order.approvalStatus === 'rejected' && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 flex items-start gap-2.5 text-rose-900">
                  <XCircle className="w-5 h-5 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">Orçamento recusado</div>
                    <div className="text-[12px]">
                      Registramos a sua resposta. A loja vai entrar em contato
                      para combinar a retirada do aparelho.
                    </div>
                  </div>
                </div>
              )}

              {order.canRespond && order.approvalStatus !== 'approved' && (
                <div className="space-y-2.5">
                  <textarea
                    rows={2}
                    maxLength={500}
                    placeholder="Observação para a loja (opcional)"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-[13px]"
                  />
                  <button
                    onClick={() => respond('approve')}
                    disabled={sending}
                    className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold cursor-pointer flex items-center justify-center gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Aprovar orçamento
                  </button>
                  {order.approvalStatus !== 'rejected' && (
                    <button
                      onClick={() => respond('reject')}
                      disabled={sending}
                      className="w-full py-2.5 rounded-xl border border-slate-300 hover:bg-slate-100 disabled:opacity-60 text-slate-700 font-semibold cursor-pointer"
                    >
                      Não aprovar
                    </button>
                  )}
                </div>
              )}

              {!order.canRespond && order.approvalStatus === 'pending' && (
                <p className="text-[12px] text-slate-500">
                  Este orçamento não está mais aguardando resposta. Em caso de
                  dúvida, fale com a loja.
                </p>
              )}

              {error && (
                <p className="text-rose-700 text-[13px] font-semibold">{error}</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
