'use client';

import { useMemo, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { Icon } from '@/components/workspace/icon';
import { SmExpandableQueue, type SmQueueItem } from './sm-expandable-queue';
import {
  SmSchemesKittyWindow,
  type SmClaimBookingSummary,
} from './sm-schemes-kitty-window';
import {
  SmTempRegistrationsPanel,
  type SmCompletedTempRegistrationItem,
} from './sm-temp-registrations-panel';
import {
  SmGatePassPanel,
  type SmGatePassItem,
} from './sm-gate-pass-panel';
import type {
  SmKittyLedgerEntryRow,
  SmKittyMonthlyPoolRow,
  SmMonthlyMatrixRow,
} from '@/modules/bookings/discounts';
import styles from '@/app/(workspace)/sales-manager/sales-manager.module.css';

export type SmQueueTab =
  | 'awaiting_review'
  | 'allocated'
  | 'gate_pass'
  | 'temp_registrations'
  | 'all'
  | 'schemes_kitty';

export function SmQueueWorkspace({
  allItems,
  tempRegistrations = [],
  gatePassItems = [],
  initialTab,
  initialQuery = '',
  asParam = '',
  branchId = '',
  currentMonthYm = '',
  canManageSchemes = false,
  matrices = [],
  pools = [],
  ledgerEntries = [],
  claimBookings = [],
}: {
  allItems: SmQueueItem[];
  tempRegistrations?: SmCompletedTempRegistrationItem[];
  gatePassItems?: SmGatePassItem[];
  initialTab: SmQueueTab;
  initialQuery?: string;
  asParam?: string;
  branchId?: string;
  currentMonthYm?: string;
  canManageSchemes?: boolean;
  matrices?: SmMonthlyMatrixRow[];
  pools?: SmKittyMonthlyPoolRow[];
  ledgerEntries?: SmKittyLedgerEntryRow[];
  claimBookings?: SmClaimBookingSummary[];
}) {
  const [activeTab, setActiveTab] = useState<SmQueueTab>(initialTab);
  const [query, setQuery] = useState(initialQuery);

  const smActionCount = useMemo(
    () => allItems.filter(b => b.state === 'sm_review').length,
    [allItems],
  );
  const sentToBoCount = useMemo(
    () =>
      allItems.filter(
        b =>
          b.state === 'allocated' ||
          b.state === 'bo_review' ||
          b.state === 'delivered' ||
          b.state === 'archived',
      ).length,
    [allItems],
  );
  const totalFiles = allItems.length;

  const filtered = useMemo(() => {
    let list = allItems;
    if (activeTab === 'awaiting_review') {
      list = [...list]
        .filter(b => b.state === 'sm_review')
        .sort((a, b) => {
          const aReady = a.sub?.registration_sent_to_sm_at ? 1 : 0;
          const bReady = b.sub?.registration_sent_to_sm_at ? 1 : 0;
          return bReady - aReady;
        });
    } else if (activeTab === 'allocated') {
      list = list.filter(
        b =>
          b.state === 'allocated' ||
          b.state === 'bo_review' ||
          b.state === 'delivered' ||
          b.state === 'archived',
      );
    }

    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter(b => {
        const matchName = (b.data?.customer_name || '').toLowerCase().includes(q);
        const matchBooking = (b.data?.booking_number || '').toLowerCase().includes(q);
        const matchCustomer = (b.customer_id || '').toLowerCase().includes(q);
        const matchChassis = (b.sub?.allocation_ref || '').toLowerCase().includes(q);
        const matchModel = (b.data?.model || '').toLowerCase().includes(q);
        const matchBlockRef = (b.sub?.stock_block_ref || '').toLowerCase().includes(q);
        return (
          matchName ||
          matchBooking ||
          matchCustomer ||
          matchChassis ||
          matchModel ||
          matchBlockRef
        );
      });
    }
    return list;
  }, [allItems, activeTab, query]);

  const filteredTempRegistrations = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tempRegistrations;
    return tempRegistrations.filter(item =>
      item.customerName.toLowerCase().includes(q) ||
      item.orderId.toLowerCase().includes(q) ||
      item.model.toLowerCase().includes(q) ||
      item.vin.toLowerCase().includes(q) ||
      item.roadTaxReceiptNo.toLowerCase().includes(q) ||
      item.vahanAppNo.toLowerCase().includes(q) ||
      item.soName.toLowerCase().includes(q)
    );
  }, [tempRegistrations, query]);

  const filteredGatePassItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return gatePassItems;
    return gatePassItems.filter(item =>
      item.customerName.toLowerCase().includes(q) ||
      item.orderId.toLowerCase().includes(q) ||
      item.model.toLowerCase().includes(q) ||
      item.vin.toLowerCase().includes(q) ||
      item.regNo.toLowerCase().includes(q) ||
      item.soName.toLowerCase().includes(q)
    );
  }, [gatePassItems, query]);

  const pendingGatePassCount = useMemo(
    () => gatePassItems.filter(i => !i.smGatePassApprovedAt && !i.gatePassNo).length,
    [gatePassItems],
  );

  const yesterdayTempCount = useMemo(
    () => tempRegistrations.filter(t => t.bucket === 'yesterday').length,
    [tempRegistrations],
  );
  const todayTempCount = useMemo(
    () => tempRegistrations.filter(t => t.bucket === 'today').length,
    [tempRegistrations],
  );

  function syncUrl(nextTab: SmQueueTab, nextQuery: string) {
    if (typeof window === 'undefined') return;
    const qs = new URLSearchParams();
    if (nextTab !== 'awaiting_review') qs.set('tab', nextTab);
    if (nextQuery.trim()) qs.set('q', nextQuery.trim());
    if (asParam) qs.set('as', asParam);
    const search = qs.toString();
    window.history.replaceState(null, '', search ? `/sales-manager?${search}` : '/sales-manager');
  }

  function handleSelectTab(nextTab: SmQueueTab) {
    if (nextTab === activeTab) return;
    setActiveTab(nextTab);
    syncUrl(nextTab, query);
  }

  function handleQueryChange(nextQuery: string) {
    setQuery(nextQuery);
    syncUrl(activeTab, nextQuery);
  }

  const tabs: Array<{ key: SmQueueTab; label: string; count: number }> = [
    { key: 'awaiting_review', label: 'Registration & Approval Queue', count: smActionCount },
    { key: 'allocated', label: 'Sent to Back Office', count: sentToBoCount },
    { key: 'gate_pass', label: 'Gate Pass Approval', count: gatePassItems.length },
    { key: 'temp_registrations', label: 'Completed Temp Reg', count: tempRegistrations.length },
    { key: 'all', label: 'All Files', count: totalFiles },
    ...(canManageSchemes
      ? [{ key: 'schemes_kitty' as const, label: 'Schemes & KITTY Window', count: matrices.filter((m) => m.month_ym === currentMonthYm && m.active).length }]
      : []),
  ];

  return (
    <MotionConfig reducedMotion="user">
      {pendingGatePassCount > 0 && activeTab !== 'gate_pass' && activeTab !== 'schemes_kitty' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            padding: '10px 14px',
            marginBottom: '12px',
            borderRadius: '10px',
            background: '#eff6ff',
            border: '1px solid #bfdbfe',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 750,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                padding: '3px 8px',
                borderRadius: '999px',
                background: '#1d4ed8',
                color: '#ffffff',
              }}
            >
              Accounts Cleared
            </span>
            <span style={{ fontSize: '13px', fontWeight: 650, color: '#1e3a8a' }}>
              {pendingGatePassCount} delivery file{pendingGatePassCount === 1 ? '' : 's'} ready for 1-Page Gate Pass Approval
            </span>
            <span style={{ fontSize: '12px', color: '#1d4ed8' }}>
              {gatePassItems
                .filter(i => !i.smGatePassApprovedAt && !i.gatePassNo)
                .slice(0, 3)
                .map(i => `${i.customerName} (#${i.orderId})`)
                .join(' · ')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleSelectTab('gate_pass')}
            style={{
              minHeight: '30px',
              padding: '5px 12px',
              borderRadius: '7px',
              border: '1px solid #1d4ed8',
              background: '#ffffff',
              color: '#1d4ed8',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            Review 1-Page Gate Pass ({pendingGatePassCount}) →
          </button>
        </div>
      )}
      {tempRegistrations.length > 0 && activeTab !== 'temp_registrations' && activeTab !== 'schemes_kitty' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
            padding: '10px 14px',
            marginBottom: '14px',
            borderRadius: '10px',
            background: '#ecfdf5',
            border: '1px solid #a7f3d0',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 750,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                padding: '3px 8px',
                borderRadius: '999px',
                background: '#15803d',
                color: '#ffffff',
              }}
            >
              Temp Reg Completed
            </span>
            <span style={{ fontSize: '13px', fontWeight: 650, color: '#064e3b' }}>
              {yesterdayTempCount > 0 ? `${yesterdayTempCount} yesterday (evening)` : ''}
              {yesterdayTempCount > 0 && todayTempCount > 0 ? ' · ' : ''}
              {todayTempCount > 0 ? `${todayTempCount} today` : ''}
              {yesterdayTempCount === 0 && todayTempCount === 0 ? `${tempRegistrations.length} completed temporary registration(s)` : ''}
            </span>
            <span style={{ fontSize: '12px', color: '#047857' }}>
              {tempRegistrations
                .slice(0, 3)
                .map(t => `${t.customerName} (#${t.orderId})`)
                .join(' · ')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleSelectTab('temp_registrations')}
            style={{
              minHeight: '30px',
              padding: '5px 12px',
              borderRadius: '7px',
              border: '1px solid #047857',
              background: '#ffffff',
              color: '#047857',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            View Temp Registrations ({tempRegistrations.length}) →
          </button>
        </div>
      )}
      <div className={styles.filterBar}>
        <div className={styles.tabs} role="tablist" aria-label="Sales Manager Queue Views">
          {tabs.map(t => {
            const isActive = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleSelectTab(t.key)}
                className={`${styles.tabItem} ${isActive ? styles.tabItemActive : ''}`}
              >
                {isActive && (
                  <motion.span
                    layoutId="sm-queue-tab-pill"
                    className={styles.tabActivePill}
                    transition={{
                      type: 'spring',
                      stiffness: 420,
                      damping: 32,
                      mass: 0.72,
                    }}
                  />
                )}
                <span className={styles.tabInner}>
                  <span>{t.label}</span>
                  <span className={styles.tabBadge}>{t.count}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className={styles.searchForm}>
          <input
            type="search"
            value={query}
            onChange={e => handleQueryChange(e.target.value)}
            placeholder="Search customer, Order ID, model, VIN..."
            aria-label="Search Sales Manager queue"
            className={styles.searchInput}
          />
          {query && (
            <button
              type="button"
              className={styles.searchClear}
              onClick={() => handleQueryChange('')}
              aria-label="Clear search"
            >
              ×
            </button>
          )}
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        >
          {activeTab === 'schemes_kitty' && canManageSchemes ? (
            <SmSchemesKittyWindow
              branchId={branchId}
              currentMonthYm={currentMonthYm}
              matrices={matrices}
              pools={pools}
              ledgerEntries={ledgerEntries}
              claimBookings={claimBookings}
              asParam={asParam || 'sm'}
            />
          ) : activeTab === 'gate_pass' ? (
            <SmGatePassPanel
              items={filteredGatePassItems}
              asParam={asParam}
            />
          ) : activeTab === 'temp_registrations' ? (
            <SmTempRegistrationsPanel
              items={filteredTempRegistrations}
              asParam={asParam}
            />
          ) : filtered.length === 0 ? (
            <div className={styles.tableCard}>
              <div className={styles.emptyState}>
                <Icon name="car" />
                <p>No customer booking files found matching this filter.</p>
              </div>
            </div>
          ) : (
            <SmExpandableQueue
              items={filtered}
              matrices={matrices}
              currentMonthYm={currentMonthYm}
              asParam={asParam}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </MotionConfig>
  );
}
