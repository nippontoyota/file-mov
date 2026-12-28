'use client';

import { useMemo, useRef, useState, useTransition, type ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { toast } from '@/components/toast';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { toyotaModels, modelSuffixes } from '@/modules/bookings/options';
import {
  ALL_DISCOUNT_TYPES,
  AUTHORITY_TIER_META,
  CLAIM_PROOF_STATUS_META,
  DEFAULT_MATRIX_SCHEME_RULES,
  normalizeSchemeRules,
  sanitizeSchemeKey,
  type SmAuthorityTier,
  type SmClaimProofStatus,
  type SmKittyLedgerEntryRow,
  type SmKittyMonthlyPoolRow,
  type SmMonthlyMatrixRow,
  type SmSchemeRule,
} from '@/modules/bookings/discounts';
import {
  copySmSchemeMatrixMonthAction,
  deleteSmSchemeMatrixAction,
  importSmSchemeMatricesAction,
  parseSmSchemeExcelAction,
  updateSmClaimProofStatusAction,
  upsertSmKittyPoolAction,
  upsertSmSchemeMatrixAction,
} from '@/modules/sales-manager/actions';
import type { ParsedSchemeImportRow } from '@/modules/sales-manager/scheme-excel';
import styles from './sm-schemes-kitty-window.module.css';

function inr(v: number): string {
  const num = Number(v || 0);
  const abs = Math.round(Math.abs(num)).toLocaleString('en-IN');
  return num < 0 ? `-₹${abs}` : `₹${abs}`;
}

function prevMonthOf(monthYm: string): string {
  const [yStr, mStr] = monthYm.split('-');
  const y = Number(yStr) || 2026;
  const m = Number(mStr) || 1;
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

export interface SmClaimBookingSummary {
  booking_id: string;
  order_id: string;
  customer_name: string;
  model: string;
  suffix: string;
  approved_discount: number;
  tkm_share: number;
  nippon_share: number;
  dealer_scheme_share: number;
  kitty_delta: number;
  subvention_share: number;
  authority_tier: string | null;
  claim_proof_status: SmClaimProofStatus;
  month_ym: string;
  schemes_summary: string;
}

type InnerView = 'matrix' | 'kitty' | 'claims';

export function SmSchemesKittyWindow({
  branchId,
  currentMonthYm,
  matrices,
  pools,
  ledgerEntries,
  claimBookings,
  asParam = 'sm',
}: {
  branchId: string;
  currentMonthYm: string;
  matrices: SmMonthlyMatrixRow[];
  pools: SmKittyMonthlyPoolRow[];
  ledgerEntries: SmKittyLedgerEntryRow[];
  claimBookings: SmClaimBookingSummary[];
  asParam?: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [selectedMonth, setSelectedMonth] = useState(currentMonthYm);
  const [innerView, setInnerView] = useState<InnerView>('matrix');

  // Excel upload & preview modal state
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [previewRows, setPreviewRows] = useState<ParsedSchemeImportRow[] | null>(null);
  const [previewFilename, setPreviewFilename] = useState('');
  const [overwriteExisting, setOverwriteExisting] = useState(true);

  // Form state for adding/editing Model x Suffix monthly rule
  const [model, setModel] = useState<string>(toyotaModels[6] || 'Innova HyCross');
  const [suffix, setSuffix] = useState<string>('');
  const [soLimit, setSoLimit] = useState<string>('10000');
  const [tlLimit, setTlLimit] = useState<string>('20000');
  const [smLimit, setSmLimit] = useState<string>('30000');
  const [managementBudget, setManagementBudget] = useState<string>('35000');
  const [kittyAllowance, setKittyAllowance] = useState<string>('30000');
  const [ruleNotes, setRuleNotes] = useState<string>('');
  const [schemeRules, setSchemeRules] = useState<SmSchemeRule[]>(() => [
    ...DEFAULT_MATRIX_SCHEME_RULES,
  ]);

  // + Add Scheme configurator & per-row expanded details state
  const [showAddScheme, setShowAddScheme] = useState(false);
  const [expandedSchemeKey, setExpandedSchemeKey] = useState<string | null>(null);
  const [newPresetKey, setNewPresetKey] = useState('__custom__');
  const [newLabel, setNewLabel] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newMaxAmount, setNewMaxAmount] = useState('5000');
  const [newTkmPct, setNewTkmPct] = useState('50');
  const [newRequiresProof, setNewRequiresProof] = useState(false);
  const [newProofLabel, setNewProofLabel] = useState('');
  const [newAllUnits, setNewAllUnits] = useState(false);
  const [newPinnedToSo, setNewPinnedToSo] = useState(false);

  // Confirm & Apply Everywhere modal state
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [applyEverywhereMonth, setApplyEverywhereMonth] = useState(false);
  const [applyCapsEverywhere, setApplyCapsEverywhere] = useState(false);

  // Pool editor state
  const currentPool = useMemo(
    () => pools.find((p) => p.month_ym === selectedMonth) || null,
    [pools, selectedMonth],
  );
  const [openingInput, setOpeningInput] = useState<string>(
    currentPool ? String(currentPool.opening_balance) : '0',
  );
  const [carryForward, setCarryForward] = useState<boolean>(
    currentPool ? Boolean(currentPool.carry_forward_enabled) : false,
  );
  const [poolNotes, setPoolNotes] = useState<string>(currentPool?.notes || '');

  const monthMatrices = useMemo(
    () => matrices.filter((m) => m.month_ym === selectedMonth && m.active),
    [matrices, selectedMonth],
  );

  const monthLedger = useMemo(
    () => ledgerEntries.filter((e) => e.month_ym === selectedMonth),
    [ledgerEntries, selectedMonth],
  );

  const monthClaims = useMemo(
    () => claimBookings.filter((c) => c.month_ym === selectedMonth && c.tkm_share > 0),
    [claimBookings, selectedMonth],
  );

  const kittySurplusTotal = useMemo(
    () => monthLedger.filter((e) => Number(e.amount) > 0).reduce((s, e) => s + Number(e.amount), 0),
    [monthLedger],
  );
  const kittyDrawTotal = useMemo(
    () => monthLedger.filter((e) => Number(e.amount) < 0).reduce((s, e) => s + Math.abs(Number(e.amount)), 0),
    [monthLedger],
  );
  const openingBal = Number(currentPool?.opening_balance || 0);
  const netKittyPool = openingBal + kittySurplusTotal - kittyDrawTotal;
  const monthTkmClaimTotal = useMemo(
    () => monthLedger.reduce((s, e) => s + Number(e.tkm_share || 0), 0),
    [monthLedger],
  );
  const monthDealerCostTotal = useMemo(
    () =>
      monthLedger.reduce(
        (s, e) => s + Number(e.dealer_scheme_share || 0) + Number(e.subvention_share || 0),
        0,
      ),
    [monthLedger],
  );

  const suffixOptions = useMemo(() => {
    const list = modelSuffixes[model] || [];
    return [
      { value: '', label: 'All Suffixes (Model Default)' },
      ...list.map((s) => ({ value: s, label: s })),
    ];
  }, [model]);

  function handleMonthChange(nextMonth: string) {
    setSelectedMonth(nextMonth);
    const matchedPool = pools.find((p) => p.month_ym === nextMonth) || null;
    setOpeningInput(matchedPool ? String(matchedPool.opening_balance) : '0');
    setCarryForward(matchedPool ? Boolean(matchedPool.carry_forward_enabled) : false);
    setPoolNotes(matchedPool?.notes || '');
  }

  function handleLoadRuleIntoForm(row: SmMonthlyMatrixRow) {
    setModel(row.model);
    setSuffix(row.suffix || '');
    setSoLimit(String(row.so_limit));
    setTlLimit(String(row.tl_limit));
    setSmLimit(String(row.sm_limit));
    setManagementBudget(String(row.management_budget));
    setKittyAllowance(String(row.kitty_allowance));
    setRuleNotes(row.notes || '');
    setSchemeRules(normalizeSchemeRules(row.scheme_rules));
    toast.info(`Loaded ${row.model}${row.suffix ? ` · ${row.suffix}` : ''} into editor`);
  }

  function handleSaveMatrixRule(e: React.FormEvent) {
    e.preventDefault();
    if (isPending) return;
    if (!model.trim()) {
      toast.error('Please select a Toyota Model.');
      return;
    }
    const validSchemes = schemeRules.filter((r) => r.label.trim().length > 0);
    if (validSchemes.length === 0) {
      toast.error('Keep at least one configured scheme before saving.');
      return;
    }
    setConfirmSaveOpen(true);
  }

  function executeConfirmedSave() {
    if (isPending) return;
    const cleanedRules = schemeRules
      .map((r) => ({
        ...r,
        key: sanitizeSchemeKey(r.key || r.label),
        label: r.label.trim(),
        description: (r.description || '').trim(),
        proof_label: r.requires_proof ? (r.proof_label || '').trim() || 'Required Proof' : '',
        dealer_pct: Math.round((100 - r.tkm_pct) * 100) / 100,
      }))
      .filter((r) => r.key && r.label);

    startTransition(async () => {
      const res = await upsertSmSchemeMatrixAction({
        branchId,
        monthYm: selectedMonth,
        model,
        suffix,
        soLimit: Number(soLimit) || 0,
        tlLimit: Number(tlLimit) || 0,
        smLimit: Number(smLimit) || 0,
        managementBudget: Number(managementBudget) || 0,
        kittyAllowance: Number(kittyAllowance) || 0,
        schemeRules: cleanedRules,
        notes: ruleNotes,
        applyEverywhereMonth,
        applyCapsEverywhere: applyEverywhereMonth && applyCapsEverywhere,
        asRole: asParam || 'sm',
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setConfirmSaveOpen(false);
      setApplyEverywhereMonth(false);
      setApplyCapsEverywhere(false);
      toast.success(res.message || 'Scheme matrix rule saved & applied.');
      router.refresh();
    });
  }

  const availableAddPresets = useMemo(() => {
    const existingKeys = new Set(schemeRules.map((r) => r.key));
    return ALL_DISCOUNT_TYPES.filter((t) => !existingKeys.has(t.key));
  }, [schemeRules]);

  function handleSelectPresetForAdd(presetKey: string) {
    setNewPresetKey(presetKey);
    if (presetKey === '__custom__') {
      setNewLabel('');
      setNewDescription('');
      setNewMaxAmount('5000');
      setNewTkmPct('50');
      setNewRequiresProof(false);
      setNewProofLabel('');
      setNewAllUnits(false);
      setNewPinnedToSo(false);
      return;
    }
    const found = ALL_DISCOUNT_TYPES.find((t) => t.key === presetKey);
    if (found) {
      setNewLabel(found.label);
      setNewDescription(found.description || '');
      setNewMaxAmount('10000');
      setNewTkmPct(String(found.defaultTkmPct ?? 50));
      setNewRequiresProof(Boolean(found.requiresProof));
      setNewProofLabel(found.proofLabel || '');
      setNewAllUnits(Boolean(found.autoApplyAllUnits));
      setNewPinnedToSo(false);
    }
  }

  function handleAddSchemeToMatrix() {
    const cleanLabel = newLabel.trim();
    if (!cleanLabel) {
      toast.error('Enter a Scheme Name before adding.');
      return;
    }
    const candidateKey =
      newPresetKey !== '__custom__'
        ? sanitizeSchemeKey(newPresetKey)
        : sanitizeSchemeKey(cleanLabel);
    if (!candidateKey) {
      toast.error('Scheme name must contain letters or numbers.');
      return;
    }
    let finalKey = candidateKey;
    let suffixIdx = 2;
    const existingKeys = new Set(schemeRules.map((r) => r.key));
    while (existingKeys.has(finalKey)) {
      finalKey = `${candidateKey}_${suffixIdx}`;
      suffixIdx += 1;
    }
    const tkmPct = Math.min(100, Math.max(0, Number(newTkmPct) || 0));
    const addedRule: SmSchemeRule = {
      key: finalKey,
      label: cleanLabel.slice(0, 80),
      description: newDescription.trim().slice(0, 200),
      max_amount: Math.max(0, Number(newMaxAmount) || 0),
      tkm_pct: tkmPct,
      dealer_pct: Math.round((100 - tkmPct) * 100) / 100,
      requires_proof: newRequiresProof,
      proof_label: newRequiresProof ? newProofLabel.trim() || `${cleanLabel} Proof` : '',
      auto_apply_all_units: newAllUnits,
      pinned_to_so: newPinnedToSo,
      enabled: true,
    };
    setSchemeRules((prev) => [...prev, addedRule]);
    setShowAddScheme(false);
    setNewPresetKey('__custom__');
    setNewLabel('');
    setNewDescription('');
    toast.success(`Added "${addedRule.label}" — review & click Save & Apply Changes to publish.`);
  }

  const existingTargetRule = useMemo(
    () =>
      monthMatrices.find(
        (m) =>
          m.model.trim().toLowerCase() === model.trim().toLowerCase() &&
          (m.suffix || '').trim().toLowerCase() === suffix.trim().toLowerCase(),
      ) || null,
    [monthMatrices, model, suffix],
  );

  const otherMonthRuleCount = useMemo(
    () =>
      monthMatrices.filter((m) => !existingTargetRule || m.id !== existingTargetRule.id).length,
    [monthMatrices, existingTargetRule],
  );

  const schemeChangeSummary = useMemo(() => {
    const baseline = existingTargetRule
      ? normalizeSchemeRules(existingTargetRule.scheme_rules)
      : [...DEFAULT_MATRIX_SCHEME_RULES];
    const baseMap = new Map(baseline.map((r) => [r.key, r]));
    const currMap = new Map(schemeRules.map((r) => [r.key, r]));
    const added: string[] = [];
    const updated: string[] = [];
    const removed: string[] = [];

    for (const curr of schemeRules) {
      const prev = baseMap.get(curr.key);
      if (!prev) {
        added.push(`${curr.label} (Cap ${inr(curr.max_amount)})`);
      } else {
        const diffs: string[] = [];
        if (prev.label !== curr.label) diffs.push(`name→"${curr.label}"`);
        if (Number(prev.max_amount) !== Number(curr.max_amount)) diffs.push(`cap ${inr(prev.max_amount)}→${inr(curr.max_amount)}`);
        if (Number(prev.tkm_pct) !== Number(curr.tkm_pct)) diffs.push(`TKM ${prev.tkm_pct}%→${curr.tkm_pct}%`);
        if (Boolean(prev.requires_proof) !== Boolean(curr.requires_proof) || prev.proof_label !== curr.proof_label) {
          diffs.push(curr.requires_proof ? `proof:${curr.proof_label || 'Req'}` : 'no proof');
        }
        if (Boolean(prev.auto_apply_all_units) !== Boolean(curr.auto_apply_all_units)) {
          diffs.push(curr.auto_apply_all_units ? 'All Cars' : 'Conditional');
        }
        if (Boolean(prev.pinned_to_so) !== Boolean(curr.pinned_to_so)) {
          diffs.push(curr.pinned_to_so ? 'SO Top Slot' : 'SO + Dropdown');
        }
        if ((prev.enabled !== false) !== (curr.enabled !== false)) {
          diffs.push(curr.enabled !== false ? 'Active' : 'Paused');
        }
        if ((prev.description || '') !== (curr.description || '')) {
          diffs.push('note updated');
        }
        if (diffs.length > 0) {
          updated.push(`${curr.label}: ${diffs.join(', ')}`);
        }
      }
    }
    for (const prev of baseline) {
      if (!currMap.has(prev.key)) {
        removed.push(prev.label);
      }
    }

    const thresholdChanges: string[] = [];
    if (existingTargetRule) {
      if (Number(existingTargetRule.so_limit) !== (Number(soLimit) || 0)) {
        thresholdChanges.push(`SO ${inr(existingTargetRule.so_limit)} → ${inr(Number(soLimit) || 0)}`);
      }
      if (Number(existingTargetRule.tl_limit) !== (Number(tlLimit) || 0)) {
        thresholdChanges.push(`TL ${inr(existingTargetRule.tl_limit)} → ${inr(Number(tlLimit) || 0)}`);
      }
      if (Number(existingTargetRule.sm_limit) !== (Number(smLimit) || 0)) {
        thresholdChanges.push(`SM ${inr(existingTargetRule.sm_limit)} → ${inr(Number(smLimit) || 0)}`);
      }
      if (Number(existingTargetRule.management_budget) !== (Number(managementBudget) || 0)) {
        thresholdChanges.push(`Mgmt ${inr(existingTargetRule.management_budget)} → ${inr(Number(managementBudget) || 0)}`);
      }
      if (Number(existingTargetRule.kitty_allowance) !== (Number(kittyAllowance) || 0)) {
        thresholdChanges.push(`KITTY ${inr(existingTargetRule.kitty_allowance)} → ${inr(Number(kittyAllowance) || 0)}`);
      }
    }
    return { added, updated, removed, thresholdChanges, isNewRule: !existingTargetRule };
  }, [existingTargetRule, schemeRules, soLimit, tlLimit, smLimit, managementBudget, kittyAllowance]);

  function handleDeleteRule(matrixId: string) {
    if (isPending) return;
    startTransition(async () => {
      const res = await deleteSmSchemeMatrixAction({ matrixId, asRole: asParam || 'sm' });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Rule removed.');
      router.refresh();
    });
  }

  function handleCopyPrevMonth() {
    if (isPending) return;
    const from = prevMonthOf(selectedMonth);
    startTransition(async () => {
      const res = await copySmSchemeMatrixMonthAction({
        branchId,
        fromMonth: from,
        toMonth: selectedMonth,
        asRole: asParam || 'sm',
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Copied previous month rules.');
      router.refresh();
    });
  }

  function handleSavePool(e: React.FormEvent) {
    e.preventDefault();
    if (isPending) return;
    startTransition(async () => {
      const res = await upsertSmKittyPoolAction({
        branchId,
        monthYm: selectedMonth,
        openingBalance: Number(openingInput) || 0,
        carryForwardEnabled: carryForward,
        notes: poolNotes,
        asRole: asParam || 'sm',
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'KITTY pool saved.');
      router.refresh();
    });
  }

  function handleUpdateClaimStatus(bookingId: string, status: SmClaimProofStatus) {
    if (isPending) return;
    startTransition(async () => {
      const res = await updateSmClaimProofStatusAction({
        bookingId,
        status,
        asRole: asParam || 'sm',
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Claim status updated.');
      router.refresh();
    });
  }

  function handleExcelPick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isPending) return;
    const fd = new FormData();
    fd.set('file', file);
    fd.set('as_role', asParam || 'sm');
    startTransition(async () => {
      const res = await parseSmSchemeExcelAction(fd);
      if (res.error || !res.rows) {
        toast.error(res.error || 'Could not parse spreadsheet.');
        return;
      }
      setPreviewFilename(res.filename || file.name);
      setPreviewRows(res.rows);
    });
  }

  function handleConfirmExcelImport() {
    if (!previewRows || isPending) return;
    startTransition(async () => {
      const res = await importSmSchemeMatricesAction({
        branchId,
        monthYm: selectedMonth,
        rows: previewRows,
        overwrite: overwriteExisting,
        asRole: asParam || 'sm',
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      setPreviewRows(null);
      setPreviewFilename('');
      toast.success(res.message || 'Schemes auto-populated from Excel.');
      router.refresh();
    });
  }

  return (
    <div className={styles.wrap}>
      {/* Month selector & sub-navigation */}
      <div className={styles.topBar}>
        <div className={styles.monthGroup}>
          <span className={styles.monthLabel}>Circular Month</span>
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => handleMonthChange(e.target.value)}
            className={styles.monthInput}
            aria-label="Select scheme month"
          />
          <button
            type="button"
            disabled={isPending}
            onClick={handleCopyPrevMonth}
            className={styles.ghostBtn}
          >
            Copy {prevMonthOf(selectedMonth)} Rules
          </button>
          <a
            href={`/api/exports/sm-scheme-template?month=${encodeURIComponent(selectedMonth)}&as=${encodeURIComponent(asParam || 'sm')}`}
            className={styles.ghostBtn}
            style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}
          >
            Download Dummy .xlsx
          </a>
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            onChange={handleExcelPick}
            style={{ display: 'none' }}
          />
          <button
            type="button"
            disabled={isPending}
            onClick={() => excelInputRef.current?.click()}
            className={styles.primaryBtn}
          >
            {isPending ? 'Reading...' : 'Upload Excel (.xlsx / .csv)'}
          </button>
        </div>

        <div className={styles.subTabs} role="tablist" aria-label="SM Discount Window Sections">
          <button
            type="button"
            role="tab"
            aria-selected={innerView === 'matrix'}
            onClick={() => setInnerView('matrix')}
            className={`${styles.subTab} ${innerView === 'matrix' ? styles.subTabActive : ''}`}
          >
            1. Model × Suffix Matrix ({monthMatrices.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={innerView === 'kitty'}
            onClick={() => setInnerView('kitty')}
            className={`${styles.subTab} ${innerView === 'kitty' ? styles.subTabActive : ''}`}
          >
            2. KITTY Pool &amp; P&amp;L ({monthLedger.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={innerView === 'claims'}
            onClick={() => setInnerView('claims')}
            className={`${styles.subTab} ${innerView === 'claims' ? styles.subTabActive : ''}`}
          >
            3. Month-End TKM Claims ({monthClaims.length})
          </button>
        </div>
      </div>

      {/* Live KITTY & Settlement KPI Strip */}
      <div className={styles.kpiStrip}>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Opening KITTY Pool</span>
          <span className={styles.kpiVal}>{inr(openingBal)}</span>
          <span className={styles.kpiSub}>
            {carryForward ? 'Carry-forward ON' : 'Monthly reset mode'}
          </span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>+ Saved Below Threshold</span>
          <span className={styles.kpiVal} style={{ color: '#15803d' }}>
            +{inr(kittySurplusTotal)}
          </span>
          <span className={styles.kpiSub}>Deals closed under SM limit</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>− Drawn Over Threshold</span>
          <span className={styles.kpiVal} style={{ color: '#b91c1c' }}>
            {kittyDrawTotal > 0 ? `-${inr(kittyDrawTotal)}` : '₹0'}
          </span>
          <span className={styles.kpiSub}>Extra dealer support / loss</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Net Available KITTY</span>
          <span
            className={styles.kpiVal}
            style={{ color: netKittyPool >= 0 ? '#0f766e' : '#b91c1c' }}
          >
            {inr(netKittyPool)}
          </span>
          <span className={styles.kpiSub}>Nippon discretionary balance</span>
        </div>
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Month-End TKM Claim</span>
          <span className={styles.kpiVal} style={{ color: '#1d4ed8' }}>
            {inr(monthTkmClaimTotal)}
          </span>
          <span className={styles.kpiSub}>Dealer Scheme+Subv: {inr(monthDealerCostTotal)}</span>
        </div>
      </div>

      {/* View 1: Monthly Model x Suffix Matrix */}
      {innerView === 'matrix' && (
        <>
          <form onSubmit={handleSaveMatrixRule} className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h3 className={styles.cardTitle}>Monthly Discount Rule</h3>
                <p className={styles.cardSub}>
                  Set approval limits and scheme caps for a Toyota model.
                </p>
              </div>
              <button type="submit" disabled={isPending} className={styles.primaryBtn}>
                {isPending ? 'Saving...' : 'Save & Apply Changes ✓'}
              </button>
            </div>

            <div className={styles.formGrid}>
              <div className={styles.field}>
                <span>Model *</span>
                <InHouseSelect
                  name="sm_matrix_model"
                  label="Model"
                  size="sm"
                  value={model}
                  onChange={(val) => {
                    setModel(val);
                    setSuffix('');
                  }}
                  options={toyotaModels.map((m) => ({ value: m, label: m }))}
                />
              </div>

              <div className={styles.field}>
                <span>Suffix</span>
                <InHouseSelect
                  name="sm_matrix_suffix"
                  label="Suffix"
                  size="sm"
                  value={suffix}
                  onChange={(val) => setSuffix(val)}
                  options={suffixOptions}
                />
              </div>
            </div>

            <div className={styles.limitsRow}>
              <div className={styles.limitsGroup}>
                <span className={styles.limitsGroupTitle}>Approval Limits (SO → TL → SM)</span>
                <div className={styles.limitsInputs3}>
                  <label className={styles.field}>
                    <span>SO Limit</span>
                    <div className={styles.currencyWrap}>
                      <span className={styles.currencySign}>₹</span>
                      <input
                        type="number"
                        min="0"
                        step="500"
                        aria-label="SO Threshold (Rs.)"
                        className={styles.currencyInput}
                        value={soLimit}
                        onChange={(e) => setSoLimit(e.target.value)}
                      />
                    </div>
                  </label>
                  <label className={styles.field}>
                    <span>TL Limit</span>
                    <div className={styles.currencyWrap}>
                      <span className={styles.currencySign}>₹</span>
                      <input
                        type="number"
                        min="0"
                        step="500"
                        aria-label="TL Threshold (Rs.)"
                        className={styles.currencyInput}
                        value={tlLimit}
                        onChange={(e) => setTlLimit(e.target.value)}
                      />
                    </div>
                  </label>
                  <label className={styles.field}>
                    <span>SM Limit</span>
                    <div className={styles.currencyWrap}>
                      <span className={styles.currencySign}>₹</span>
                      <input
                        type="number"
                        min="0"
                        step="500"
                        aria-label="SM Threshold (Rs.)"
                        className={styles.currencyInput}
                        value={smLimit}
                        onChange={(e) => setSmLimit(e.target.value)}
                      />
                    </div>
                  </label>
                </div>
              </div>

              <div className={`${styles.limitsGroup} ${styles.limitsGroupDivider}`}>
                <span className={styles.limitsGroupTitle}>Dealership Budget &amp; KITTY</span>
                <div className={styles.limitsInputs2}>
                  <label className={styles.field}>
                    <span>Mgmt Budget</span>
                    <div className={styles.currencyWrap}>
                      <span className={styles.currencySign}>₹</span>
                      <input
                        type="number"
                        min="0"
                        step="500"
                        aria-label="Management Budget (Rs.)"
                        className={styles.currencyInput}
                        value={managementBudget}
                        onChange={(e) => setManagementBudget(e.target.value)}
                      />
                    </div>
                  </label>
                  <label className={styles.field}>
                    <span>KITTY / Car</span>
                    <div className={styles.currencyWrap}>
                      <span className={styles.currencySign}>₹</span>
                      <input
                        type="number"
                        min="0"
                        step="500"
                        aria-label="KITTY Allowance / Car (Rs.)"
                        className={styles.currencyInput}
                        value={kittyAllowance}
                        onChange={(e) => setKittyAllowance(e.target.value)}
                      />
                    </div>
                  </label>
                </div>
              </div>
            </div>

            {/* Clean Scheme Section Header + Add Scheme */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', paddingTop: '4px' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a' }}>Scheme Breakdown</span>
                <span style={{ fontSize: '12px', color: '#64748b' }}>
                  {schemeRules.filter((r) => r.enabled !== false).length} active · Combined cap{' '}
                  {inr(schemeRules.filter((r) => r.enabled !== false).reduce((s, r) => s + Number(r.max_amount || 0), 0))}
                </span>
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setSchemeRules([...DEFAULT_MATRIX_SCHEME_RULES]);
                    setExpandedSchemeKey(null);
                    toast.info('Loaded default 7 Toyota schemes (save to apply).');
                  }}
                  style={{
                    border: 0,
                    background: 'transparent',
                    fontSize: '12px',
                    fontWeight: 600,
                    color: '#64748b',
                    cursor: 'pointer',
                    padding: '4px 6px',
                  }}
                >
                  Reset defaults
                </button>
                <button
                  type="button"
                  className={styles.addSchemeBtn}
                  onClick={() => setShowAddScheme((prev) => !prev)}
                >
                  <span style={{ fontSize: '15px', lineHeight: 1 }}>{showAddScheme ? '−' : '+'}</span>
                  <span>{showAddScheme ? 'Close' : 'Add Scheme'}</span>
                </button>
              </div>
            </div>

            {showAddScheme && (
              <div className={styles.addSchemeDrawer}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <div>
                    <strong style={{ fontSize: '13.5px', color: '#0f172a' }}>+ Add Configurable Scheme</strong>
                    <div style={{ fontSize: '11.5px', color: '#475569' }}>
                      Pick from dealership catalog or create any custom scheme with its own cap, split, proof doc &amp; SO placement.
                    </div>
                  </div>
                </div>

                <div className={styles.addSchemeGrid}>
                  <div className={styles.field}>
                    <span>Pick Catalog or Custom</span>
                    <InHouseSelect
                      name="add_scheme_preset"
                      label="Scheme Template"
                      size="sm"
                      value={newPresetKey}
                      onChange={handleSelectPresetForAdd}
                      options={[
                        { value: '__custom__', label: '+ Brand New Custom Scheme' },
                        ...availableAddPresets.map((p) => ({ value: p.key, label: p.label })),
                      ]}
                    />
                  </div>
                  <div className={styles.field}>
                    <span>Scheme Name *</span>
                    <input
                      aria-label="New Scheme Name"
                      className={styles.input}
                      placeholder="e.g. Doctor / CA Bonus"
                      value={newLabel}
                      onChange={(e) => setNewLabel(e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <span>Max Cap (Rs. / Car)</span>
                    <input
                      type="number"
                      min="0"
                      step="500"
                      aria-label="New Scheme Max Cap"
                      className={styles.input}
                      value={newMaxAmount}
                      onChange={(e) => setNewMaxAmount(e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <span>TKM Share % (Nippon = {Math.max(0, 100 - Math.min(100, Number(newTkmPct) || 0))}%)</span>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="5"
                      aria-label="New Scheme TKM Share Percentage"
                      className={styles.input}
                      value={newTkmPct}
                      onChange={(e) => setNewTkmPct(e.target.value)}
                    />
                  </div>
                </div>

                <div className={styles.addSchemeGrid}>
                  <div className={styles.field} style={{ gridColumn: 'span 2' }}>
                    <span>Eligibility / Condition Note (Visible to SO &amp; TL)</span>
                    <input
                      aria-label="New Scheme Eligibility Note"
                      className={styles.input}
                      placeholder="e.g. Valid for Govt doctors / CA firms with ID proof"
                      value={newDescription}
                      onChange={(e) => setNewDescription(e.target.value)}
                    />
                  </div>

                  <div className={styles.field}>
                    <span>Customer Proof</span>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', minHeight: '38px' }}>
                      <button
                        type="button"
                        onClick={() => setNewRequiresProof((v) => !v)}
                        className={`${styles.toggleSwitch} ${newRequiresProof ? styles.toggleSwitchAmber : ''}`}
                      >
                        {newRequiresProof ? '✓ Proof Required' : 'No Proof'}
                      </button>
                      {newRequiresProof && (
                        <input
                          aria-label="New Scheme Proof Document"
                          className={styles.input}
                          style={{ height: '32px', minHeight: '32px', fontSize: '12px' }}
                          placeholder="Doc name (e.g. ID Card)"
                          value={newProofLabel}
                          onChange={(e) => setNewProofLabel(e.target.value)}
                        />
                      )}
                    </div>
                  </div>

                  <div className={styles.field}>
                    <span>Scope &amp; SO Box Placement</span>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', minHeight: '38px' }}>
                      <button
                        type="button"
                        onClick={() => setNewAllUnits((v) => !v)}
                        className={`${styles.toggleSwitch} ${newAllUnits ? styles.toggleSwitchOn : ''}`}
                      >
                        {newAllUnits ? 'All Cars' : 'Conditional'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewPinnedToSo((v) => !v)}
                        className={`${styles.toggleSwitch} ${newPinnedToSo ? styles.toggleSwitchBlue : ''}`}
                      >
                        {newPinnedToSo ? 'SO Top Slot' : '+ Dropdown'}
                      </button>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                  <button
                    type="button"
                    className={styles.ghostBtn}
                    onClick={() => setShowAddScheme(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={handleAddSchemeToMatrix}
                  >
                    + Add to Matrix
                  </button>
                </div>
              </div>
            )}

            <div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: '10px' }}>
              <table className={styles.schemesTable}>
                <thead>
                  <tr>
                    <th>Scheme</th>
                    <th style={{ width: '130px' }}>Max Cap (Rs.)</th>
                    <th style={{ width: '105px' }}>TKM %</th>
                    <th style={{ width: '90px' }}>Nippon %</th>
                    <th style={{ width: '175px' }}>Customer Proof</th>
                    <th style={{ width: '138px' }}>Applies To</th>
                    <th style={{ width: '76px', textAlign: 'right' }}>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {schemeRules.map((rule, rIdx) => {
                    const isEnabled = rule.enabled !== false;
                    const isPinned = Boolean(rule.pinned_to_so);
                    const isExpanded = expandedSchemeKey === rule.key;
                    const isDefaultRule = DEFAULT_MATRIX_SCHEME_RULES.some((d) => d.key === rule.key);
                    return [
                      <tr
                        key={rule.key}
                        style={{
                          opacity: isEnabled ? 1 : 0.55,
                          background: isExpanded ? '#f8fafc' : '#ffffff',
                        }}
                      >
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: '13px', color: '#0f172a' }}>{rule.label}</strong>
                            {!isEnabled && <span className={styles.pillGray}>Paused</span>}
                            {!isDefaultRule && <span className={styles.pillBlue}>Custom</span>}
                            {rule.description && (
                              <span style={{ fontSize: '11px', color: '#64748b' }}>· {rule.description}</span>
                            )}
                          </div>
                        </td>
                        <td>
                          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                            <span style={{ position: 'absolute', left: '9px', fontSize: '11.5px', fontWeight: 600, color: '#64748b', pointerEvents: 'none' }}>
                              ₹
                            </span>
                            <input
                              type="number"
                              min="0"
                              step="500"
                              aria-label={`Max Cap for ${rule.label}`}
                              className={styles.input}
                              style={{ height: '31px', paddingLeft: '22px', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}
                              value={rule.max_amount}
                              onChange={(e) => {
                                const next = [...schemeRules];
                                next[rIdx] = { ...next[rIdx], max_amount: Math.max(0, Number(e.target.value) || 0) };
                                setSchemeRules(next);
                              }}
                            />
                          </div>
                        </td>
                        <td>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="5"
                            aria-label={`TKM Share percentage for ${rule.label}`}
                            className={styles.input}
                            style={{ height: '31px', fontWeight: 650 }}
                            value={rule.tkm_pct}
                            onChange={(e) => {
                              const tkm = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                              const next = [...schemeRules];
                              next[rIdx] = { ...next[rIdx], tkm_pct: tkm, dealer_pct: 100 - tkm };
                              setSchemeRules(next);
                            }}
                          />
                        </td>
                        <td style={{ fontWeight: 700, color: '#0f172a', fontVariantNumeric: 'tabular-nums' }}>
                          {100 - rule.tkm_pct}%
                        </td>
                        <td>
                          <button
                            type="button"
                            aria-label={`Toggle proof required for ${rule.label}`}
                            onClick={() => {
                              const checked = !rule.requires_proof;
                              const next = [...schemeRules];
                              next[rIdx] = {
                                ...next[rIdx],
                                requires_proof: checked,
                                proof_label: checked ? next[rIdx].proof_label || 'Old RC Book' : '',
                              };
                              setSchemeRules(next);
                            }}
                            className={`${styles.toggleSwitch} ${rule.requires_proof ? styles.toggleSwitchAmber : ''}`}
                          >
                            {rule.requires_proof ? `✓ ${rule.proof_label || 'Proof Required'}` : 'No Proof'}
                          </button>
                        </td>
                        <td>
                          <button
                            type="button"
                            aria-label={`Toggle unit scope for ${rule.label}`}
                            onClick={() => {
                              const next = [...schemeRules];
                              next[rIdx] = { ...next[rIdx], auto_apply_all_units: !rule.auto_apply_all_units };
                              setSchemeRules(next);
                            }}
                            className={`${styles.toggleSwitch} ${rule.auto_apply_all_units ? styles.toggleSwitchOn : ''}`}
                          >
                            {rule.auto_apply_all_units ? 'All Cars' : 'Conditional'}
                          </button>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            aria-label={`Configure details for ${rule.label}`}
                            onClick={() => setExpandedSchemeKey(isExpanded ? null : rule.key)}
                            className={styles.ghostBtn}
                            style={{ height: '27px', padding: '0 9px', fontSize: '11.5px' }}
                          >
                            {isExpanded ? 'Done' : 'Edit'}
                          </button>
                        </td>
                      </tr>,
                      isExpanded ? (
                        <tr key={`${rule.key}-edit`} style={{ background: '#f8fafc' }}>
                          <td colSpan={7} style={{ padding: '10px 14px', borderBottom: '1px solid #e2e8f0' }}>
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                                gap: '10px',
                                alignItems: 'end',
                              }}
                            >
                              <label className={styles.field}>
                                <span>Scheme Name</span>
                                <input
                                  type="text"
                                  aria-label={`Scheme name for row ${rIdx + 1}`}
                                  className={styles.input}
                                  style={{ height: '31px' }}
                                  value={rule.label}
                                  onChange={(e) => {
                                    const next = [...schemeRules];
                                    next[rIdx] = { ...next[rIdx], label: e.target.value };
                                    setSchemeRules(next);
                                  }}
                                />
                              </label>
                              <label className={styles.field}>
                                <span>Proof Document Name</span>
                                <input
                                  type="text"
                                  aria-label={`Proof document label for ${rule.label}`}
                                  className={styles.input}
                                  style={{ height: '31px' }}
                                  disabled={!rule.requires_proof}
                                  placeholder={rule.requires_proof ? 'e.g. Old RC Book' : 'Enable Proof to set doc'}
                                  value={rule.proof_label}
                                  onChange={(e) => {
                                    const next = [...schemeRules];
                                    next[rIdx] = { ...next[rIdx], proof_label: e.target.value };
                                    setSchemeRules(next);
                                  }}
                                />
                              </label>
                              <label className={styles.field} style={{ gridColumn: 'span 2' }}>
                                <span>Condition / Eligibility Note (Shown to SO &amp; TL)</span>
                                <input
                                  type="text"
                                  aria-label={`Eligibility note for ${rule.label}`}
                                  className={styles.input}
                                  style={{ height: '31px' }}
                                  placeholder="e.g. Requires matching RC surname or employer ID"
                                  value={rule.description || ''}
                                  onChange={(e) => {
                                    const next = [...schemeRules];
                                    next[rIdx] = { ...next[rIdx], description: e.target.value };
                                    setSchemeRules(next);
                                  }}
                                />
                              </label>
                            </div>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '10px',
                                flexWrap: 'wrap',
                                marginTop: '10px',
                              }}
                            >
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = [...schemeRules];
                                    next[rIdx] = { ...next[rIdx], pinned_to_so: !isPinned };
                                    setSchemeRules(next);
                                  }}
                                  className={`${styles.toggleSwitch} ${isPinned ? styles.toggleSwitchBlue : ''}`}
                                >
                                  {isPinned ? '★ Shown in SO Top Box' : 'Shown in SO + Dropdown'}
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Toggle ${rule.label} active`}
                                  onClick={() => {
                                    const next = [...schemeRules];
                                    next[rIdx] = { ...next[rIdx], enabled: !isEnabled };
                                    setSchemeRules(next);
                                  }}
                                  className={`${styles.toggleSwitch} ${isEnabled ? styles.toggleSwitchOn : ''}`}
                                >
                                  {isEnabled ? 'Status: Active' : 'Status: Paused'}
                                </button>
                              </div>
                              <button
                                type="button"
                                disabled={schemeRules.length <= 1}
                                onClick={() => {
                                  setSchemeRules((prev) => prev.filter((_, idx) => idx !== rIdx));
                                  setExpandedSchemeKey(null);
                                }}
                                className={styles.dangerBtn}
                              >
                                Remove Scheme
                              </button>
                            </div>
                          </td>
                        </tr>
                      ) : null,
                    ];
                  })}
                </tbody>
              </table>
            </div>
          </form>

          {/* Active Rules Table for Selected Month */}
          <div className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h3 className={styles.cardTitle}>Active {selectedMonth} Model × Suffix Rules</h3>
                <p className={styles.cardSub}>
                  Click Edit to load a row back into the editor. Matched automatically during SM Discount Approval.
                </p>
              </div>
            </div>

            {monthMatrices.length === 0 ? (
              <div style={{ fontSize: '13px', color: '#64748b', padding: '8px 0' }}>
                No rules configured for <strong>{selectedMonth}</strong> yet. Use the form above or copy from{' '}
                <strong>{prevMonthOf(selectedMonth)}</strong>.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className={styles.schemesTable}>
                  <thead>
                    <tr>
                      <th>Model &amp; Suffix</th>
                      <th>SO / TL / SM Thresholds</th>
                      <th>Budget / KITTY Allow.</th>
                      <th>Schemes Summary</th>
                      <th style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthMatrices.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <strong>{row.model}</strong>
                          <div style={{ fontSize: '11.5px', color: '#64748b' }}>
                            {row.suffix || 'All Suffixes (Default)'}
                          </div>
                        </td>
                        <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                          SO {inr(row.so_limit)} · TL {inr(row.tl_limit)} · <strong>SM {inr(row.sm_limit)}</strong>
                        </td>
                        <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                          Mgmt {inr(row.management_budget)} · KITTY {inr(row.kitty_allowance)}
                        </td>
                        <td style={{ fontSize: '11.5px', color: '#334155' }}>
                          {normalizeSchemeRules(row.scheme_rules)
                            .filter((r) => r.max_amount > 0)
                            .map((r) => `${r.label} (${r.tkm_pct}/${r.dealer_pct})`)
                            .join(' · ') || 'Custom'}
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'inline-flex', gap: '6px' }}>
                            <button
                              type="button"
                              className={styles.ghostBtn}
                              onClick={() => handleLoadRuleIntoForm(row)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={isPending}
                              className={styles.dangerBtn}
                              onClick={() => handleDeleteRule(row.id)}
                            >
                              Remove
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* View 2: KITTY Pool Settings & Deal P&L Ledger */}
      {innerView === 'kitty' && (
        <>
          <form onSubmit={handleSavePool} className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h3 className={styles.cardTitle}>Monthly KITTY Pool Settings ({selectedMonth})</h3>
                <p className={styles.cardSub}>
                  Opening KITTY pool + surplus from deals closed below threshold − over-threshold draws.
                </p>
              </div>
              <button type="submit" disabled={isPending} className={styles.primaryBtn}>
                {isPending ? 'Saving...' : 'Save Pool Settings'}
              </button>
            </div>
            <div className={styles.formGrid}>
              <label className={styles.field}>
                <span>Opening KITTY Pool (Rs.)</span>
                <input
                  type="number"
                  step="500"
                  className={styles.input}
                  value={openingInput}
                  onChange={(e) => setOpeningInput(e.target.value)}
                />
              </label>
                <label className={styles.field} style={{ justifyContent: 'center' }}>
                <span>Carry Forward Unconfirmed Mode</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', height: '35px' }}>
                  <input
                    type="checkbox"
                    className={styles.compactCheckbox}
                    checked={carryForward}
                    onChange={(e) => setCarryForward(e.target.checked)}
                  />
                  <span style={{ fontSize: '12.5px', fontWeight: 600 }}>
                    {carryForward ? 'Carry forward to next month' : 'Monthly reset (default)'}
                  </span>
                </div>
              </label>
              <label className={styles.field} style={{ gridColumn: 'span 2' }}>
                <span>Pool Remarks</span>
                <input
                  className={styles.input}
                  value={poolNotes}
                  onChange={(e) => setPoolNotes(e.target.value)}
                  placeholder="Optional note from Management / SM review"
                />
              </label>
            </div>
          </form>

          <div className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h3 className={styles.cardTitle}>KITTY Profit / Loss Ledger ({selectedMonth})</h3>
                <p className={styles.cardSub}>
                  Surplus (+added to KITTY) balances against extra discounts (−drawn / loss) across customers.
                </p>
              </div>
            </div>

            {monthLedger.length === 0 ? (
              <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>
                No SM discount approvals recorded in {selectedMonth} yet.
              </p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className={styles.schemesTable}>
                  <thead>
                    <tr>
                      <th>Order &amp; Customer</th>
                      <th>Model / Suffix</th>
                      <th>Threshold</th>
                      <th>Approved Disc.</th>
                      <th>TKM Share</th>
                      <th>Dealer (Scheme+Subv)</th>
                      <th>KITTY Impact</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthLedger.map((entry) => {
                      const amt = Number(entry.amount || 0);
                      return (
                        <tr key={entry.id}>
                          <td>
                            <strong>#{entry.order_number || entry.booking_id?.slice(0, 8)}</strong>
                            <div style={{ fontSize: '11.5px', color: '#64748b' }}>
                              {entry.customer_name || 'Customer'}
                            </div>
                          </td>
                          <td>
                            {entry.model || '—'}
                            <div style={{ fontSize: '11.5px', color: '#64748b' }}>
                              {entry.suffix || '—'}
                            </div>
                          </td>
                          <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {inr(entry.threshold_limit)}
                          </td>
                          <td style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                            {inr(entry.approved_discount)}
                          </td>
                          <td style={{ color: '#1d4ed8', fontWeight: 650, fontVariantNumeric: 'tabular-nums' }}>
                            {inr(entry.tkm_share)}
                          </td>
                          <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {inr(Number(entry.dealer_scheme_share || 0) + Number(entry.subvention_share || 0))}
                          </td>
                          <td>
                            <span className={amt >= 0 ? styles.pillGreen : styles.pillRed}>
                              {amt >= 0 ? `+${inr(amt)} to KITTY` : `${inr(amt)} Drawn`}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* View 3: Month-End TKM Claims & Proof Readiness */}
      {innerView === 'claims' && (
        <div className={styles.card}>
          <div className={styles.cardHead}>
            <div>
              <h3 className={styles.cardTitle}>Month-End TKM Claims &amp; Proof Tracker ({selectedMonth})</h3>
              <p className={styles.cardSub}>
                NTL requires no customer proof; Exchange &amp; Loyalty require submitting the Old RC Book for month-end TKM claim.
              </p>
            </div>
          </div>

          {monthClaims.length === 0 ? (
            <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>
              No TKM-reclaimable deals approved in {selectedMonth} yet.
            </p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className={styles.schemesTable}>
                <thead>
                  <tr>
                    <th>Order &amp; Customer</th>
                    <th>Schemes</th>
                    <th>TKM Claimable</th>
                    <th>Authority Tier</th>
                    <th>Proof Status (Old RC Book / Claim)</th>
                  </tr>
                </thead>
                <tbody>
                  {monthClaims.map((row) => {
                    const tierMeta = row.authority_tier
                      ? AUTHORITY_TIER_META[row.authority_tier as SmAuthorityTier]
                      : null;
                    const proofMeta = CLAIM_PROOF_STATUS_META[row.claim_proof_status];
                    return (
                      <tr key={row.booking_id}>
                        <td>
                          <strong>#{row.order_id}</strong>
                          <div style={{ fontSize: '11.5px', color: '#64748b' }}>
                            {row.customer_name} · {[row.model, row.suffix].filter(Boolean).join(' ')}
                          </div>
                        </td>
                        <td style={{ fontSize: '12px', color: '#334155' }}>
                          {row.schemes_summary || '—'}
                        </td>
                        <td style={{ fontWeight: 700, color: '#1d4ed8', fontVariantNumeric: 'tabular-nums' }}>
                          {inr(row.tkm_share)}
                        </td>
                        <td>
                          {tierMeta ? (
                            <span
                              className={
                                tierMeta.tone === 'green'
                                  ? styles.pillGreen
                                  : tierMeta.tone === 'blue'
                                  ? styles.pillBlue
                                  : tierMeta.tone === 'amber'
                                  ? styles.pillAmber
                                  : styles.pillRed
                              }
                            >
                              {tierMeta.label}
                            </span>
                          ) : (
                            <span className={styles.pillGray}>Standard</span>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span
                              className={
                                proofMeta.tone === 'green'
                                  ? styles.pillGreen
                                  : proofMeta.tone === 'amber'
                                  ? styles.pillAmber
                                  : proofMeta.tone === 'blue'
                                  ? styles.pillBlue
                                  : styles.pillGray
                              }
                            >
                              {proofMeta.label}
                            </span>
                            {row.claim_proof_status !== 'not_required' && (
                              <select
                                aria-label={`Update proof status for ${row.order_id}`}
                                className={styles.input}
                                style={{ height: '28px', width: '165px', fontSize: '11.5px' }}
                                disabled={isPending}
                                value={row.claim_proof_status}
                                onChange={(e) =>
                                  handleUpdateClaimStatus(
                                    row.booking_id,
                                    e.target.value as SmClaimProofStatus,
                                  )
                                }
                              >
                                <option value="pending_proof">Old RC Book Pending</option>
                                <option value="proof_ready">Proof Ready</option>
                                <option value="submitted">Claimed at Month-End</option>
                              </select>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {confirmSaveOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm and Apply Scheme Changes Everywhere"
            onClick={() => !isPending && setConfirmSaveOpen(false)}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.58)',
              backdropFilter: 'blur(3px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '18px',
              zIndex: 1120,
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: '660px',
                maxHeight: '90vh',
                display: 'flex',
                flexDirection: 'column',
                background: '#ffffff',
                borderRadius: '14px',
                border: '1px solid #cbd5e1',
                boxShadow: '0 24px 60px rgba(15, 23, 42, 0.3)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  padding: '16px 20px',
                  background: 'linear-gradient(135deg, #f0fdfa 0%, #f8fafc 100%)',
                  borderBottom: '1px solid #e2e8f0',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '12px',
                }}
              >
                <div>
                  <span className={styles.pillAmber}>Confirm &amp; Apply Across Pipeline</span>
                  <h3 style={{ margin: '6px 0 2px', fontSize: '16.5px', fontWeight: 750, color: '#0f172a' }}>
                    Publish {selectedMonth} Schemes — {model} ({suffix || 'All Suffixes'})
                  </h3>
                  <p style={{ margin: 0, fontSize: '12px', color: '#475569' }}>
                    SO ≤ {inr(Number(soLimit) || 0)} · TL ≤ {inr(Number(tlLimit) || 0)} · SM ≤ {inr(Number(smLimit) || 0)} · Mgmt Budget {inr(Number(managementBudget) || 0)} · KITTY {inr(Number(kittyAllowance) || 0)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isPending}
                  className={styles.ghostBtn}
                  onClick={() => setConfirmSaveOpen(false)}
                >
                  Close
                </button>
              </div>

              <div style={{ padding: '16px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {/* Summary of Changes */}
                <div style={{ padding: '12px 14px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f8fafc' }}>
                  <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '8px' }}>
                    {schemeChangeSummary.isNewRule ? 'New Circular Rule Summary' : 'Changes Detected in This Save'}
                  </div>
                  {schemeChangeSummary.added.length === 0 &&
                  schemeChangeSummary.updated.length === 0 &&
                  schemeChangeSummary.removed.length === 0 &&
                  schemeChangeSummary.thresholdChanges.length === 0 ? (
                    <div style={{ fontSize: '12.5px', color: '#475569' }}>
                      All {schemeRules.filter((r) => r.enabled !== false).length} active schemes &amp; thresholds will be published for <strong>{model}</strong>.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px' }}>
                      {schemeChangeSummary.thresholdChanges.map((item) => (
                        <div key={item} style={{ color: '#1e40af', fontWeight: 600 }}>• Threshold: {item}</div>
                      ))}
                      {schemeChangeSummary.added.map((item) => (
                        <div key={item} style={{ color: '#15803d', fontWeight: 700 }}>+ Added Scheme: {item}</div>
                      ))}
                      {schemeChangeSummary.updated.map((item) => (
                        <div key={item} style={{ color: '#92400e', fontWeight: 600 }}>~ Updated: {item}</div>
                      ))}
                      {schemeChangeSummary.removed.map((item) => (
                        <div key={item} style={{ color: '#b91c1c', fontWeight: 600 }}>− Removed: {item}</div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Applies Everywhere Blast Radius Notice */}
                <div style={{ padding: '12px 14px', borderRadius: '10px', border: '1px solid #99f6e4', background: '#f0fdfa' }}>
                  <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#0f766e', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '6px' }}>
                    Applied Everywhere Immediately After Confirming
                  </div>
                  <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '12.5px', color: '#134e4a', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <li><strong>SO Intake &amp; Registration Stage 2:</strong> Custom scheme names, quick slots, dropdown options, caps &amp; proof hints update live.</li>
                    <li><strong>Team Leader Review:</strong> Updated SO / TL ceilings and scheme proof badges apply immediately on open files.</li>
                    <li><strong>SM Approval &amp; TKM Claims:</strong> Auto-Split (TKM % vs Nippon %), KITTY ledger &amp; Old RC proof tracking follow these rules.</li>
                    <li><strong>Historical Approved Files Protected:</strong> Already-approved deals stay locked on their original snapshot.</li>
                  </ul>
                </div>

                {/* Optional Month-Wide Sync Choice */}
                {otherMonthRuleCount > 0 && (
                  <div style={{ padding: '12px 14px', borderRadius: '10px', border: '1px solid #fde68a', background: '#fffbeb', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <label className={styles.compactCheckLabel}>
                      <input
                        type="checkbox"
                        className={styles.compactCheckbox}
                        checked={applyEverywhereMonth}
                        onChange={(e) => setApplyEverywhereMonth(e.target.checked)}
                      />
                      <span>
                        Also apply this scheme list, TKM % split, proof rules &amp; SO slots across all{' '}
                        <strong>{otherMonthRuleCount}</strong> other Model × Suffix rules in <strong>{selectedMonth}</strong>
                      </span>
                    </label>
                    {applyEverywhereMonth && (
                      <label className={styles.compactCheckLabel} style={{ paddingLeft: '24px', fontSize: '12px', color: '#78350f' }}>
                        <input
                          type="checkbox"
                          className={styles.compactCheckbox}
                          checked={applyCapsEverywhere}
                          onChange={(e) => setApplyCapsEverywhere(e.target.checked)}
                        />
                        <span>
                          Also overwrite existing Rs. Max Cap values across other models (unchecked = preserves each model&apos;s own Rs. caps)
                        </span>
                      </label>
                    )}
                  </div>
                )}
              </div>

              <div
                style={{
                  padding: '12px 20px',
                  borderTop: '1px solid #e2e8f0',
                  background: '#f8fafc',
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '10px',
                }}
              >
                <button
                  type="button"
                  disabled={isPending}
                  className={styles.ghostBtn}
                  onClick={() => setConfirmSaveOpen(false)}
                >
                  Back to Editing
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  className={styles.primaryBtn}
                  onClick={executeConfirmedSave}
                >
                  {isPending
                    ? 'Applying Everywhere...'
                    : applyEverywhereMonth
                    ? `Confirm & Apply to All ${otherMonthRuleCount + 1} Rules ✓`
                    : 'Confirm & Apply Everywhere ✓'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {previewRows &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Preview Monthly Excel Import"
            onClick={() => setPreviewRows(null)}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.55)',
              backdropFilter: 'blur(3px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '18px',
              zIndex: 1100,
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: '920px',
                maxHeight: '86vh',
                display: 'flex',
                flexDirection: 'column',
                background: '#ffffff',
                borderRadius: '14px',
                border: '1px solid #cbd5e1',
                boxShadow: '0 24px 60px rgba(15, 23, 42, 0.28)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  padding: '14px 18px',
                  background: '#f8fafc',
                  borderBottom: '1px solid #e2e8f0',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontSize: '11px', fontWeight: 800, color: '#0f766e', textTransform: 'uppercase' }}>
                    Excel Auto-Populate Preview · {selectedMonth}
                  </div>
                  <h3 style={{ margin: '2px 0 0', fontSize: '16px', fontWeight: 700, color: '#0f172a' }}>
                    {previewFilename} ({previewRows.length} Model × Suffix row{previewRows.length === 1 ? '' : 's'})
                  </h3>
                </div>
                <button type="button" className={styles.ghostBtn} onClick={() => setPreviewRows(null)}>
                  Cancel
                </button>
              </div>

              <div
                style={{
                  padding: '10px 18px',
                  background: '#ffffff',
                  borderBottom: '1px solid #f1f5f9',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap',
                  fontSize: '12.5px',
                }}
              >
                <label className={styles.compactCheckLabel}>
                  <input
                    type="checkbox"
                    className={styles.compactCheckbox}
                    checked={overwriteExisting}
                    onChange={(e) => setOverwriteExisting(e.target.checked)}
                  />
                  <span>
                    Update existing {selectedMonth} Model × Suffix rules going forward (historical approvals stay locked)
                  </span>
                </label>
              </div>

              <div style={{ overflowY: 'auto', padding: '12px 18px' }}>
                <table className={styles.schemesTable}>
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Model &amp; Suffix</th>
                      <th>Action</th>
                      <th>SO / TL / SM Limits</th>
                      <th>KITTY Allow.</th>
                      <th>Parsed Schemes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((row) => {
                      const alreadyExists = monthMatrices.some(
                        (m) =>
                          m.model.trim().toLowerCase() === row.model.toLowerCase() &&
                          (m.suffix || '').trim().toLowerCase() === row.suffix.toLowerCase(),
                      );
                      return (
                        <tr key={`${row.rowNumber}-${row.model}-${row.suffix}`}>
                          <td>{row.rowNumber}</td>
                          <td>
                            <strong>{row.model}</strong>
                            <div style={{ fontSize: '11.5px', color: '#64748b' }}>
                              {row.suffix || 'All Suffixes (Default)'}
                            </div>
                            {row.warning && (
                              <div style={{ fontSize: '11px', color: '#b45309', fontWeight: 600 }}>
                                {row.warning}
                              </div>
                            )}
                          </td>
                          <td>
                            <span
                              className={
                                alreadyExists
                                  ? overwriteExisting
                                    ? styles.pillAmber
                                    : styles.pillGray
                                  : styles.pillGreen
                              }
                            >
                              {alreadyExists
                                ? overwriteExisting
                                  ? 'Updates Existing'
                                  : 'Skip (Exists)'
                                : 'New Rule'}
                            </span>
                          </td>
                          <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {inr(row.soLimit)} / {inr(row.tlLimit)} / <strong>{inr(row.smLimit)}</strong>
                          </td>
                          <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {inr(row.kittyAllowance)}
                          </td>
                          <td style={{ fontSize: '11.5px', color: '#334155' }}>
                            {row.schemeRules
                              .filter((s) => s.max_amount > 0)
                              .map((s) => `${s.label}: ${inr(s.max_amount)}`)
                              .join(' · ') || 'Limits Only'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div
                style={{
                  padding: '12px 18px',
                  borderTop: '1px solid #e2e8f0',
                  background: '#f8fafc',
                  display: 'flex',
                  justifyContent: 'flex-end',
                  gap: '10px',
                }}
              >
                <button type="button" className={styles.ghostBtn} onClick={() => setPreviewRows(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  className={styles.primaryBtn}
                  onClick={handleConfirmExcelImport}
                >
                  {isPending
                    ? 'Importing...'
                    : `Confirm & Auto-Populate ${selectedMonth} (${previewRows.length}) ✓`}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
