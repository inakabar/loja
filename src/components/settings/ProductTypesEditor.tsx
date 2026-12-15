'use client';

import React, { useState } from 'react';
import { Plus, Tags, Trash2 } from 'lucide-react';
import { useStore } from '@/lib/context/StoreContext';
import {
  DEFAULT_PRODUCT_SUBCATEGORIES,
  PRODUCT_CATEGORY_LABELS,
  ProductCategory,
  ProductSubcategoryDef,
  getProductSubcategories,
} from '@/types/domain';

const CATEGORIES: ProductCategory[] = ['device', 'accessory', 'part'];

function slugify(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

/** Cadastro dos tipos de produto usados no Estoque (por categoria). */
export function ProductTypesEditor() {
  const { settings, inventory, updateSettings } = useStore();
  const types = getProductSubcategories(settings);
  const [newLabel, setNewLabel] = useState('');
  const [newCategory, setNewCategory] = useState<ProductCategory>('accessory');
  const [error, setError] = useState('');

  const save = (next: ProductSubcategoryDef[]) =>
    updateSettings({ product_subcategories: next });

  const usageCount = (key: string) =>
    inventory.filter((i) => i.subcategory === key).length;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim();
    if (!label) return;
    const baseKey = slugify(label) || 'tipo';
    if (types.some((t) => t.label.toLowerCase() === label.toLowerCase())) {
      setError('Já existe um tipo com este nome.');
      return;
    }
    let key = baseKey;
    let n = 2;
    while (types.some((t) => t.key === key)) {
      key = `${baseKey}_${n}`;
      n += 1;
    }
    save([...types, { key, label, category: newCategory }]);
    setNewLabel('');
    setError('');
  };

  const handleRename = (key: string, label: string) => {
    save(types.map((t) => (t.key === key ? { ...t, label } : t)));
  };

  const handleRemove = (key: string) => {
    const inUse = usageCount(key);
    if (inUse > 0) {
      setError(
        `Este tipo está em ${inUse} produto(s) do estoque. Troque o tipo desses produtos antes de remover.`
      );
      return;
    }
    if (types.length <= 1) return;
    save(types.filter((t) => t.key !== key));
    setError('');
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-slate-900 flex items-center gap-1.5">
          <Tags className="w-4 h-4 text-emerald-600" />
          <span>Categorias e Tipos de Produto</span>
        </h2>
        <button
          type="button"
          onClick={() => {
            if (window.confirm('Voltar para a lista padrão de tipos?')) {
              save(DEFAULT_PRODUCT_SUBCATEGORIES);
              setError('');
            }
          }}
          className="px-2.5 py-1 rounded-lg border border-slate-300 hover:bg-slate-100 font-semibold cursor-pointer"
        >
          Restaurar lista padrão
        </button>
      </div>
      <p className="text-slate-500">
        A categoria define o comportamento no sistema: <strong>Aparelho</strong>{' '}
        tem IMEI e pode ir para o crediário, <strong>Acessório</strong> é vendido
        no PDV e <strong>Peça de manutenção</strong> é usada nas OS. Os tipos
        abaixo aparecem no cadastro de produtos do Estoque.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {CATEGORIES.map((cat) => (
          <div
            key={cat}
            className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2"
          >
            <div className="font-bold text-slate-800">
              {PRODUCT_CATEGORY_LABELS[cat]}
            </div>
            {types.filter((t) => t.category === cat).length === 0 && (
              <div className="text-slate-400">Nenhum tipo cadastrado.</div>
            )}
            {types
              .filter((t) => t.category === cat)
              .map((t) => (
                <div key={t.key} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={t.label}
                    onChange={(e) => handleRename(t.key, e.target.value)}
                    className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 bg-white"
                  />
                  <span
                    className="text-[10px] text-slate-400 w-8 text-right"
                    title="Produtos no estoque com este tipo"
                  >
                    {usageCount(t.key)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemove(t.key)}
                    className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                    title="Remover tipo"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
          </div>
        ))}
      </div>

      <form onSubmit={handleAdd} className="flex flex-wrap items-end gap-2">
        <div className="flex-1 min-w-[180px]">
          <label className="block font-bold text-slate-700 mb-1">
            Novo tipo
          </label>
          <input
            type="text"
            placeholder="Ex: Suporte veicular"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-300"
          />
        </div>
        <div>
          <label className="block font-bold text-slate-700 mb-1">
            Categoria
          </label>
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value as ProductCategory)}
            className="px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {PRODUCT_CATEGORY_LABELS[cat]}
              </option>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Adicionar
        </button>
      </form>

      {error && <p className="text-rose-700 font-semibold">{error}</p>}
    </div>
  );
}
