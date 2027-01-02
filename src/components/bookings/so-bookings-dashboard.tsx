'use client';

import { startTransition, useActionState, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { InHouseSelect } from '@/components/bookings/in-house-select';
import { RegistrationTypePill } from '@/components/workspace/registration-type-pill';
import { SpecialRequestBadge } from '@/components/workspace/special-request-badge';
import { DeliveryScheduleModalButton } from '@/components/bookings/delivery-schedule-modal';
import { Icon } from '@/components/workspace/icon';
import { recordPayment } from '@/modules/cashier/actions';
import type { ActionState } from '@/modules/identity/actions';
import { toast } from '@/components/toast';
import {
  ALLOCATION_PAYMENT_OPTIONS,
  type RegistrationDeptKey,
  type SoCandidateItem,
  type SoDashboardSummary,
  type SoStageKey,
} from '@/modules/bookings/so-dashboard';
import styles from './so-bookings-dashboard.module.css';

interface StageCardMeta {
  key: SoStageKey;
  cardLabel: string;
  drawerHeading: string;
  subtitle: string;
  ctaLabel: string;
  cardClass: string;
  panelThemeClass: string;
  iconTileClass: string;
}

function SolidStageLogo({ stage, className }: { stage: SoStageKey; className?: string }) {
  if (stage === 'total') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M3.5 4.5C2.67 4.5 2 5.17 2 6V18.5C2 19.33 2.67 20 3.5 20H20.5C21.33 20 22 19.33 22 18.5V8.5C22 7.67 21.33 7 20.5 7H11.62L9.82 4.94C9.53 4.66 9.15 4.5 8.75 4.5H3.5ZM7 12.25C7 11.84 7.34 11.5 7.75 11.5H16.25C16.66 11.5 17 11.84 17 12.25C17 12.66 16.66 13 16.25 13H7.75C7.34 13 7 12.66 7 12.25Z"
        />
      </svg>
    );
  }
  if (stage === 'allocation') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M6.4 5.2C6.68 4.48 7.37 4 8.15 4H15.85C16.63 4 17.32 4.48 17.6 5.2L19.16 9.25C20.23 9.7 21 10.76 21 12V17.5C21 18.05 20.55 18.5 20 18.5H19V19.75C19 20.44 18.44 21 17.75 21H17.25C16.56 21 16 20.44 16 19.75V18.5H8V19.75C8 20.44 7.44 21 6.75 21H6.25C5.56 21 5 20.44 5 19.75V18.5H4C3.45 18.5 3 18.05 3 17.5V12C3 10.76 3.77 9.7 4.84 9.25L6.4 5.2ZM7.82 6.05L6.68 9H17.32L16.18 6.05C16.09 5.81 15.86 5.65 15.6 5.65H8.4C8.14 5.65 7.91 5.81 7.82 6.05ZM6.75 14.5C7.58 14.5 8.25 13.83 8.25 13C8.25 12.17 7.58 11.5 6.75 11.5C5.92 11.5 5.25 12.17 5.25 13C5.25 13.83 5.92 14.5 6.75 14.5ZM17.25 14.5C18.08 14.5 18.75 13.83 18.75 13C18.75 12.17 18.08 11.5 17.25 11.5C16.42 11.5 15.75 12.17 15.75 13C15.75 13.83 16.42 14.5 17.25 14.5Z"
        />
      </svg>
    );
  }
  if (stage === 'registration') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M5.5 2.5C4.67 2.5 4 3.17 4 4V20C4 20.83 4.67 21.5 5.5 21.5H18.5C19.33 21.5 20 20.83 20 20V8.25C20 7.85 19.84 7.47 19.56 7.19L15.31 2.94C15.03 2.66 14.65 2.5 14.25 2.5H5.5ZM14 4.25V8.5H18.25L14 4.25ZM8 12.25C8 11.84 8.34 11.5 8.75 11.5H15.25C15.66 11.5 16 11.84 16 12.25C16 12.66 15.66 13 15.25 13H8.75C8.34 13 8 12.66 8 12.25ZM8 16.25C8 15.84 8.34 15.5 8.75 15.5H13.25C13.66 15.5 14 15.84 14 16.25C14 16.66 13.66 17 13.25 17H8.75C8.34 17 8 16.66 8 16.25Z"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2.25L4.5 5.25V11.35C4.5 16.32 7.7 20.86 12 22.25C16.3 20.86 19.5 16.32 19.5 11.35V5.25L12 2.25ZM16.03 9.78C16.32 9.49 16.32 9.01 16.03 8.72C15.74 8.43 15.26 8.43 14.97 8.72L10.75 12.94L9.03 11.22C8.74 10.93 8.26 10.93 7.97 11.22C7.68 11.51 7.68 11.99 7.97 12.28L10.22 14.53C10.51 14.82 10.99 14.82 11.28 14.53L16.03 9.78Z"
      />
    </svg>
  );
}

