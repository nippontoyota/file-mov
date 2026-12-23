'use client';

import { useMemo, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { Icon } from '@/components/workspace/icon';
import { SmExpandableQueue, type SmQueueItem } from './sm-expandable-queue';
import styles from '@/app/(workspace)/sales-manager/sales-manager.module.css';

export type SmQueueTab = 'awaiting_review' | 'allocated' | 'all';

export function SmQueueWorkspace({
  allItems,
  initialTab,
  initialQuery = '',
  asParam = '',
}: {
  allItems: SmQueueItem[];
  initialTab: SmQueueTab;
  initialQuery?: string;
  asParam?: string;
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
    { key: 'all', label: 'All Files', count: totalFiles },
  ];

  return (
    <MotionConfig reducedMotion="user">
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
          {filtered.length === 0 ? (
            <div className={styles.tableCard}>
              <div className={styles.emptyState}>
                <Icon name="car" />
                <p>No customer booking files found matching this filter.</p>
              </div>
            </div>
          ) : (
            <SmExpandableQueue items={filtered} asParam={asParam} />
          )}
        </motion.div>
      </AnimatePresence>
    </MotionConfig>
  );
}
