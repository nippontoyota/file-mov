'use client';

import { useState } from 'react';
import { ActionForm } from '@/components/action-form';
import { Icon } from '@/components/workspace/icon';
import { saveBooking } from '@/modules/bookings/actions';
import { bookingFields, type BookingData } from '@/modules/bookings/fields';
import { BookingFields, type BookingGroupName } from './booking-fields';
import type { BookingSuggestions } from '@/modules/bookings/options';
import styles from './booking.module.css';

type Scope = { id: string; label: string };

const CORE_GROUPS: readonly BookingGroupName[] = ['File details', 'Booking customer', 'Vehicle preferences'];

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
      {bookingFields
        .filter(f => !excludeGroups.includes(f.group))
        .map(f => (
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
}: {
  data?: BookingData;
  id?: string;
  revision?: number;
  scopes: Scope[];
  soName?: string;
  editable?: boolean;
  suggestions?: BookingSuggestions;
}) {
  // Initial new booking opens core form directly; existing saved draft starts locked with top Edit button.
  const [isEditingCore, setIsEditingCore] = useState(!id);
  const [prevRevision, setPrevRevision] = useState(revision);
  const [coreOp, setCoreOp] = useState(() => crypto.randomUUID());

  if (id && revision !== prevRevision) {
    setPrevRevision(revision);
    setIsEditingCore(false);
    setCoreOp(crypto.randomUUID());
  }

  // New Booking: Core fields first -> Save draft (Registration deferred for later)
  if (!id) {
    return (
      <div className={styles.editor}>
        <ActionForm action={saveBooking} label="Save draft">
          <input type="hidden" name="operation" value={coreOp} />
          <input type="hidden" name="membership" value={scopes[0]?.id || ''} />
          <HiddenPreservedFields data={data} excludeGroups={CORE_GROUPS} />
          <BookingFields data={data} editable={editable} suggestions={suggestions} groups={CORE_GROUPS} />
          <div className={styles.note}>
            <Icon name="shield" />
            <span>Saving this section does not sign the file or approve it. SO and TL signatures are recorded separately from typed names.</span>
          </div>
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

        {editable && !isEditingCore && (
          <button
            type="button"
            onClick={() => setIsEditingCore(true)}
            className={styles.editButton}
          >
            Edit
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

      {!isEditingCore ? (
        <BookingFields data={data} editable={false} suggestions={suggestions} groups={CORE_GROUPS} />
      ) : (
        <ActionForm action={saveBooking} label="Save changes">
          <input type="hidden" name="operation" value={coreOp} />
          <input type="hidden" name="booking" value={id} />
          <input type="hidden" name="revision" value={revision} />
          <input type="hidden" name="membership" value={scopes[0]?.id || ''} />
          <HiddenPreservedFields data={data} excludeGroups={CORE_GROUPS} />
          <BookingFields data={data} editable={editable} suggestions={suggestions} groups={CORE_GROUPS} />
        </ActionForm>
      )}
    </div>
  );
}