const STAGE_CARDS: StageCardMeta[] = [
  {
    key: 'total',
    cardLabel: 'Total Bookings',
    drawerHeading: 'Total Bookings',
    subtitle: 'Cashier-verified customer files, drafts & new booking intake',
    ctaLabel: 'Open Bookings',
    cardClass: styles.stageCardTotal,
    panelThemeClass: styles.themePanelTotal,
    iconTileClass: styles.iconTileTotal,
  },
  {
    key: 'allocation',
    cardLabel: 'Allocation',
    drawerHeading: 'This Month Allocation',
    subtitle: 'Stock blocking, Bank DO, part payments & registration unlock',
    ctaLabel: 'View Allocation',
    cardClass: styles.stageCardAllocation,
    panelThemeClass: styles.themePanelAllocation,
    iconTileClass: styles.iconTileAllocation,
  },
  {
    key: 'registration',
    cardLabel: 'Registration',
    drawerHeading: 'Registration',
    subtitle: 'Stage 1/2 verification, TL, SM, BO, Insurance & Road Tax',
    ctaLabel: 'Track Departments',
    cardClass: styles.stageCardRegistration,
    panelThemeClass: styles.themePanelRegistration,
    iconTileClass: styles.iconTileRegistration,
  },
  {
    key: 'expected_delivery',
    cardLabel: 'Waiting for Delivery',
    drawerHeading: 'Waiting for Delivery',
    subtitle: 'Accounts final clearance, Gate Pass approval & delivery dates',
    ctaLabel: 'Check Deliveries',
    cardClass: styles.stageCardDelivery,
    panelThemeClass: styles.themePanelDelivery,
    iconTileClass: styles.iconTileDelivery,
  },
];

function matchesCandidateQuery(item: SoCandidateItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return Boolean(
    item.customerName.toLowerCase().includes(q) ||
      item.orderNumber.toLowerCase().includes(q) ||
      item.mobile.toLowerCase().includes(q) ||
      item.model.toLowerCase().includes(q) ||
      item.suffix.toLowerCase().includes(q) ||
      item.colour.toLowerCase().includes(q) ||
      (item.allocationRef && item.allocationRef.toLowerCase().includes(q)) ||
      (item.regNo && item.regNo.toLowerCase().includes(q)) ||
      (item.smGatePassNo && item.smGatePassNo.toLowerCase().includes(q)) ||
      (item.stageTag && item.stageTag.toLowerCase().includes(q)) ||
      (item.deliveryReadinessLabel && item.deliveryReadinessLabel.toLowerCase().includes(q)),
  );
}

const PAYMENT_CATEGORY_OPTIONS = [
  { value: 'balance_payment', label: 'Part Payment / Installment' },
  { value: 'margin_money', label: 'Customer Margin Money' },
] as const;

const PAYMENT_MODE_OPTIONS = [
  { value: 'upi', label: 'UPI (QR / GPay / PhonePe)' },
  { value: 'neft_rtgs', label: 'NEFT / RTGS / IMPS' },
  { value: 'card', label: 'Card (POS)' },
  { value: 'cheque', label: 'Cheque / DD' },
  { value: 'cash', label: 'Cash Counter' },
] as const;

const DEPT_CLASS_MAP: Record<RegistrationDeptKey, string> = {
  so: styles.dept_so,
  tl: styles.dept_tl,
  sm: styles.dept_sm,
  bo: styles.dept_bo,
  insurance: styles.dept_insurance,
  accounts: styles.dept_accounts,
  pdi: styles.dept_pdi,
  accessories: styles.dept_accessories,
};

