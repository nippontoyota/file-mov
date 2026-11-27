'use client';

import { useState } from 'react';
import { ActionForm } from '@/components/action-form';
import { Icon } from '@/components/workspace/icon';
import { saveBooking } from '@/modules/bookings/actions';
import { type BookingData } from '@/modules/bookings/fields';
import { BookingFields } from './booking-fields';
import type { BookingSuggestions } from '@/modules/bookings/options';
import styles from './booking.module.css';

type Scope = { id: string; label: string };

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
  // If id is present (existing saved booking), start in saved display mode; click "Edit details" to modify.
  const [isEditing, setIsEditing] = useState(!id);

  if (!isEditing && id) {
    return (
      <div className={styles.editor}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', padding: '14px 18px', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '8px', marginBottom: '22px' }}>
          <div>
            <strong style={{ color: '#065f46', fontSize: '14px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#059669" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 6L9 17l-5-5" />
              </svg>
              <span>Order Booking Details Saved</span>
            </strong>
            <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: '#047857' }}>
              Customer data, vehicle preferences, and registration details are saved in the file.
            </p>
          </div>
          {editable && (
            <button
              type="button"
              onClick={() => setIsEditing(true)}
              className={styles.secondaryAction}
              style={{ background: '#ffffff', color: '#065f46', borderColor: '#6ee7b7' }}
            >
              Edit details
            </button>
          )}
        </div>

        <BookingFields data={data} editable={false} suggestions={suggestions} />
      </div>
    );
  }

  const fields = (
    <>
      {id && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <span style={{ fontSize: '14px', fontWeight: 650, color: 'var(--ink)' }}>Editing Booking Details</span>
          <button type="button" onClick={() => setIsEditing(false)} className={styles.secondaryAction}>
            Cancel editing
          </button>
        </div>
      )}
      <input type="hidden" name="membership" value={scopes[0]?.id || ''} />
      <BookingFields data={data} editable={editable} suggestions={suggestions} />
      <div className={styles.note}>
        <Icon name="shield" />
        <span>Saving this section does not sign the file or approve it. SO and TL signatures are recorded separately from typed names.</span>
      </div>
    </>
  );

  return (
    <div className={styles.editor}>
      {editable ? (
        <ActionForm action={saveBooking} label={id ? 'Save changes' : 'Save draft'}>
          <input type="hidden" name="operation" value={crypto.randomUUID()} />
          {id && (
            <>
              <input type="hidden" name="booking" value={id} />
              <input type="hidden" name="revision" value={revision} />
            </>
          )}
          {fields}
        </ActionForm>
      ) : (
        fields
      )}
    </div>
  );
}
