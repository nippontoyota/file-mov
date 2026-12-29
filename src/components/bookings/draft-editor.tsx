'use client';

import { useState, type ReactNode } from 'react';
import { ActionForm } from '@/components/action-form';
import { saveBooking } from '@/modules/bookings/actions';
import { bookingFields, type BookingData } from '@/modules/bookings/fields';
import { requiredBookingFields } from '@/modules/bookings/documents';
import { BookingFields, type BookingGroupName } from './booking-fields';
import { ChangeVehicleModal } from './change-vehicle-modal';
import type { BookingSuggestions } from '@/modules/bookings/options';
import type { SmMonthlyMatrixRow } from '@/modules/bookings/discounts';
import styles from './booking.module.css';

type Scope = { id: string; label: string };

const BOOKING_DETAILS_GROUPS: readonly BookingGroupName[] = [
  'File details',
  'Booking customer',
  'Vehicle preferences',
];

const DEAL_DISCOUNT_GROUPS: readonly BookingGroupName[] = ['Deal & discount'];

function HiddenPreservedFields({
  data,
  excludeGroups,
}: {
  data: BookingData;
  excludeGroups: readonly BookingGroupName[];
}) {
  return (
    <>
      <input type="hidden" name="registration_same" value={data.registration_same === 'yes' ? 'yes' : 'no'} />
      {!excludeGroups.includes('Deal & discount') && (
        <input type="hidden" name="discount_items" value={data.discount_items || ''} />
      )}
      {bookingFields
        .filter((f) => !excludeGroups.includes(f.group))
        .map((f) => (
          <input key={f.key} type="hidden" name={f.key} value={data[f.key] || ''} />
        ))}
    </>
  );
}

export function DraftEditor({
  data = {},
  id,
  revision,
  scopes,
  editable = true,
  suggestions = {},
  highlightMissing = false,
  canRequestVehicleChange = false,
  hasPendingVehicleChange = false,
  obfPreviewSlot,
  discountMatrices,
}: {
  data?: BookingData;
  id?: string;
  revision?: number;
  scopes: Scope[];
  soName?: string;
  editable?: boolean;
  suggestions?: BookingSuggestions;
  highlightMissing?: boolean;
  canRequestVehicleChange?: boolean;
  hasPendingVehicleChange?: boolean;
  obfPreviewSlot?: ReactNode;
  discountMatrices?: readonly SmMonthlyMatrixRow[];
}) {
  const hasMissingRequired = Boolean(
    id &&
      editable &&
      Object.keys(requiredBookingFields).some((k) => !String(data[k as keyof BookingData] || '').trim()),
  );
  const [isEditingCore, setIsEditingCore] = useState(!id || hasMissingRequired);
  const [prevRevision, setPrevRevision] = useState(revision);
  const [coreOp, setCoreOp] = useState(() => crypto.randomUUID());

  if (id && revision !== prevRevision) {
    setPrevRevision(revision);
    setIsEditingCore(false);
    setCoreOp(crypto.randomUUID());
  }

  // New Booking: Booking Details only -> Save (Deal & discount + KYC + Cashier appear once saved)
  if (!id) {
    return (
      <div className={styles.editor}>
        <ActionForm action={saveBooking} label="Save" centerSubmit>
          <input type="hidden" name="operation" value={coreOp} />
          <input type="hidden" name="membership" value={scopes[0]?.id || ''} />
          <HiddenPreservedFields data={data} excludeGroups={BOOKING_DETAILS_GROUPS} />
          <BookingFields
            data={data}
            editable={editable}
            suggestions={suggestions}
            groups={BOOKING_DETAILS_GROUPS}
            highlightMissing={highlightMissing}
            discountMatrices={discountMatrices}
          />
        </ActionForm>
      </div>
    );
  }

  return (
    <div className={`${styles.editor} ${!isEditingCore ? styles.editorSaved : ''}`}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          marginBottom: '18px',
          paddingBottom: '14px',
          borderBottom: '1px solid #e2ece5',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <strong style={{ fontSize: '16px', color: 'var(--ink)' }}>Booking Details</strong>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {obfPreviewSlot}
          {editable && !isEditingCore && (
            <button
              type="button"
              onClick={() => setIsEditingCore(true)}
              className={styles.editButton}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
              <span>Edit</span>
            </button>
          )}
          {editable && isEditingCore && (
            <button
              type="button"
              onClick={() => setIsEditingCore(false)}
              className={styles.secondaryAction}
            >
              Cancel
            </button>
          )}
        </div>
      </div>

      {!isEditingCore ? (
        <BookingFields
          data={data}
          editable={false}
          suggestions={suggestions}
          groups={BOOKING_DETAILS_GROUPS}
          discountMatrices={discountMatrices}
        />
      ) : (
        <ActionForm action={saveBooking} label="Save Booking Details" centerSubmit>
          <input type="hidden" name="operation" value={coreOp} />
          <input type="hidden" name="booking" value={id} />
          <input type="hidden" name="revision" value={revision} />
          <input type="hidden" name="membership" value={scopes[0]?.id || ''} />
          <HiddenPreservedFields data={data} excludeGroups={BOOKING_DETAILS_GROUPS} />
          <BookingFields
            data={data}
            editable={editable}
            suggestions={suggestions}
            groups={BOOKING_DETAILS_GROUPS}
            highlightMissing={Boolean(editable)}
            vehicleActionSlot={
              canRequestVehicleChange ? (
                <ChangeVehicleModal
                  bookingId={id}
                  currentModel={data.model}
                  currentSuffix={data.suffix_1}
                  currentColour={data.colour_1}
                  currentInterior={data.interior_colour}
                  hasPendingRequest={hasPendingVehicleChange}
                />
              ) : undefined
            }
          />
        </ActionForm>
      )}
    </div>
  );
}