function AllocationPaymentModal({
  item,
  asParam,
  onClose,
}: {
  item: SoCandidateItem;
  asParam: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [opId, setOpId] = useState(() => crypto.randomUUID());
  const [state, submit, pending] = useActionState(
    async (prev: ActionState, formData: FormData) => {
      const res = await recordPayment(prev, formData);
      if (res.success) {
        toast.success(res.success);
        setOpId(crypto.randomUUID());
        router.refresh();
        onClose();
      } else if (res.error) {
        toast.error(res.error);
        setOpId(crypto.randomUUID());
      }
      return res;
    },
    {} as ActionState,
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !pending) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, pending]);

  return (
    <motion.div
      key="alloc-pay-backdrop"
      className={styles.modalBackdrop}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={() => {
        if (!pending) onClose();
      }}
    >
      <motion.div
        key="alloc-pay-dialog"
        className={styles.modalCard}
        role="dialog"
        aria-modal="true"
        aria-label={`Add Payment for ${item.customerName}`}
        initial={{ opacity: 0, scale: 0.97, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 4 }}
        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        onClick={e => e.stopPropagation()}
      >
        <div className={styles.modalHead}>
          <div className={styles.modalHeadTitle}>
            <h3>Add Payment · {item.customerName}</h3>
            <small>
              {[item.model, item.colour, item.allocationRef].filter(Boolean).join(' · ')}
            </small>
          </div>
          <button
            type="button"
            className={styles.modalCloseBtn}
            disabled={pending}
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <form
          className={styles.modalForm}
          action={submit}
          onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            if (asParam) {
              if (!form.has('as')) form.append('as', asParam);
              if (!form.has('as_role')) form.append('as_role', asParam);
            }
            startTransition(() => submit(form));
          }}
        >
          <input type="hidden" name="operation" value={opId} />
          <input type="hidden" name="booking" value={item.id} />
          <input type="hidden" name="action_type" value="send_to_cashier" />

          <div className={styles.modalGrid2}>
            <div className={styles.modalFieldLabel}>
              <span>Payment Type</span>
              <InHouseSelect
                name="payment_type"
                label="Payment Type"
                compact
                size="sm"
                options={PAYMENT_CATEGORY_OPTIONS}
                defaultValue="balance_payment"
              />
            </div>

            <div className={styles.modalFieldLabel}>
              <span>Payment Mode</span>
              <InHouseSelect
                name="method"
                label="Payment Mode"
                compact
                size="sm"
                options={PAYMENT_MODE_OPTIONS}
                defaultValue="neft_rtgs"
              />
            </div>

            <label className={styles.modalFieldLabel}>
              <span>Amount (Rs.) *</span>
              <input
                name="amount"
                type="number"
                required
                min="1"
                step="1"
                placeholder="e.g. 300000"
                className={styles.modalInput}
              />
            </label>

            <label className={styles.modalFieldLabel}>
              <span>Reference / UTR (Optional)</span>
              <input
                name="reference"
                type="text"
                maxLength={100}
                placeholder="UTR / Cheque / Card auth"
                className={styles.modalInput}
              />
            </label>
          </div>

          <label className={styles.modalFieldLabel}>
            <span>Customer Slip / Screenshot (Optional for Cash)</span>
            <input
              name="proof_file"
              type="file"
              accept=".pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
              className={styles.modalFileInput}
            />
          </label>

          {state.error && (
            <p
              role="alert"
              style={{ margin: 0, fontSize: '12.5px', color: '#b91c1c', fontWeight: 600 }}
            >
              {state.error}
            </p>
          )}

          <div className={styles.modalFooter}>
            <button
              type="button"
              className={styles.drawerCloseBtn}
              disabled={pending}
              onClick={onClose}
              style={{ height: 38, minHeight: '38px' }}
            >
              Cancel
            </button>
            <button type="submit" className={styles.modalSubmitBtn} disabled={pending}>
              {pending ? 'Sending to Cashier…' : 'Send to Cashier →'}
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}

