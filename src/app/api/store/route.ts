import { NextResponse } from 'next/server';
import { isSupabaseConfigured } from '@/lib/supabase/client';
import { getAdminClient } from '@/lib/supabase/admin';
import {
  buildInitialSeed,
  deserializeInventoryFromDb,
  deserializeSaleFromDb,
  deserializeServiceOrderFromDb,
  deserializeUserFromDb,
  serializeInventoryForDb,
  serializeSaleForDb,
  serializeServiceOrderForDb,
  serializeUserForDb,
} from '@/lib/supabase/initial-seed';
import { AppUser, InventoryItem, Sale, ServiceOrder } from '@/types/domain';
import { getSessionUser, hashPassword, isAdmin } from '@/lib/auth/session';
import { randomBytes } from 'crypto';

const ALLOWED_TABLES = new Set([
  'store_settings',
  'app_users',
  'investments',
  'investment_withdrawals',
  'customers',
  'inventory_items',
  'sales',
  'installments',
  'service_orders',
  'collection_logs',
  'cash_movements',
]);

// Tabelas que só o Admin pode gravar
const ADMIN_ONLY_TABLES = new Set(['app_users', 'store_settings']);

type AdminClient = ReturnType<typeof getAdminClient>;

function unauthorized() {
  return NextResponse.json(
    { ok: false, connected: true, authenticated: false, error: 'Sessão expirada. Entre novamente.' },
    { status: 401 }
  );
}

function forbidden() {
  return NextResponse.json(
    { ok: false, error: 'Apenas o Administrador pode executar esta ação.' },
    { status: 403 }
  );
}

/**
 * Prepara usuários para gravação: senha nova é sempre convertida em hash;
 * sem senha informada, mantém a que já está no banco.
 */
async function serializeUsersWithPasswords(
  supabase: AdminClient,
  incoming: AppUser[]
) {
  const ids = incoming.map((u) => u.id);
  const { data } = await supabase.from('app_users').select('*').in('id', ids);
  const storedById = new Map<string, string>();
  for (const row of data || []) {
    const parsed = deserializeUserFromDb(row as Record<string, unknown>);
    storedById.set(parsed.id, parsed.password || '');
  }
  return incoming.map((u) => {
    const given = (u.password || '').trim();
    const stored = given
      ? hashPassword(given)
      : storedById.get(u.id) || hashPassword(randomBytes(24).toString('hex'));
    return serializeUserForDb(u, stored);
  });
}

function withoutPassword(user: AppUser): AppUser {
  const { password: _password, ...rest } = user;
  void _password;
  return rest;
}

// Remove campos opcionais vazios para não depender de colunas novas quando não são usadas
function stripEmpty<T extends Record<string, unknown>>(row: T, keys: string[]): T {
  const copy: Record<string, unknown> = { ...row };
  for (const k of keys) {
    if (copy[k] === null || copy[k] === undefined) delete copy[k];
  }
  return copy as T;
}

type DbRows = Record<string, unknown> | Record<string, unknown>[];

function formatForTable(table: string, data: unknown): DbRows {
  const mapRows = (fn: (row: never) => unknown): DbRows =>
    (Array.isArray(data)
      ? data.map((r) => fn(r as never))
      : fn(data as never)) as DbRows;
  if (table === 'inventory_items') {
    return mapRows((i: InventoryItem) => serializeInventoryForDb(i));
  }
  if (table === 'service_orders') {
    return mapRows((so: ServiceOrder) => serializeServiceOrderForDb(so));
  }
  if (table === 'sales') {
    return mapRows((sl: Sale) => serializeSaleForDb(sl));
  }
  if (table === 'installments') {
    return mapRows((r: Record<string, unknown>) => stripEmpty(r, ['paid_method']));
  }
  if (table === 'store_settings') {
    return mapRows((r: Record<string, unknown>) =>
      stripEmpty(r, ['product_subcategories'])
    );
  }
  return data as DbRows;
}

