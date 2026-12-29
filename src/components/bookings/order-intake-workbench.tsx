'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  lookupOrderIntake,
  syncCtdmsOrderAction,
} from '@/modules/integrations/actions';
import { DraftEditor } from '@/components/bookings/draft-editor';
import { DatePickerPopover } from '@/components/ui/date-picker-popover';
import { toast } from '@/components/toast';
import type { BookingData } from '@/modules/bookings/fields';
import type { BookingSuggestions } from '@/modules/bookings/options';
import type { SmMonthlyMatrixRow } from '@/modules/bookings/discounts';
import styles from './order-intake-workbench.module.css';

interface PendingCtdmsChip {
  order_id: string;
  customer_name: string | null;
  model: string | null;
  vin_chassis: string | null;
}

interface OrderIntakeWorkbenchProps {
  branchId: string;
  asParam: string;
  initialData: BookingData;
  formKeySuffix: string;
  pendingOrders: PendingCtdmsChip[];
  suggestions: BookingSuggestions;
  scopes: Array<{ id: string; label: string }>;
  soName?: string;
  discountMatrices?: readonly SmMonthlyMatrixRow[];
}

export function OrderIntakeWorkbench({
  branchId,
  asParam,
  initialData,
  formKeySuffix,
  pendingOrders,
  suggestions,
  scopes,
  soName,
  discountMatrices,
}: OrderIntakeWorkbenchProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [orderInput, setOrderInput] = useState(initialData.booking_number || '');
  const [draftData, setDraftData] = useState<BookingData>(initialData);
  const [draftInstanceKey, setDraftInstanceKey] = useState(formKeySuffix);

  const [duplicateBooking, setDuplicateBooking] = useState<{
    id: string;
    state: string;
    customerName: string;
  } | null>(null);
  const [lookupNote, setLookupNote] = useState<string | null>(null);
  const [highlightMissing, setHighlightMissing] = useState(false);
  const [simIndex, setSimIndex] = useState(0);

  // Sync / Import CTDMS Modal state
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [syncOrderId, setSyncOrderId] = useState('');
  const [syncCustomerName, setSyncCustomerName] = useState('');
  const [syncAddress, setSyncAddress] = useState('');
  const [syncPin, setSyncPin] = useState('');
  const [syncDate, setSyncDate] = useState(new Date().toISOString().slice(0, 10));
  const [syncModel, setSyncModel] = useState('Innova HyCross');
  const [syncSuffix, setSyncSuffix] = useState('ZX(7S)');
  const [syncColour, setSyncColour] = useState('Attitude Black');

  const asQuery = asParam ? `?as=${encodeURIComponent(asParam)}` : '';

  function runOrderLookup(targetOrderId: string) {
    const clean = targetOrderId.trim();
    if (!clean) return;
    setLookupNote(null);

    startTransition(async () => {
      const res = await lookupOrderIntake({
        branchId,
        orderId: clean,
        asRole: asParam,
      });

      if (res.error) {
        toast.error(res.error);
        return;
      }

      setDuplicateBooking(res.existingBooking || null);

      if (res.existingBooking) {
        setLookupNote(
          `Order ID ${clean} already has an open file (${res.existingBooking.customerName}, ${res.existingBooking.state.toUpperCase()}).`,
        );
        return;
      }

      const next: BookingData = {
        ...draftData,
        booking_number: res.orderId || clean.toUpperCase(),
      };

      if (res.ctdms) {
        next.booking_number = res.ctdms.order_id;
        if (res.ctdms.customer_name) next.customer_name = res.ctdms.customer_name;
        if (res.ctdms.communication_address) next.communication_address = res.ctdms.communication_address;
        next.contact_person = res.ctdms.contact_person || res.ctdms.customer_name || '';
        if (res.ctdms.mobile) next.mobile = res.ctdms.mobile;
        if (res.ctdms.email) next.email = res.ctdms.email;
        if (res.ctdms.pin) next.pin = res.ctdms.pin;
        if (res.ctdms.booking_date) next.booking_date = res.ctdms.booking_date;
        if (res.ctdms.model) next.model = res.ctdms.model;
        if (res.ctdms.suffix) next.suffix_1 = res.ctdms.suffix;
        if (res.ctdms.colour) next.colour_1 = res.ctdms.colour;
        if (res.ctdms.interior_colour) next.interior_colour = res.ctdms.interior_colour;
        if (res.ctdms.gst_billing === 'yes' || res.ctdms.gst_billing === 'no') {
          next.gst_billing = res.ctdms.gst_billing;
        }
        if (res.ctdms.registration_type === 'permanent' || res.ctdms.registration_type === 'temporary') {
          next.registration_type = res.ctdms.registration_type;
        }
        if (res.ctdms.customer_code) next.customer_code = res.ctdms.customer_code;
        if (res.ctdms.enquiry_number) next.enquiry_number = res.ctdms.enquiry_number;
        if (res.ctdms.tl_name) next.tl_name = res.ctdms.tl_name;
      }

      setDraftData(next);
      setHighlightMissing(true);
      setDraftInstanceKey(`order-${next.booking_number}-${Date.now()}`);

      if (!res.ctdms && !res.stockBlock) {
        setLookupNote(
          `No CTDMS or Stock Blocking entry cached yet for ${clean}. Enter details below or sync CTDMS order.`,
        );
      } else {
        toast.success(`Linked Order ${next.booking_number}`);
      }
    });
  }

  function handleSyncCtdmsOrder(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await syncCtdmsOrderAction({
        branchId,
        orderId: syncOrderId,
        customerName: syncCustomerName,
        communicationAddress: syncAddress,
        pin: syncPin,
        bookingDate: syncDate,
        model: syncModel,
        suffix: syncSuffix,
        colour: syncColour,
        asRole: asParam,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      const createdOrder = syncOrderId.trim().toUpperCase();
      setShowSyncModal(false);
      setOrderInput(createdOrder);
      router.refresh();
      runOrderLookup(createdOrder);
    });
  }

  function handleSimulateOrder() {
    const today = new Date().toISOString().slice(0, 10);
    const seq = 100 + Math.floor(Math.random() * 899);
    const scenarios = [
      {
        customer_name: 'Shiva Sajay',
        communication_address: 'Kakkanad West',
        contact_person: 'Shiva Sajay',
        mobile: '9995228904',
        email: 'shiva.sajay@example.invalid',
        pin: '682030',
        model: 'Innova HyCross',
        suffix_1: 'ZX(O) 7S Hybrid',
        colour_1: 'Blackish Ageha Glass Flake',
        interior_colour: 'Dark Chestnut Quilted Leather',
        gst_billing: 'no' as const,
        registration_type: 'permanent' as const,
        tl_name: 'Team Leader',
      },
      {
        customer_name: 'Arjun Krishnan',
        communication_address: '14/212, Silver Oak Villa, Edappally, Ernakulam',
        contact_person: 'Arjun Krishnan',
        mobile: '9847011223',
        email: 'arjun.krishnan@example.invalid',
        pin: '682024',
        model: 'Glanza',
        suffix_1: 'G AMT',
        colour_1: 'Insta Blue',
        interior_colour: 'Dual-Tone Black & Bordeaux',
        gst_billing: 'no' as const,
        registration_type: 'permanent' as const,
        tl_name: 'Team Leader',
      },
      {
        customer_name: 'Malabar Engineering Works Pvt Ltd',
        communication_address: 'Plot 28, HMT Industrial Estate, Kalamassery, Ernakulam',
        contact_person: 'Rajesh Kurian',
        mobile: '9847088990',
        email: 'fleet@example.invalid',
        pin: '683104',
        model: 'Innova Crysta',
        suffix_1: 'GX+ 7S MT',
        colour_1: 'Super White',
        interior_colour: 'Black Fabric',
        gst_billing: 'yes' as const,
        registration_type: 'permanent' as const,
        tl_name: 'Team Leader',
      },
    ];

    const pick = scenarios[simIndex % scenarios.length];
    const generatedOrderId = orderInput.trim()
      ? orderInput.trim().toUpperCase()
      : `ORD26100${seq}`;
    const customerCode = String(73600 + (seq % 399));
    const enquiryNo = `ENQ2603309${seq}`;

    setSimIndex((prev) => prev + 1);
    setOrderInput(generatedOrderId);
    setDuplicateBooking(null);
    setLookupNote(null);

    setDraftData({
      booking_number: generatedOrderId,
      booking_date: today,
      enquiry_number: enquiryNo,
      customer_code: customerCode,
      tl_name: pick.tl_name,
      gst_billing: pick.gst_billing,
      registration_type: pick.registration_type,
      customer_name: pick.customer_name,
      mobile: pick.mobile,
      email: pick.email,
      contact_person: pick.contact_person,
      pin: pick.pin,
      communication_address: pick.communication_address,
      model: pick.model,
      suffix_1: pick.suffix_1,
      colour_1: pick.colour_1,
      interior_colour: pick.interior_colour,
      registration_same: 'yes',
    });
    setHighlightMissing(true);
    setDraftInstanceKey(`sim-${generatedOrderId}-${Date.now()}`);
    toast.success(`Populated customer & vehicle preferences (${generatedOrderId})`);
  }

  return (
    <div className={styles.wrap}>
      {/* Three-Platform Order ID Sync Bar */}
      <section className={styles.syncCard} aria-label="Link Order ID from CTDMS and Stock Blocking">
        <div className={styles.syncHeader}>
          <div className={styles.syncTitleGroup}>
            <h2>Link by Order ID (CTDMS &amp; Stock Blocking)</h2>
          </div>
          <button
            type="button"
            onClick={() => setShowSyncModal(true)}
            className={styles.outlineBtn}
          >
            + Sync CTDMS Order
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            runOrderLookup(orderInput);
          }}
          className={styles.lookupBar}
        >
          <input
            type="text"
            value={orderInput}
            onChange={(e) => setOrderInput(e.target.value.toUpperCase())}
            placeholder="Enter Order ID (e.g. ORD261001244)"
            className={styles.orderInput}
            aria-label="Order ID"
          />
          <button
            type="submit"
            disabled={isPending || !orderInput.trim()}
            className={styles.fetchBtn}
          >
            {isPending ? 'Checking...' : 'Fetch Order'}
          </button>
          <button
            type="button"
            onClick={handleSimulateOrder}
            disabled={isPending}
            className={styles.simulateBtn}
            title="Temporary preview: simulates ideal auto-fill from CTDMS and Stock Blocking"
          >
            Simulate Fill
          </button>
        </form>

        {pendingOrders.length > 0 && (
          <div className={styles.queueChips}>
            <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--muted)' }}>
              Synced CTDMS Orders:
            </span>
            {pendingOrders.map((o) => (
              <button
                key={o.order_id}
                type="button"
                className={styles.queueChip}
                onClick={() => {
                  setOrderInput(o.order_id);
                  runOrderLookup(o.order_id);
                }}
              >
                <span className={styles.mono}>{o.order_id}</span>
                <span>{o.customer_name || o.model || 'Order'}</span>
                {o.vin_chassis && <span className={styles.chipVin}>VIN Ready</span>}
              </button>
            ))}
          </div>
        )}

        {duplicateBooking && (
          <div className={`${styles.statusStrip} ${styles.stripRed}`}>
            <span>
              <strong>Duplicate Order ID:</strong> {lookupNote}
            </span>
            <Link
              href={`/bookings/${duplicateBooking.id}${asQuery}`}
              className={styles.outlineBtn}
              style={{ textDecoration: 'none' }}
            >
              Open Existing File →
            </Link>
          </div>
        )}

        {!duplicateBooking && lookupNote && (
          <div className={`${styles.statusStrip} ${styles.stripAmber}`}>
            <span>{lookupNote}</span>
          </div>
        )}
      </section>

      {/* Core Booking Draft Form */}
      <DraftEditor
        key={draftInstanceKey}
        data={draftData}
        suggestions={suggestions}
        scopes={scopes}
        soName={soName}
        highlightMissing={highlightMissing}
        discountMatrices={discountMatrices}
      />

      {/* Sync / Import Single CTDMS Order Modal */}
      {showSyncModal && (
        <div
          className={styles.modalOverlay}
          role="dialog"
          aria-modal="true"
          onClick={() => setShowSyncModal(false)}
        >
          <form
            className={styles.modalCard}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSyncCtdmsOrder}
          >
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 750 }}>
              Sync CTDMS Booking Order
            </h3>
            <p style={{ margin: 0, fontSize: '12.5px', color: 'var(--muted)' }}>
              Stage a CTDMS order so SOs can open the file by Order ID without re-typing details.
            </p>

            <div className={styles.modalGrid2}>
              <label className={styles.modalField}>
                Order ID *
                <input
                  required
                  value={syncOrderId}
                  onChange={(e) => setSyncOrderId(e.target.value.toUpperCase())}
                  placeholder="ORD261001244"
                  className={`${styles.modalInput} ${styles.mono}`}
                />
              </label>
              <div className={styles.modalField}>
                <span>Booking Date</span>
                <div style={{ marginTop: '4px' }}>
                  <DatePickerPopover
                    label="Booking Date"
                    value={syncDate}
                    onChange={setSyncDate}
                    placeholder="Pick booking date"
                  />
                </div>
              </div>
            </div>

            <label className={styles.modalField}>
              Customer Name *
              <input
                required
                value={syncCustomerName}
                onChange={(e) => setSyncCustomerName(e.target.value)}
                placeholder="Customer Full Name"
                className={styles.modalInput}
              />
            </label>

            <div className={styles.modalGrid2}>
              <label className={styles.modalField}>
                Address
                <input
                  value={syncAddress}
                  onChange={(e) => setSyncAddress(e.target.value)}
                  placeholder="House / Street / Locality"
                  className={styles.modalInput}
                />
              </label>
              <label className={styles.modalField}>
                PIN Code
                <input
                  value={syncPin}
                  onChange={(e) => setSyncPin(e.target.value)}
                  placeholder="682033"
                  className={styles.modalInput}
                />
              </label>
            </div>

            <div className={styles.modalGrid2}>
              <label className={styles.modalField}>
                Model
                <input
                  value={syncModel}
                  onChange={(e) => setSyncModel(e.target.value)}
                  className={styles.modalInput}
                />
              </label>
              <label className={styles.modalField}>
                Suffix / Colour
                <input
                  value={`${syncSuffix}${syncColour ? ` · ${syncColour}` : ''}`}
                  onChange={(e) => {
                    const [s, c] = e.target.value.split('·').map((x) => x.trim());
                    setSyncSuffix(s || '');
                    setSyncColour(c || '');
                  }}
                  placeholder="ZX(7S) · Attitude Black"
                  className={styles.modalInput}
                />
              </label>
            </div>

            <div className={styles.modalActions}>
              <button
                type="button"
                onClick={() => setShowSyncModal(false)}
                className={styles.outlineBtn}
              >
                Cancel
              </button>
              <button type="submit" disabled={isPending} className={styles.fetchBtn}>
                {isPending ? 'Syncing...' : 'Sync Order & Auto-Fill'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