export function DealDiscountEditor({
  data = {},
  id,
  revision,
  scopes,
  editable = true,
  suggestions = {},
  discountMatrices,
}: {
  data?: BookingData;
  id: string;
  revision: number;
  scopes: Scope[];
  editable?: boolean;
  suggestions?: BookingSuggestions;
  discountMatrices?: readonly SmMonthlyMatrixRow[];
}) {
  const hasDealValues = Boolean(
    data.purchase_mode ||
      data.financier_name ||
      data.financier_branch ||
      data.nominee_name ||
      data.likely_delivery_date ||
      Number(data.requested_discount || 0) > 0,
  );
  const [isEditingDeal, setIsEditingDeal] = useState(editable && !hasDealValues);
  const [prevRevision, setPrevRevision] = useState(revision);
  const [dealOp, setDealOp] = useState(() => crypto.randomUUID());

  if (revision !== prevRevision) {
    setPrevRevision(revision);
    setIsEditingDeal(false);
    setDealOp(crypto.randomUUID());
  }

  return (
    <div className={`${styles.editor} ${!isEditingDeal ? styles.editorSaved : ''}`} style={{ marginTop: '4px' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          marginBottom: '12px',
          flexWrap: 'wrap',
        }}
      >
        <h2
          style={{
            margin: 0,
            fontSize: '16px',
            fontWeight: 750,
            letterSpacing: '-0.015em',
            color: '#0f766e',
          }}
        >
          Deal &amp; discount
        </h2>

        {editable && !isEditingDeal && (
          <button
            type="button"
            onClick={() => setIsEditingDeal(true)}
            className={styles.editButton}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
            </svg>
            <span>Edit</span>
          </button>
        )}
        {editable && isEditingDeal && (
          <button
            type="button"
            onClick={() => setIsEditingDeal(false)}
            className={styles.secondaryAction}
          >
            Cancel
          </button>
        )}
      </div>

      {!isEditingDeal ? (
        <BookingFields
          data={data}
          editable={false}
          suggestions={suggestions}
          groups={DEAL_DISCOUNT_GROUPS}
          hideGroupHeading
          discountMatrices={discountMatrices}
        />
      ) : (
        <ActionForm action={saveBooking} label="Save Deal & Discount" centerSubmit>
          <input type="hidden" name="operation" value={dealOp} />
          <input type="hidden" name="booking" value={id} />
          <input type="hidden" name="revision" value={revision} />
          <input type="hidden" name="membership" value={scopes[0]?.id || ''} />
          <HiddenPreservedFields data={data} excludeGroups={DEAL_DISCOUNT_GROUPS} />
          <BookingFields
            data={data}
            editable={editable}
            suggestions={suggestions}
            groups={DEAL_DISCOUNT_GROUPS}
            hideGroupHeading
            discountMatrices={discountMatrices}
          />
        </ActionForm>
      )}
    </div>
  );
}