export async function GET() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ connected: false });
  }

  try {
    const supabase = getAdminClient();

    // Primeira execução: garante configuração inicial e 1 usuário Admin para login
    const { count: userCount, error: countError } = await supabase
      .from('app_users')
      .select('id', { count: 'exact', head: true });
    if (countError) throw new Error(countError.message);
    if (!userCount) {
      const seed = buildInitialSeed();
      await supabase.from('store_settings').upsert(seed.settings);
      await supabase
        .from('app_users')
        .upsert(
          seed.users.map((u) =>
            serializeUserForDb(u, hashPassword(u.password || 'admin123'))
          )
        );
    }

    const sessionUser = await getSessionUser();
    if (!sessionUser) {
      const { data: publicSettings } = await supabase
        .from('store_settings')
        .select('store_name')
        .limit(1);
      return NextResponse.json(
        {
          connected: true,
          authenticated: false,
          storeName: publicSettings?.[0]?.store_name || null,
        },
        { status: 401 }
      );
    }

    const [
      { data: settings },
      { data: usersRaw },
      { data: investments },
      { data: withdrawals },
      { data: customers },
      { data: inventory },
      { data: sales },
      { data: installments },
      { data: serviceOrders },
      { data: collectionLogs },
      { data: cashMovements, error: cashMovementsError },
    ] = await Promise.all([
      supabase.from('store_settings').select('*').limit(1),
      supabase.from('app_users').select('*').order('created_at', { ascending: true }),
      supabase
        .from('investments')
        .select('*')
        .order('created_at', { ascending: false }),
      supabase
        .from('investment_withdrawals')
        .select('*')
        .order('created_at', { ascending: false }),
      supabase
        .from('customers')
        .select('*')
        .order('created_at', { ascending: false }),
      supabase
        .from('inventory_items')
        .select('*')
        .order('created_at', { ascending: false }),
      supabase
        .from('sales')
        .select('*')
        .order('created_at', { ascending: false }),
      supabase
        .from('installments')
        .select('*')
        .order('due_date', { ascending: true }),
      supabase
        .from('service_orders')
        .select('*')
        .order('created_at', { ascending: false }),
      supabase
        .from('collection_logs')
        .select('*')
        .order('sent_at', { ascending: false }),
      supabase
        .from('cash_movements')
        .select('*')
        .order('created_at', { ascending: false }),
    ]);

    // Somente o Admin recebe a lista completa de usuários; senhas nunca saem do servidor
    const allUsers = (usersRaw || []).map((row) =>
      withoutPassword(deserializeUserFromDb(row as Record<string, unknown>))
    );
    const users = isAdmin(sessionUser)
      ? allUsers
      : allUsers.filter((u) => u.id === sessionUser.id);
    const inventoryParsed = (inventory || []).map((row) =>
      deserializeInventoryFromDb(row as Record<string, unknown>)
    );
    const serviceOrdersParsed = (serviceOrders || []).map((row) =>
      deserializeServiceOrderFromDb(row as Record<string, unknown>)
    );
    const salesParsed = (sales || []).map((row) =>
      deserializeSaleFromDb(row as Record<string, unknown>)
    );

    return NextResponse.json({
      connected: true,
      authenticated: true,
      currentUserId: sessionUser.id,
      // true = a migração 2026-12-14 ainda não foi aplicada no banco
      schemaOutdated: Boolean(cashMovementsError),
      settings: settings?.[0] || null,
      users,
      investments: investments || [],
      withdrawals: withdrawals || [],
      customers: customers || [],
      inventory: inventoryParsed,
      sales: salesParsed,
      installments: installments || [],
      serviceOrders: serviceOrdersParsed,
      collectionLogs: collectionLogs || [],
      cashMovements: (cashMovements || []).map((m) => ({
        ...m,
        amount: Number(m.amount || 0),
      })),
    });
  } catch (err) {
    return NextResponse.json(
      {
        connected: false,
        error:
          err instanceof Error ? err.message : 'Erro ao consultar Supabase',
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { ok: false, error: 'Supabase não configurado' },
      { status: 400 }
    );
  }

  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser) return unauthorized();
    const admin = isAdmin(sessionUser);

    const body = await request.json();
    const supabase = getAdminClient();

    // Limpeza total de dados operacionais (mantendo apenas configurações e Admin)
    if (body.action === 'clear_all_data') {
      if (!admin) return forbidden();
      await supabase.from('cash_movements').delete().neq('id', '__none__');
      await supabase.from('collection_logs').delete().neq('id', '__none__');
      await supabase.from('installments').delete().neq('id', '__none__');
      await supabase.from('service_orders').delete().neq('id', '__none__');
      await supabase.from('sales').delete().neq('id', '__none__');
      await supabase
        .from('investment_withdrawals')
        .delete()
        .neq('id', '__none__');
      await supabase.from('inventory_items').delete().neq('id', '__none__');
      await supabase.from('customers').delete().neq('id', '__none__');
      await supabase.from('investments').delete().neq('id', '__none__');

      return NextResponse.json({
        ok: true,
        message: 'Todos os dados de demonstração foram limpos do Supabase!',
      });
    }

    // Exclusão de registro específico (unitário ou lista de IDs)
    if (body.action === 'delete_row') {
      if (!admin) return forbidden();
      const { table, id, ids } = body;
      if (!table || !ALLOWED_TABLES.has(table) || (!id && !Array.isArray(ids))) {
        return NextResponse.json(
          { ok: false, error: 'Parâmetros inválidos para exclusão' },
          { status: 400 }
        );
      }
      if (Array.isArray(ids) && ids.length > 0) {
        const { error } = await supabase.from(table).delete().in('id', ids);
        if (error) {
          return NextResponse.json(
            { ok: false, error: error.message },
            { status: 500 }
          );
        }
        return NextResponse.json({ ok: true });
      }
      const { error } = await supabase.from(table).delete().eq('id', id);
      if (error) {
        return NextResponse.json(
          { ok: false, error: error.message },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: true });
    }

    // Sincronização completa (backup de todas as 10 tabelas)
    if (body.action === 'sync_all') {
      if (!admin) return forbidden();
      const { payload } = body;
      if (payload.settings) {
        await supabase
          .from('store_settings')
          .upsert(formatForTable('store_settings', payload.settings));
      }
      if (payload.users?.length) {
        await supabase
          .from('app_users')
          .upsert(
            await serializeUsersWithPasswords(
              supabase,
              payload.users as AppUser[]
            )
          );
      }
      if (payload.investments?.length) {
        await supabase.from('investments').upsert(payload.investments);
      }
      if (payload.customers?.length) {
        await supabase.from('customers').upsert(payload.customers);
      }
      if (payload.inventory?.length) {
        await supabase
          .from('inventory_items')
          .upsert(
            (payload.inventory as InventoryItem[]).map((item) =>
              serializeInventoryForDb(item)
            )
          );
      }
      if (payload.sales?.length) {
        await supabase
          .from('sales')
          .upsert(
            (payload.sales as Sale[]).map((s) => serializeSaleForDb(s))
          );
      }
      if (payload.installments?.length) {
        await supabase
          .from('installments')
          .upsert(formatForTable('installments', payload.installments));
      }
      if (payload.withdrawals?.length) {
        await supabase
          .from('investment_withdrawals')
          .upsert(payload.withdrawals);
      }
      if (payload.serviceOrders?.length) {
        await supabase
          .from('service_orders')
          .upsert(
            (payload.serviceOrders as ServiceOrder[]).map((so) =>
              serializeServiceOrderForDb(so)
            )
          );
      }
      if (payload.collectionLogs?.length) {
        await supabase.from('collection_logs').upsert(payload.collectionLogs);
      }
      if (payload.cashMovements?.length) {
        await supabase.from('cash_movements').upsert(payload.cashMovements);
      }

      return NextResponse.json({
        ok: true,
        message: 'Dados sincronizados com sucesso no Supabase!',
      });
    }

    // Upsert unitário ou em lote em uma tabela permitida
    const { table, data } = body;
    if (!table || !ALLOWED_TABLES.has(table)) {
      return NextResponse.json(
        { ok: false, error: 'Tabela inválida' },
        { status: 400 }
      );
    }

    if (ADMIN_ONLY_TABLES.has(table) && !admin) return forbidden();

    const formattedData =
      table === 'app_users'
        ? await serializeUsersWithPasswords(
            supabase,
            Array.isArray(data) ? (data as AppUser[]) : [data as AppUser]
          )
        : formatForTable(table, data);

    const { error } = await supabase.from(table).upsert(formattedData);
    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Erro interno',
      },
      { status: 500 }
    );
  }
}
