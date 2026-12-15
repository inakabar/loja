import { NextResponse } from 'next/server';
import { isSupabaseConfigured } from '@/lib/supabase/client';
import { getAdminClient } from '@/lib/supabase/admin';
import {
  deserializeServiceOrderFromDb,
  serializeServiceOrderForDb,
} from '@/lib/supabase/initial-seed';
import { ServiceOrder } from '@/types/domain';

/**
 * Rota PÚBLICA (sem login): o cliente abre o link do orçamento recebido no WhatsApp
 * e aprova ou recusa. O acesso é pelo token aleatório da OS; só dados do orçamento são expostos.
 */

async function findOrderByToken(token: string): Promise<ServiceOrder | null> {
  if (!/^[a-f0-9]{32,64}$/.test(token)) return null;
  const supabase = getAdminClient();
  const { data, error } = await supabase
    .from('service_orders')
    .select('*')
    .eq('approval_token', token)
    .limit(1);
  if (error || !data || data.length === 0) return null;
  return deserializeServiceOrderFromDb(data[0] as Record<string, unknown>);
}

async function getStoreName(): Promise<string> {
  const supabase = getAdminClient();
  const { data } = await supabase
    .from('store_settings')
    .select('store_name, store_whatsapp')
    .limit(1);
  return data?.[0]?.store_name || 'Assistência Técnica';
}

function toPublicView(os: ServiceOrder, storeName: string) {
  return {
    storeName,
    code: os.code,
    customerFirstName: (os.customer_name || '').split(' ')[0],
    device: [os.device_brand, os.device_model, os.device_color]
      .filter(Boolean)
      .join(' '),
    reportedDefect: os.reported_defect,
    technicalDiagnosis: os.technical_diagnosis || '',
    parts: (os.used_parts || []).map((p) => `${p.quantity}x ${p.part_name}`),
    servicePrice: os.is_warranty ? 0 : os.service_price,
    isWarranty: Boolean(os.is_warranty),
    warrantyDays: os.warranty_days,
    approvalStatus: os.approval_status || 'pending',
    approvalAt: os.approval_at || null,
    // Só é possível responder enquanto a OS ainda está em orçamento
    canRespond: os.status === 'orcamento',
  };
}

export async function GET(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  const token = new URL(request.url).searchParams.get('token') || '';
  const os = await findOrderByToken(token);
  if (!os) {
    return NextResponse.json(
      { ok: false, error: 'Orçamento não encontrado.' },
      { status: 404 }
    );
  }
  return NextResponse.json({
    ok: true,
    order: toPublicView(os, await getStoreName()),
  });
}

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  try {
    const body = await request.json();
    const token = String(body.token || '');
    const decision = body.decision === 'reject' ? 'rejected' : 'approved';
    const note = String(body.note || '').slice(0, 500);

    const os = await findOrderByToken(token);
    if (!os) {
      return NextResponse.json(
        { ok: false, error: 'Orçamento não encontrado.' },
        { status: 404 }
      );
    }
    if (os.status !== 'orcamento') {
      return NextResponse.json(
        {
          ok: false,
          error: 'Este orçamento já foi respondido ou o serviço já está em andamento.',
        },
        { status: 409 }
      );
    }

    const updated: ServiceOrder = {
      ...os,
      approval_status: decision,
      approval_at: new Date().toISOString(),
      approval_note: note || null,
      // Aprovado: a OS avança sozinha. Recusado: continua em orçamento para a loja tratar.
      status: decision === 'approved' ? 'aprovado' : 'orcamento',
    };

    const supabase = getAdminClient();
    const { error } = await supabase
      .from('service_orders')
      .upsert(serializeServiceOrderForDb(updated));
    if (error) {
      return NextResponse.json(
        { ok: false, error: 'Não foi possível registrar. Tente novamente.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      order: toPublicView(updated, await getStoreName()),
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Requisição inválida.' },
      { status: 400 }
    );
  }
}