export function SoBookingsDashboard({
  summary,
  asParam,
  searchQuery,
  initialStage,
}: {
  summary: SoDashboardSummary;
  asParam: string;
  searchQuery: string;
  initialStage?: string;
}) {
  const validInitialStage: SoStageKey | null =
    initialStage === 'total' ||
    initialStage === 'allocation' ||
    initialStage === 'registration' ||
    initialStage === 'expected_delivery'
      ? initialStage
      : initialStage === 'delivery'
      ? 'expected_delivery'
      : null;
  const hasInitialSearch = Boolean(searchQuery.trim());
  const [openStage, setOpenStage] = useState<SoStageKey | null>(
    () => validInitialStage ?? (hasInitialSearch ? 'total' : null),
  );
  const [localQuery, setLocalQuery] = useState(searchQuery);
  const [showPendingIntake, setShowPendingIntake] = useState(false);
  const [paymentModalItem, setPaymentModalItem] = useState<SoCandidateItem | null>(null);
  const [prevSearch, setPrevSearch] = useState(searchQuery);
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  if (searchQuery !== prevSearch) {
    setPrevSearch(searchQuery);
    setLocalQuery(searchQuery);
    if (searchQuery.trim() && openStage === null) {
      setOpenStage('total');
    }
  }

  const asQuery = asParam ? `?as=${encodeURIComponent(asParam)}` : '';
  const bookingDetailHref = (bookingId: string, stageKey: 'total' | 'allocation' | 'registration' | 'delivery', extra?: Record<string, string>) => {
    const qs = new URLSearchParams();
    if (asParam) qs.set('as', asParam);
    qs.set('stage', stageKey);
    if (extra) {
      for (const [k, v] of Object.entries(extra)) {
        if (v) qs.set(k, v);
      }
    }
    return `/bookings/${bookingId}?${qs.toString()}`;
  };
  const activeMeta = openStage ? STAGE_CARDS.find(c => c.key === openStage) ?? null : null;
  const activeItems = useMemo(() => {
    if (!openStage) return [];
    return summary[openStage].filter(item => matchesCandidateQuery(item, localQuery));
  }, [openStage, summary, localQuery]);

  const filteredPendingIntake = useMemo(
    () => summary.pendingIntake.filter(item => matchesCandidateQuery(item, localQuery)),
    [summary.pendingIntake, localQuery],
  );

  const hasSearch = Boolean(localQuery.trim());

  const cardDetails = useMemo(() => {
    const tempCount = summary.total.filter(x => x.registrationType === 'temporary').length;
    const permCount = summary.total.filter(x => x.registrationType === 'permanent').length;
    const specialReqCount = summary.total.filter(x => x.specialRequest).length;
    const totalGatePassCount = summary.total.filter(x => x.canViewGatePass).length;

    const settledCount = summary.allocation.filter(x => x.isPaymentSettled).length;
    const pendingCashierCount = summary.allocation.filter(
      x => x.autoPaymentStatus === 'pending_cashier',
    ).length;
    const balancePendingCount = summary.allocation.length - settledCount - pendingCashierCount;

    const deptCounts = new Map<string, number>();
    for (const item of summary.registration) {
      for (const d of item.registrationDepts) {
        deptCounts.set(d.label, (deptCounts.get(d.label) || 0) + 1);
      }
    }
    const topDepts = Array.from(deptCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([lbl, cnt]) => `${cnt} ${lbl}`);

    const gatePassApprovedCount = summary.expected_delivery.filter(x => x.canViewGatePass).length;
    const awaitingSmCount = summary.expected_delivery.filter(
      x => x.financialClosureAt && !x.canViewGatePass,
    ).length;
    const regPendingCount =
      summary.expected_delivery.length - gatePassApprovedCount - awaitingSmCount;

    return {
      total: {
        chips: [
          `${permCount} Permanent`,
          `${tempCount} Temporary`,
          ...(specialReqCount > 0 ? [`${specialReqCount} Special Req`] : []),
          ...(totalGatePassCount > 0 ? [`${totalGatePassCount} Gate Pass Frozen`] : []),
          ...(summary.pendingIntake.length > 0
            ? [`${summary.pendingIntake.length} Draft / Intake`]
            : []),
        ],
        previews: summary.total.slice(0, 2).map(x => ({
          id: x.id,
          left: x.customerName,
          mid: [x.model, x.colour].filter(Boolean).join(' · '),
          right: x.canViewGatePass
            ? `Gate Pass`
            : x.registrationType === 'temporary'
            ? 'Temp'
            : 'Perm',
        })),
        insight: '+ New booking & cashier intake inside',
      },
      allocation: {
        chips: [
          `${settledCount} Payment Settled`,
          `${pendingCashierCount} Cashier Pending`,
          `${Math.max(0, balancePendingCount)} Balance Due`,
        ],
        previews: summary.allocation.slice(0, 2).map(x => ({
          id: x.id,
          left: x.customerName,
          mid: x.model,
          right: x.isPaymentSettled ? 'Ready' : x.stageTag || 'Pending',
        })),
        insight:
          summary.allocation.length > 0
            ? `${settledCount} ready to move to Registration`
            : 'No files awaiting allocation',
      },
      registration: {
        chips: topDepts.length > 0 ? topDepts : ['0 Active Files', 'TL · SM · BO · Ins · Tax'],
        previews: summary.registration.slice(0, 2).map(x => ({
          id: x.id,
          left: x.customerName,
          mid: x.allocationRef ? `${x.model} · ${x.allocationRef}` : x.model,
          right: x.registrationDepts.map(d => d.label).join(' · '),
        })),
        insight:
          topDepts.length > 0
            ? `Active queues: ${topDepts.slice(0, 2).join(' · ')}`
            : 'All routed registrations completed',
      },
      expected_delivery: {
        chips: [
          `${gatePassApprovedCount} Gate Pass Approved`,
          `${awaitingSmCount} Awaiting SM`,
          `${Math.max(0, regPendingCount)} Clearance Pending`,
        ],
        previews: summary.expected_delivery.slice(0, 2).map(x => ({
          id: x.id,
          left: x.customerName,
          mid: x.deliveryDateDisplay
            ? `${x.deliveryDateDisplay}${x.deliveryTime ? ` · ${x.deliveryTime}` : ''}`
            : x.model,
          right: x.smGatePassNo || x.deliveryReadinessLabel || 'Pending',
        })),
        insight:
          summary.expected_delivery.length > 0
            ? gatePassApprovedCount > 0
              ? `${gatePassApprovedCount} approved · ${awaitingSmCount} awaiting SM`
              : `${summary.expected_delivery.length} scheduled / pending clearance`
            : 'No pending deliveries',
      },
    } satisfies Record<
      SoStageKey,
      {
        chips: string[];
        previews: Array<{ id: string; left: string; mid: string; right: string }>;
        insight: string;
      }
    >;
  }, [summary]);

  return (
    <MotionConfig reducedMotion="user">
      <div className={styles.wrap}>
        <AnimatePresence initial={false} mode="wait">
          {!openStage ? (
            <motion.div
              key="stage-overview-grid"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className={styles.overviewShell}
            >
              <div className={styles.overviewHeader}>
                <span className={styles.overviewEyebrow}>Sales Officer Workspace</span>
                <h1 className={styles.overviewTitle}>Select Booking Stage</h1>
              </div>

              <div className={styles.cardsGrid} role="region" aria-label="Sales Officer Booking Stages">
                {STAGE_CARDS.map(card => {
                  const count = summary[card.key].length;
                  const detail = cardDetails[card.key];
                  return (
                    <motion.button
                      key={card.key}
                      type="button"
                      onClick={() => {
                        setLocalQuery('');
                        setOpenStage(card.key);
                      }}
                      whileHover={{ y: -2 }}
                      whileTap={{ scale: 0.99 }}
                      transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                      className={`${styles.stageCard} ${card.cardClass}`}
                    >
                      <div className={styles.cardTop}>
                        <div className={styles.cardHeadLeft}>
                          <div className={`${styles.cardIconTile} ${card.iconTileClass}`}>
                            <SolidStageLogo stage={card.key} className={styles.cardIconSvg} />
                          </div>
                          <div className={styles.cardTitleBlock}>
                            <span className={styles.cardLabel}>{card.cardLabel}</span>
                            <p className={styles.cardSubtitle}>{card.subtitle}</p>
                          </div>
                        </div>
                        <span className={styles.cardCount}>{count}</span>
                      </div>

                      <div className={styles.cardDetailSection}>
                        <div className={styles.cardChipRow}>
                          {detail.chips.map(chip => (
                            <span key={chip} className={styles.cardDetailChip}>
                              {chip}
                            </span>
                          ))}
                        </div>

                        {detail.previews.length > 0 ? (
                          <div className={styles.cardPreviewList}>
                            {detail.previews.map(p => (
                              <div key={p.id} className={styles.cardPreviewRow}>
                                <span className={styles.cardPreviewLeft}>{p.left}</span>
                                <span className={styles.cardPreviewMid}>{p.mid}</span>
                                <span className={styles.cardPreviewRight}>{p.right}</span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className={styles.cardPreviewEmpty}>No files currently in this stage</div>
                        )}
                      </div>

                      <div className={styles.cardFoot}>
                        <span className={styles.cardInsight}>{detail.insight}</span>
                        <span className={styles.cardArrowCta}>
                          {card.ctaLabel} <span className={styles.cardArrow}>→</span>
                        </span>
                      </div>
                    </motion.button>
                  );
                })}
              </div>
            </motion.div>
          ) : (
            activeMeta && (
              <motion.div
                key={`stage-view-${openStage}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                className={styles.stageViewShell}
              >
                {/* Controls sit cleanly OUTSIDE the table */}
                <div className={`${styles.stageToolbar} ${activeMeta.panelThemeClass}`}>
                  <div className={styles.stageTopBar}>
                    <div className={styles.drawerHeadLeft}>
                      <button
                        type="button"
                        className={styles.drawerBackBtn}
                        onClick={() => {
                          setOpenStage(null);
                          setLocalQuery('');
                        }}
                      >
                        ← All Stages
                      </button>
                      <div className={styles.drawerTitleGroup}>
                        <div className={`${styles.drawerIconTile} ${activeMeta.iconTileClass}`}>
                          <SolidStageLogo stage={activeMeta.key} className={styles.drawerIconSvg} />
                        </div>
                        <div>
                          <div className={styles.drawerTitleRow}>
                            <h1 className={styles.drawerTitle}>{activeMeta.drawerHeading}</h1>
                            <span className={styles.drawerCount}>{activeItems.length}</span>
                          </div>
                          <p className={styles.drawerSubtitle}>{activeMeta.subtitle}</p>
                        </div>
                      </div>
                    </div>

                    {openStage === 'total' && (
                      <Link href={`/bookings/new${asQuery}`} className={styles.newBookingBtn}>
                        <Icon name="folder" className={styles.newBookingIcon} />
                        + New Booking
                      </Link>
                    )}
                  </div>

                  <div className={styles.stageSearchCenterRow}>
                    <form
                      className={styles.stageSearchWrap}
                      onSubmit={e => {
                        e.preventDefault();
                      }}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                        className={styles.stageSearchIcon}
                      >
                        <circle cx="11" cy="11" r="8" />
                        <path d="m21 21-4.3-4.3" />
                      </svg>
                      <input
                        type="text"
                        value={localQuery}
                        onChange={e => setLocalQuery(e.target.value)}
                        placeholder="Search customer, phone, model..."
                        aria-label={`Search ${activeMeta.cardLabel}`}
                        className={styles.stageSearchInput}
                      />
                      {localQuery && (
                        <button
                          type="button"
                          onClick={() => setLocalQuery('')}
                          aria-label="Clear stage search"
                          className={styles.stageSearchClear}
                        >
                          ×
                        </button>
                      )}
                    </form>
                  </div>
                </div>

                {/* Table container holds ONLY column headers and rows (separate flat columns) */}
                <section
                  className={`${styles.drawerPanel} ${activeMeta.panelThemeClass}`}
                  aria-label={`${activeMeta.drawerHeading} table`}
                >
                  {activeItems.length === 0 ? (
                    <div className={styles.emptyState}>
                      {hasSearch
                        ? `No matching files in ${activeMeta.drawerHeading}.`
                        : `No candidates in ${activeMeta.drawerHeading} right now.`}
                    </div>
                  ) : openStage === 'allocation' ? (
                    <div className={styles.tableScroll}>
                      <div className={styles.candidateList}>
                        <div className={`${styles.tableHeader} ${styles.allocationGrid}`} aria-hidden="true">
                          <span>Sl. No.</span>
                          <span>Customer</span>
                          <span>Phone</span>
                          <span>Model</span>
                          <span>Suffix</span>
                          <span>Colour</span>
                          <span>Reg / Priority</span>
                          <span>Payment</span>
                          <span className={styles.thRight}>Actions</span>
                        </div>
                        {activeItems.map((item, idx) => {
                          const paymentTone = item.isPaymentSettled
                            ? 'green'
                            : item.autoPaymentStatus === 'pending_cashier'
                            ? 'amber'
                            : 'default';
                          const allocHref = bookingDetailHref(item.id, 'allocation');
                          const regHref = bookingDetailHref(item.id, 'registration', { open: 'registration' });

                          return (
                            <div key={item.id} className={`${styles.allocationRow} ${styles.allocationGrid}`}>
                              <span className={styles.serialNo}>{idx + 1}</span>
                              <Link href={allocHref} className={styles.cellLink}>
                                <span className={styles.customerName}>{item.customerName}</span>
                              </Link>
                              <Link href={allocHref} className={styles.cellLink}>
                                <span className={styles.cellMono}>{item.mobile || '—'}</span>
                              </Link>
                              <Link href={allocHref} className={styles.cellLink}>
                                <span className={styles.carModel}>{item.model}</span>
                              </Link>
                              <Link href={allocHref} className={styles.cellLink}>
                                <span className={styles.cellText}>{item.suffix || '—'}</span>
                              </Link>
                              <Link href={allocHref} className={styles.cellLink}>
                                <span className={styles.cellText}>{item.colour || '—'}</span>
                              </Link>

                              <div className={styles.pillsBlockLeft}>
                                <RegistrationTypePill
                                  type={item.registrationType}
                                  compact
                                  showMissing
                                />
                                {item.specialRequest && (
                                  <SpecialRequestBadge
                                    active
                                    notes={item.specialRequestNotes}
                                    compact
                                  />
                                )}
                              </div>

                              <div className={styles.paymentSelectWrap}>
                                <InHouseSelect
                                  id={`alloc-pay-${item.id}`}
                                  name={`alloc_payment_${item.id}`}
                                  label={`Payment status for ${item.customerName}`}
                                  compact
                                  size="sm"
                                  tone={paymentTone}
                                  value={item.autoPaymentStatus}
                                  onChange={nextVal => {
                                    if (nextVal !== item.autoPaymentStatus) {
                                      toast.info(
                                        'Payment status auto-updates once Cashier verifies DO, Part Payment, or Full Cash.',
                                      );
                                    }
                                  }}
                                  options={ALLOCATION_PAYMENT_OPTIONS}
                                />
                              </div>

                              <div className={styles.allocationActions}>
                                <button
                                  type="button"
                                  className={styles.addPayBtn}
                                  disabled={!item.canAddPayment}
                                  onClick={() => setPaymentModalItem(item)}
                                  title={
                                    item.canAddPayment
                                      ? 'Record payment and send to Cashier for verification'
                                      : 'Available once booking reaches SM / Allocation'
                                  }
                                >
                                  + Pay
                                </button>

                                {item.isPaymentSettled ? (
                                  <Link href={regHref} className={styles.moveRegBtn}>
                                    Registration →
                                  </Link>
                                ) : (
                                  <button
                                    type="button"
                                    disabled
                                    className={styles.moveRegBtnDisabled}
                                    title="Unlocks once Cashier verifies Bank DO, Part Payment, or Full Cash receipt"
                                  >
                                    Registration →
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : openStage === 'registration' ? (
                    <div className={styles.tableScroll}>
                      <div className={styles.candidateList}>
                        <div className={`${styles.tableHeader} ${styles.registrationGrid}`} aria-hidden="true">
                          <span>Sl. No.</span>
                          <span>Customer</span>
                          <span>Phone</span>
                          <span>Model</span>
                          <span>Suffix</span>
                          <span>Colour</span>
                          <span>VIN</span>
                          <span className={styles.thRight}>Department</span>
                        </div>
                        {activeItems.map((item, idx) => (
                          <Link
                            key={item.id}
                            href={bookingDetailHref(item.id, 'registration')}
                            className={`${styles.registrationRow} ${styles.registrationGrid}`}
                          >
                            <span className={styles.serialNo}>{idx + 1}</span>
                            <span className={styles.customerName}>{item.customerName}</span>
                            <span className={styles.cellMono}>{item.mobile || '—'}</span>
                            <span className={styles.carModel}>{item.model}</span>
                            <span className={styles.cellText}>{item.suffix || '—'}</span>
                            <span className={styles.cellText}>{item.colour || '—'}</span>
                            <div className={styles.vinCell}>
                              {item.allocationRef ? (
                                <span className={styles.vinCode}>{item.allocationRef}</span>
                              ) : (
                                <span className={styles.vinPending}>Pending</span>
                              )}
                            </div>
                            <div className={styles.deptBoxCell} aria-label="Current department owner">
                              {item.registrationDepts.map(dept => (
                                <span
                                  key={dept.key}
                                  className={`${styles.deptBadge} ${DEPT_CLASS_MAP[dept.key]}`}
                                >
                                  <span className={styles.deptDot} aria-hidden="true" />
                                  {dept.label}
                                </span>
                              ))}
                            </div>
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : openStage === 'expected_delivery' ? (
                    <div className={styles.tableScroll}>
                      <div className={styles.candidateList}>
                        <div className={`${styles.tableHeader} ${styles.deliveryGrid}`} aria-hidden="true">
                          <span>Sl. No.</span>
                          <span>Customer</span>
                          <span>Phone</span>
                          <span>Model</span>
                          <span>Suffix</span>
                          <span>Colour</span>
                          <span>Delivery Date</span>
                          <span>Status</span>
                          <span className={styles.thRight}>Schedule</span>
                        </div>
                        {activeItems.map((item, idx) => {
                          const statusTone = item.deliveryReadinessTone || 'pending';
                          const statusClass =
                            statusTone === 'ready'
                              ? styles.deliveryStatus_ready
                              : statusTone === 'gate'
                              ? styles.deliveryStatus_gate
                              : styles.deliveryStatus_pending;
                          const deliveryHref = bookingDetailHref(item.id, 'delivery');
                          const isFrozen = Boolean(item.canViewGatePass);
                          const passNo = item.smGatePassNo || item.gatePassNo || 'Issued';
                          const gatePassHref = `/bookings/${item.id}/print-gate-pass${asParam ? `?as=${encodeURIComponent(asParam)}` : '?as=so'}`;

                          return (
                            <div
                              key={item.id}
                              className={`${styles.deliveryRow} ${styles.deliveryGrid}`}
                              style={isFrozen ? { opacity: 0.74, background: '#f1f5f9' } : undefined}
                            >
                              <span className={styles.serialNo}>{idx + 1}</span>
                              <Link href={deliveryHref} className={styles.cellLink}>
                                <span className={styles.customerName}>{item.customerName}</span>
                              </Link>
                              <Link href={deliveryHref} className={styles.cellLink}>
                                <span className={styles.cellMono}>{item.mobile || '—'}</span>
                              </Link>
                              <Link href={deliveryHref} className={styles.cellLink}>
                                <span className={styles.carModel}>{item.model}</span>
                              </Link>
                              <Link href={deliveryHref} className={styles.cellLink}>
                                <span className={styles.cellText}>{item.suffix || '—'}</span>
                              </Link>
                              <Link href={deliveryHref} className={styles.cellLink}>
                                <span className={styles.cellText}>{item.colour || '—'}</span>
                              </Link>
                              <Link href={deliveryHref} className={styles.cellLink}>
                                <span className={item.deliveryDateDisplay ? styles.deliveryDateVal : styles.deliveryDateMuted}>
                                  {item.deliveryDateDisplay
                                    ? `${item.deliveryDateDisplay}${item.deliveryTime ? ` · ${item.deliveryTime}` : ''}`
                                    : 'Pending'}
                                </span>
                              </Link>

                              <div className={styles.pillsBlockLeft}>
                                {item.deliveryReadinessLabel && (
                                  <span className={`${styles.deliveryStatusPill} ${statusClass}`}>
                                    {item.deliveryReadinessLabel}
                                  </span>
                                )}
                              </div>

                              <div className={styles.pillsBlock}>
                                {isFrozen ? (
                                  <Link
                                    href={gatePassHref}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: 4,
                                      padding: '5px 10px',
                                      borderRadius: 6,
                                      fontSize: 11.5,
                                      fontWeight: 700,
                                      background: '#0f172a',
                                      color: '#ffffff',
                                      textDecoration: 'none',
                                      whiteSpace: 'nowrap',
                                    }}
                                    title={`File Frozen · ${passNo}`}
                                  >
                                    Gate Pass →
                                  </Link>
                                ) : (
                                  <DeliveryScheduleModalButton
                                    bookingId={item.id}
                                    revision={item.revision}
                                    customerName={item.customerName}
                                    orderNumber={item.orderNumber}
                                    modelLabel={[item.model, item.suffix].filter(Boolean).join(' ')}
                                    currentDate={item.deliveryDate || ''}
                                    currentTime={item.deliveryTime || ''}
                                    asRole={asParam || 'so'}
                                    label="Change Date"
                                    compact
                                  />
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className={styles.tableScroll}>
                      <div className={styles.candidateList}>
                        <div className={`${styles.tableHeader} ${styles.totalGrid}`} aria-hidden="true">
                          <span>Sl. No.</span>
                          <span>Customer</span>
                          <span>Phone</span>
                          <span>Model</span>
                          <span>Suffix</span>
                          <span>Colour</span>
                          <span>Registration</span>
                          <span className={styles.thRight}>Priority</span>
                        </div>
                        {activeItems.map((item, idx) => (
                          <Link
                            key={item.id}
                            href={bookingDetailHref(item.id, 'total')}
                            className={`${styles.candidateRow} ${styles.totalGrid}`}
                            style={item.canViewGatePass ? { opacity: 0.72, background: '#f1f5f9' } : undefined}
                          >
                            <span className={styles.serialNo}>{idx + 1}</span>
                            <span className={styles.customerName}>{item.customerName}</span>
                            <span className={styles.cellMono}>{item.mobile || '—'}</span>
                            <span className={styles.carModel}>{item.model}</span>
                            <span className={styles.cellText}>{item.suffix || '—'}</span>
                            <span className={styles.cellText}>{item.colour || '—'}</span>
                            <div className={styles.pillsBlockLeft}>
                              <RegistrationTypePill
                                type={item.registrationType}
                                compact
                                showMissing
                              />
                            </div>
                            <div className={styles.pillsBlock}>
                              {item.canViewGatePass ? (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    fontSize: 11,
                                    fontWeight: 700,
                                    background: '#e2e8f0',
                                    color: '#334155',
                                    border: '1px solid #cbd5e1',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  Gate Pass · Frozen
                                </span>
                              ) : item.specialRequest ? (
                                <SpecialRequestBadge
                                  active
                                  notes={item.specialRequestNotes}
                                  compact
                                />
                              ) : (
                                <span className={styles.cellMuted}>Standard</span>
                              )}
                            </div>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                {openStage === 'total' && filteredPendingIntake.length > 0 && (
                  <div className={styles.pendingIntakeBar}>
                    <button
                      type="button"
                      className={styles.pendingIntakeToggle}
                      aria-expanded={showPendingIntake || hasSearch}
                      onClick={() => setShowPendingIntake(prev => !prev)}
                    >
                      <span>Drafts &amp; Awaiting Cashier ({filteredPendingIntake.length})</span>
                      <span>{showPendingIntake || hasSearch ? '▴' : '▾'}</span>
                    </button>

                    <AnimatePresence initial={false}>
                      {(showPendingIntake || hasSearch) && (
                        <motion.div
                          key="pending-intake-drawer"
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.14 }}
                          className={styles.drawerPanel}
                        >
                          <div className={styles.tableScroll}>
                            <div className={styles.candidateList}>
                              <div className={`${styles.tableHeader} ${styles.totalGrid}`} aria-hidden="true">
                                <span>Sl. No.</span>
                                <span>Customer</span>
                                <span>Phone</span>
                                <span>Model</span>
                                <span>Suffix</span>
                                <span>Colour</span>
                                <span>Registration</span>
                                <span className={styles.thRight}>Intake</span>
                              </div>
                              {filteredPendingIntake.map((item, idx) => (
                                <Link
                                  key={item.id}
                                  href={bookingDetailHref(item.id, 'total')}
                                  className={`${styles.candidateRow} ${styles.totalGrid}`}
                                >
                                  <span className={styles.serialNo}>{idx + 1}</span>
                                  <span className={styles.customerName}>{item.customerName}</span>
                                  <span className={styles.cellMono}>{item.mobile || '—'}</span>
                                  <span className={styles.carModel}>{item.model}</span>
                                  <span className={styles.cellText}>{item.suffix || '—'}</span>
                                  <span className={styles.cellText}>{item.colour || '—'}</span>
                                  <div className={styles.pillsBlockLeft}>
                                    <RegistrationTypePill type={item.registrationType} compact showMissing />
                                  </div>
                                  <div className={styles.pillsBlock}>
                                    {item.stageTag ? (
                                      <span className={styles.stageTagPill}>{item.stageTag}</span>
                                    ) : (
                                      <span className={styles.cellMuted}>Draft</span>
                                    )}
                                  </div>
                                </Link>
                              ))}
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </motion.div>
            )
          )}
        </AnimatePresence>
      </div>

      {mounted &&
        createPortal(
          <AnimatePresence>
            {paymentModalItem && (
              <AllocationPaymentModal
                key={paymentModalItem.id}
                item={paymentModalItem}
                asParam={asParam}
                onClose={() => setPaymentModalItem(null)}
              />
            )}
          </AnimatePresence>,
          document.body,
        )}
    </MotionConfig>
  );
}
