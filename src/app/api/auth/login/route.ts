import { NextResponse } from 'next/server';
import { isSupabaseConfigured } from '@/lib/supabase/client';
import { getAdminClient } from '@/lib/supabase/admin';
import {
  deserializeUserFromDb,
  serializeUserForDb,
} from '@/lib/supabase/initial-seed';
import {
  hashPassword,
  isPasswordHashed,
  setSessionCookie,
  verifyPassword,
} from '@/lib/auth/session';

const GENERIC_ERROR = 'Usuário ou senha incorretos.';

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { ok: false, error: 'Supabase não configurado' },
      { status: 400 }
    );
  }

  try {
    const body = await request.json();
    const identifier = String(body.identifier || '')
      .trim()
      .toLowerCase();
    const password = String(body.password || '');
    if (!identifier || !password) {
      return NextResponse.json(
        { ok: false, error: GENERIC_ERROR },
        { status: 401 }
      );
    }

    const supabase = getAdminClient();
    const { data, error } = await supabase.from('app_users').select('*');
    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    const users = (data || []).map((row) =>
      deserializeUserFromDb(row as Record<string, unknown>)
    );
    const target = users.find(
      (u) =>
        u.username?.toLowerCase() === identifier ||
        u.email?.toLowerCase() === identifier ||
        u.name?.toLowerCase() === identifier
    );

    // Usuários antigos, criados antes do controle de senha, usavam a senha padrão.
    // Ela é substituída por hash no primeiro login; troque-a em Usuários & Senhas.
    const storedPassword = target ? target.password || 'admin123' : '';
    if (!target || !verifyPassword(storedPassword, password)) {
      return NextResponse.json(
        { ok: false, error: GENERIC_ERROR },
        { status: 401 }
      );
    }
    if (target.active === false) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Este usuário está desativado. Contate o Administrador.',
        },
        { status: 403 }
      );
    }

    // Senha antiga em texto puro: protege com hash no primeiro login bem-sucedido
    if (!isPasswordHashed(storedPassword)) {
      await supabase
        .from('app_users')
        .upsert(serializeUserForDb(target, hashPassword(password)));
    }

    await setSessionCookie(target.id);
    return NextResponse.json({ ok: true, userId: target.id });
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
