'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { financierSuggestions } from '@/modules/bookings/options';

export { formatHypothecation, parseHypothecation } from './bank-branch-format';

const STORAGE_KEY = 'nt_saved_bank_branches_v1';
const CHANGE_EVENT = 'nt-bank-branch-store-change';

interface BankBranchStoreData {
  banks: string[];
  branches: string[];
  byBank: Record<string, string[]>;
}

const EMPTY_STORE: BankBranchStoreData = {
  banks: [],
  branches: [],
  byBank: {},
};

let cachedRaw: string | null = null;
let cachedParsed: BankBranchStoreData = EMPTY_STORE;

function dedupeStrings(items: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = (item || '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function readStoreSnapshot(): BankBranchStoreData {
  if (typeof window === 'undefined') return EMPTY_STORE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedParsed;
    cachedRaw = raw;
    if (!raw) {
      cachedParsed = EMPTY_STORE;
      return cachedParsed;
    }
    const parsed = JSON.parse(raw) as Partial<BankBranchStoreData> | null;
    const byBank: Record<string, string[]> = {};
    if (parsed?.byBank && typeof parsed.byBank === 'object') {
      for (const [bankKey, list] of Object.entries(parsed.byBank)) {
        if (Array.isArray(list)) {
          byBank[bankKey] = dedupeStrings(list);
        }
      }
    }
    cachedParsed = {
      banks: Array.isArray(parsed?.banks) ? dedupeStrings(parsed.banks) : [],
      branches: Array.isArray(parsed?.branches) ? dedupeStrings(parsed.branches) : [],
      byBank,
    };
    return cachedParsed;
  } catch {
    return EMPTY_STORE;
  }
}

function writeStoreSnapshot(next: BankBranchStoreData): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(next);
    cachedRaw = serialized;
    cachedParsed = next;
    window.localStorage.setItem(STORAGE_KEY, serialized);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

function subscribeStore(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === STORAGE_KEY) onStoreChange();
  };
  window.addEventListener(CHANGE_EVENT, onStoreChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onStoreChange);
    window.removeEventListener('storage', onStorage);
  };
}

export function useBankBranchRegistry({
  serverBanks = [],
  serverBranches = [],
  selectedBank = '',
  includeCashOption = false,
}: {
  serverBanks?: readonly string[];
  serverBranches?: readonly string[];
  selectedBank?: string;
  includeCashOption?: boolean;
}) {
  const store = useSyncExternalStore(subscribeStore, readStoreSnapshot, () => EMPTY_STORE);

  const bankOptions = useMemo(() => {
    const base = includeCashOption ? ['CASH PURCHASE', ...financierSuggestions] : [...financierSuggestions];
    return dedupeStrings([...base, ...serverBanks, ...store.banks]);
  }, [includeCashOption, serverBanks, store.banks]);

  const branchOptions = useMemo(() => {
    const bankKey = (selectedBank || '').trim().toLowerCase();
    const bankSpecific = bankKey && bankKey !== 'cash purchase' ? store.byBank[bankKey] || [] : [];
    return dedupeStrings([...bankSpecific, ...serverBranches, ...store.branches]);
  }, [selectedBank, serverBranches, store.byBank, store.branches]);

  const rememberBank = useCallback((bank: string) => {
    const clean = (bank || '').trim();
    if (!clean || clean.toUpperCase() === 'CASH PURCHASE') return;
    const current = readStoreSnapshot();
    if (
      current.banks.some(b => b.toLowerCase() === clean.toLowerCase()) ||
      financierSuggestions.some(b => b.toLowerCase() === clean.toLowerCase())
    ) {
      return;
    }
    writeStoreSnapshot({
      ...current,
      banks: dedupeStrings([...current.banks, clean]),
    });
  }, []);

  const rememberBranch = useCallback((bank: string, branch: string) => {
    const cleanBranch = (branch || '').trim();
    if (!cleanBranch) return;
    const cleanBankKey = (bank || '').trim().toLowerCase();
    const current = readStoreSnapshot();
    const existingForBank = cleanBankKey && cleanBankKey !== 'cash purchase' ? current.byBank[cleanBankKey] || [] : [];
    const hasGlobal = current.branches.some(b => b.toLowerCase() === cleanBranch.toLowerCase());
    const hasForBank =
      !cleanBankKey ||
      cleanBankKey === 'cash purchase' ||
      existingForBank.some(b => b.toLowerCase() === cleanBranch.toLowerCase());

    if (hasGlobal && hasForBank) return;

    const nextByBank = { ...current.byBank };
    if (cleanBankKey && cleanBankKey !== 'cash purchase') {
      nextByBank[cleanBankKey] = dedupeStrings([...existingForBank, cleanBranch]);
    }

    writeStoreSnapshot({
      ...current,
      branches: dedupeStrings([...current.branches, cleanBranch]),
      byBank: nextByBank,
    });
  }, []);

  return {
    bankOptions,
    branchOptions,
    rememberBank,
    rememberBranch,
  };
}
