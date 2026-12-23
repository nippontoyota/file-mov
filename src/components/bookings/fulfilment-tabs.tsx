'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import styles from './dossier.module.css';

export type FulfilmentTabId =
  | 'overview'
  | 'back_office'
  | 'insurance'
  | 'accounts'
  | 'accessories'
  | 'delivery';

export interface OverviewSummaryCard {
  tabId: FulfilmentTabId;
  title: string;
  description: string;
  statusLabel: string;
  statusTone: 'done' | 'active' | 'waiting' | 'locked';
  meta: string;
  externalHref?: string;
  externalLabel?: string;
}

export interface TabDefinition {
  id: FulfilmentTabId;
  label: string;
  dotTone?: 'done' | 'active' | 'idle';
  content: ReactNode;
}

function statusToneVisual(tone: OverviewSummaryCard['statusTone']): { color: string; dot: string } {
  if (tone === 'done') return { color: '#166534', dot: '#16a34a' };
  if (tone === 'active') return { color: '#1d4ed8', dot: '#2563eb' };
  if (tone === 'waiting') return { color: '#9a5b08', dot: '#d97706' };
  return { color: '#64748b', dot: '#94a3b8' };
}

export function FulfilmentTabs({
  initialTab = 'overview',
  overviewCards,
  tabs,
}: {
  initialTab?: FulfilmentTabId;
  overviewCards: OverviewSummaryCard[];
  tabs: TabDefinition[];
}) {
  const validInitial = tabs.some(t => t.id === initialTab) || initialTab === 'overview' ? initialTab : 'overview';
  const [activeTab, setActiveTab] = useState<FulfilmentTabId>(validInitial);
  const tabBarRef = useRef<HTMLDivElement | null>(null);
  const [pill, setPill] = useState<{ left: number; width: number; top: number; height: number; ready: boolean }>({
    left: 12,
    width: 0,
    top: 8,
    height: 34,
    ready: false,
  });

  useLayoutEffect(() => {
    const bar = tabBarRef.current;
    if (!bar) return;
    const activeBtn = bar.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!activeBtn) return;
    setPill({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      top: activeBtn.offsetTop,
      height: activeBtn.offsetHeight,
      ready: true,
    });
  }, [activeTab, tabs.length]);

  const selectedTab = tabs.find(t => t.id === activeTab);

  return (
    <section className={styles.tabsContainer}>
      <div
        ref={tabBarRef}
        className={styles.tabBar}
        role="tablist"
        aria-label="Fulfilment departments"
        data-pill-ready={pill.ready ? 'true' : 'false'}
      >
        <span
          className={styles.tabActivePill}
          aria-hidden="true"
          style={{
            transform: `translate3d(${pill.left}px, 0, 0)`,
            width: `${pill.width}px`,
            top: `${pill.top}px`,
            height: `${pill.height}px`,
            opacity: pill.ready ? 1 : 0,
          }}
        />
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          className={`${styles.tabButton} ${activeTab === 'overview' ? styles.tabButtonActive : ''}`}
          onClick={() => setActiveTab('overview')}
        >
          Overview
        </button>

        {tabs.map(tab => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`${styles.tabButton} ${activeTab === tab.id ? styles.tabButtonActive : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            <span
              className={`${styles.tabDot} ${
                tab.dotTone === 'done'
                  ? styles.tabDotDone
                  : tab.dotTone === 'active'
                  ? styles.tabDotActive
                  : ''
              }`}
              aria-hidden="true"
            />
            {tab.label}
          </button>
        ))}
      </div>

      <div
        key={activeTab}
        className={styles.tabPanel}
        style={activeTab === 'overview' ? { padding: 0 } : undefined}
        role="tabpanel"
      >
        {activeTab === 'overview' ? (
          <div className={styles.overviewTable}>
            <div className={styles.overviewTableHeader} aria-hidden="true">
              <span>Department</span>
              <span>Status</span>
              <span>Details</span>
              <span />
            </div>
            {overviewCards.map(row => {
              const tone = statusToneVisual(row.statusTone);
              return (
                <div key={row.tabId} className={styles.overviewRow}>
                  <span className={styles.overviewDeptName}>{row.title}</span>

                  <span className={styles.overviewStatusCell} style={{ color: tone.color }}>
                    <span className={styles.tabDot} style={{ background: tone.dot }} aria-hidden="true" />
                    {row.statusLabel}
                  </span>

                  <span className={styles.overviewMeta}>{row.meta}</span>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px', justifyContent: 'flex-end' }}>
                    {row.externalHref && row.externalLabel && (
                      <Link href={row.externalHref} className={styles.subtleLinkBtn}>
                        {row.externalLabel}
                      </Link>
                    )}
                    {tabs.some(t => t.id === row.tabId) && (
                      <button
                        type="button"
                        className={styles.subtleLinkBtn}
                        onClick={() => setActiveTab(row.tabId)}
                      >
                        Open →
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          selectedTab?.content ?? null
        )}
      </div>
    </section>
  );
}
