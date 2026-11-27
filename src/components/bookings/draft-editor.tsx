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
  // If id is present (existing saved booking), start in saved display mode; click "Edit" to modify.
  const [isEditing, setIsEditing] = useState(!id);

  if (!isEditing && id) {
    return (
      <div className={`${styles.editor} ${styles.editorSaved}`}>
        {editable && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '16px' }}>
            <button
              type="button"
              onClick={() => setIsEditing(true)}
              className={styles.editButton}
            >
              Edit
            </button>
          </div>
        )}

        <BookingFields data={data} editable={false} suggestions={suggestions} />

        {editable && (
          <div style={{ marginTop: '24px', paddingTop: '18px', borderTop: '1px solid #e2ece5' }}>
            <button
              type="button"
              onClick={() => setIsEditing(true)}
              className={styles.editButton}
            >
              Edit
            </button>
          </div>
        )}
      </div>
    );
  }

  const fields = (
    <>
      {id && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <span style={{ fontSize: '14px', fontWeight: 650, color: 'var(--ink)' }}>Editing Booking Details</span>
          <button type="button" onClick={() => setIsEditing(false)} className={styles.secondaryAction}>
            Cancel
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
