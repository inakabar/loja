-- =============================================================================
-- MIGRAÇÃO 2026-12-14 — Caixa, aprovação de orçamento, tipos de produto e segurança
-- Rode este arquivo inteiro no SQL Editor do Supabase ANTES de publicar o código novo.
-- Todas as instruções são aditivas e podem ser executadas mais de uma vez.
-- =============================================================================

-- 1. LANÇAMENTOS MANUAIS DO CAIXA (despesa, sangria, suprimento, ajuste de saldo)
--    Vendas, OS, parcelas e compras entram no caixa automaticamente a partir dos próprios registros.
CREATE TABLE IF NOT EXISTS cash_movements (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('despesa', 'sangria', 'suprimento', 'ajuste')),
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  method TEXT NOT NULL DEFAULT 'dinheiro',
  amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cash_movements_created ON cash_movements(created_at);

-- 2. MEIO DE PAGAMENTO DA PARCELA DO CREDIÁRIO
ALTER TABLE installments ADD COLUMN IF NOT EXISTS paid_method TEXT;

-- 3. TIPOS DE PRODUTO EDITÁVEIS (Configurações)
ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS product_subcategories JSONB;

-- 4. LINK PÚBLICO DE APROVAÇÃO DO ORÇAMENTO DA OS
ALTER TABLE service_orders ADD COLUMN IF NOT EXISTS approval_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_service_orders_approval_token
  ON service_orders(approval_token) WHERE approval_token IS NOT NULL;

-- 5. SEGURANÇA: bloqueia o acesso direto às tabelas pela chave pública (anon).
--    O sistema passa a acessar o banco somente pelo servidor, com a SUPABASE_SERVICE_ROLE_KEY.
--    ATENÇÃO: confirme que a variável SUPABASE_SERVICE_ROLE_KEY está configurada na Vercel
--    antes de rodar este bloco; sem ela o sistema perde o acesso ao banco.
ALTER TABLE store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE investments ENABLE ROW LEVEL SECURITY;
ALTER TABLE investment_withdrawals ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE installments ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE collection_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_movements ENABLE ROW LEVEL SECURITY;
