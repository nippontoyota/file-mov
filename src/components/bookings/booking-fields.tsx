'use client';

import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { motion, MotionConfig } from 'framer-motion';
import { SearchSelect } from '@/components/search-select';
import { DatePickerPopover } from '@/components/ui/date-picker-popover';
import { RegistrationTypePill } from '@/components/workspace/registration-type-pill';
import { useBankBranchRegistry } from '@/lib/bank-branch-store';
import { bookingFields, bookingGroups, registrationCopies, type BookingData } from '@/modules/bookings/fields';
import { DiscountBreakdownBox } from './discount-breakdown-box';
import { resolveDiscountBoxCatalog, type SmMonthlyMatrixRow } from '@/modules/bookings/discounts';
import { requiredBookingFields } from '@/modules/bookings/documents';
import {
  toyotaModels,
  modelColours,
  modelSuffixes,
  modelInteriors,
  nomineeRelationOptions,
  defaultColourChoices,
  defaultSuffixChoices,
  defaultInteriorChoices,
  type BookingSuggestions,
} from '@/modules/bookings/options';
import styles from './booking.module.css';

export type BookingGroupName = (typeof bookingGroups)[number];

const SO_EXPECTED_FIELD_KEYS = new Set([
  ...Object.keys(requiredBookingFields),
  'mobile',
  'tl_name',
  'gst_billing',
  'registration_type',
  'purchase_mode',
  'nominee_name',
  'likely_delivery_date',
]);

const FIELD_SPANS: Record<string, { lg: number; md: number }> = {
  booking_number: { lg: 4, md: 4 },
  booking_date: { lg: 4, md: 4 },
  enquiry_number: { lg: 4, md: 4 },
  customer_code: { lg: 4, md: 4 },
  tl_name: { lg: 5, md: 4 },
  gst_billing: { lg: 3, md: 2 },
  registration_type: { lg: 7, md: 6 },
  customer_name: { lg: 6, md: 6 },
  mobile: { lg: 4, md: 6 },
  email: { lg: 6, md: 6 },
  contact_person: { lg: 5, md: 4 },
  pin: { lg: 3, md: 2 },
  communication_address: { lg: 24, md: 12 },
  model: { lg: 6, md: 6 },
  suffix_1: { lg: 6, md: 6 },
  colour_1: { lg: 7, md: 6 },
  interior_colour: { lg: 5, md: 6 },
  purchase_mode: { lg: 5, md: 4 },
  financier_name: { lg: 5, md: 4 },
  financier_branch: { lg: 4, md: 4 },
  nominee_name: { lg: 5, md: 4 },
  nominee_relation: { lg: 5, md: 4 },
  requested_discount: { lg: 3, md: 6 },
  existing_customer: { lg: 3, md: 6 },
  likely_delivery_date: { lg: 4, md: 6 },
  discount_notes: { lg: 24, md: 12 },
  registration_name: { lg: 8, md: 6 },
  registration_pin: { lg: 3, md: 6 },
  registration_model: { lg: 5, md: 4 },
  registration_suffix: { lg: 4, md: 4 },
  registration_colour: { lg: 4, md: 4 },
  registration_address: { lg: 24, md: 12 },
};

export function BookingFields({
  data,
  editable,
  suggestions,
  groups = bookingGroups,
  highlightMissing = false,
  vehicleActionSlot,
  hideGroupHeading = false,
  discountMatrices,
}: {
  data: BookingData;
  editable: boolean;
  suggestions: BookingSuggestions;
  groups?: readonly BookingGroupName[];
  highlightMissing?: boolean;
  vehicleActionSlot?: ReactNode;
  hideGroupHeading?: boolean;
  discountMatrices?: readonly SmMonthlyMatrixRow[];
}) {
  const uid = useId();
  const [values, setValues] = useState(data);
  const [same, setSame] = useState(data.registration_same === 'yes');
  const [prevData, setPrevData] = useState(data);

  if (data !== prevData) {
    setPrevData(data);
    setValues(data);
    setSame(data.registration_same === 'yes');
  }

  const effective = { ...values };
  if (same) {
    for (const [target, source] of Object.entries(registrationCopies)) {
      effective[target as keyof BookingData] = values[source] || '';
    }
  }

  function update(key: keyof BookingData, value: string) {
    setValues(previous => ({ ...previous, [key]: value }));
  }

  const { bankOptions, branchOptions, rememberBank, rememberBranch } = useBankBranchRegistry({
    serverBanks: suggestions.financier_name || [],
    serverBranches: suggestions.financier_branch || [],
    selectedBank: effective.financier_name || '',
  });

  function choices(key: string) {
    if (key === 'model' || key === 'registration_model') {
      return [...new Set([...toyotaModels, ...(suggestions.model || [])])];
    }
    if (key === 'interior_colour') {
      const selectedModel = effective.model || '';
      const base = modelInteriors[selectedModel] || defaultInteriorChoices;
      return [...new Set([...base, ...(suggestions.interior_colour || [])])];
    }
    if (key.includes('colour')) {
      const selectedModel = effective[key === 'registration_colour' ? 'registration_model' : 'model'] || '';
      const base = modelColours[selectedModel] || defaultColourChoices;
      return [
        ...new Set([
          ...base,
          ...(suggestions[key] || []),
          ...(suggestions.colour_1 || []),
        ]),
      ];
    }
    if (key.includes('suffix')) {
      const selectedModel = effective[key === 'registration_suffix' ? 'registration_model' : 'model'] || '';
      const base = modelSuffixes[selectedModel] || defaultSuffixChoices;
      return [...new Set([...base, ...(suggestions.suffix_1 || []), ...(suggestions.registration_suffix || [])])];
    }
    if (key === 'financier_name') {
      return bankOptions;
    }
    if (key === 'financier_branch') {
      return branchOptions;
    }
    if (key === 'nominee_relation') {
      return [...new Set([...nomineeRelationOptions, ...(suggestions.nominee_relation || [])])];
    }
    return suggestions[key] || [];
  }

  const includesRegistration = groups.includes('Registration details');

  const isFieldMissing = (key: string, val: string) => {
    if (!editable || !highlightMissing) return false;
    if (SO_EXPECTED_FIELD_KEYS.has(key)) return !val.trim();
    if (
      key === 'financier_name' &&
      (effective.purchase_mode === 'in_house_finance' || effective.purchase_mode === 'own_finance')
    ) {
      return !val.trim();
    }
    return false;
  };

  return (
    <>
      {includesRegistration && <input type="hidden" name="registration_same" value={same ? 'yes' : 'no'} />}
      {groups.map(group => (
        <section key={group} className={styles.section}>
          {!hideGroupHeading && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
              <h2>{group}</h2>
              {group === 'Vehicle preferences' && vehicleActionSlot}
            </div>
          )}
          {group === 'File details' && <p>Order ID is the single unique identifier matching CTDMS and Stock Blocking across the branch.</p>}
          {group === 'Booking customer' && <p>Auto-filled from CTDMS when linked by Order ID, or review before sending to TL.</p>}
          {group === 'Vehicle preferences' && <p>Model, suffix, and colour synced from booking order. Chassis / VIN attaches from Stock Blocking.</p>}
          {group === 'Registration details' && (
            <>
              <label className={styles.confirm}>
                <input type="checkbox" checked={same} onChange={event => setSame(event.target.checked)} disabled={!editable} />
                Registration details are the same as booking details
              </label>
              <p>
                {same
                  ? 'Uses the booking name, address, PIN, model, suffix and colour. Updates follow the booking details above.'
                  : 'Optional for Sales review. Enter registered owner details now or leave for Back Office Form 20.'}
              </p>
            </>
          )}
          <div className={styles.fields}>
            {bookingFields.filter(f => f.group === group).map(field => {
              if (field.key === 'requested_discount') {
                const resolvedCatalog = resolveDiscountBoxCatalog({
                  matrices: discountMatrices,
                  model: effective.model,
                  suffix: effective.suffix_1,
                });
                const thresholdHints = resolvedCatalog.matchedMatrix
                  ? {
                      soLimit: resolvedCatalog.matchedMatrix.so_limit,
                      tlLimit: resolvedCatalog.matchedMatrix.tl_limit,
                      matrixLabel: `${resolvedCatalog.matchedMatrix.model}${resolvedCatalog.matchedMatrix.suffix ? ` · ${resolvedCatalog.matchedMatrix.suffix}` : ''}`,
                    }
                  : null;
                return (
                  <div
                    key={field.key}
                    className={styles.fieldCell}
                    style={{ '--span-lg': '24', '--span-md': '12' } as CSSProperties}
                  >
                    <DiscountBreakdownBox
                      defaultValue={effective.discount_items}
                      legacyTotal={effective.requested_discount}
                      editable={editable}
                      itemsInputName="discount_items"
                      totalInputName="requested_discount"
                      title="Discount Box (SO Requested Schemes)"
                      topCatalog={resolvedCatalog.topEntries}
                      extraCatalog={resolvedCatalog.extraEntries}
                      thresholdHints={thresholdHints}
                    />
                  </div>
                );
              }
              const multiline = 'type' in field && field.type === 'textarea';
              const readOnly = !editable || (group === 'Registration details' && same);
              const options = 'options' in field
                ? [
                    ...(field.key === 'registration_type' ? [] : [{ value: '', label: 'Not recorded' }]),
                    ...field.options.map(([value, label]) => ({ value, label })),
                  ]
                : choices(field.key).map(value => ({ value, label: value }));
              const suggest = ['model', 'suffix_1', 'colour_1', 'interior_colour', 'tl_name', 'financier_name', 'financier_branch', 'nominee_relation', 'registration_model', 'registration_suffix', 'registration_colour'].includes(field.key);
              const value = effective[field.key] || '';
              const isRequiredField = Object.prototype.hasOwnProperty.call(requiredBookingFields, field.key);
              const fieldPlaceholders: Record<string, string> = {
                booking_number: 'e.g. ORD261001244',
                enquiry_number: 'e.g. ENQ-NT-261001',
                customer_code: 'e.g. 73642',
                mobile: 'e.g. 9847013013',
                email: 'e.g. customer@example.com',
                nominee_name: 'e.g. Full name of nominee',
                financier_name: 'Select bank or financier',
                financier_branch: 'Type branch or pick saved',
              };
              const span = FIELD_SPANS[field.key] || { lg: 8, md: 6 };
              const missing = isFieldMissing(field.key, value);

              if (field.key === 'registration_type') {
                const isPerm = value === 'permanent';
                const isTemp = value === 'temporary';
                return (
                  <div
                    key={field.key}
                    role="group"
                    aria-label={field.label}
                    className={`${styles.fieldCell} ${missing ? styles.fieldCellMissing : ''}`}
                    style={{ '--span-lg': String(span.lg), '--span-md': String(span.md) } as CSSProperties}
                  >
                    <span className={styles.fieldCellHead}>
                      <span>
                        {field.label}
                        {editable && <strong className={styles.requiredStar} aria-hidden="true">*</strong>}
                      </span>
                      {missing && <span className={styles.missedBadge}>Missed</span>}
                    </span>
                    <input type="hidden" name={field.key} value={value} />
                    {readOnly ? (
                      <div style={{ marginTop: '5px', minHeight: '38px', display: 'flex', alignItems: 'center' }}>
                        <RegistrationTypePill type={value} showMissing />
                      </div>
                    ) : (
                      <MotionConfig reducedMotion="user">
                        <div className={`${styles.regTypeTrack} ${missing ? styles.regTypeTrackMissing : ''}`}>
                          <button
                            type="button"
                            aria-pressed={isPerm}
                            className={`${styles.regTypeSegBtn} ${isPerm ? styles.regTypeSegBtnActivePerm : ''}`}
                            onClick={() => update('registration_type', 'permanent')}
                          >
                            {isPerm && (
                              <motion.span
                                layoutId={`reg-type-pill-${uid}`}
                                className={`${styles.regTypePillBg} ${styles.regTypePillBgPerm}`}
                                transition={{ type: 'spring', stiffness: 480, damping: 36, mass: 0.65 }}
                                aria-hidden="true"
                              />
                            )}
                            <span className={styles.regTypeSegLabel}>Permanent</span>
                          </button>

                          <button
                            type="button"
                            aria-pressed={isTemp}
                            className={`${styles.regTypeSegBtn} ${isTemp ? styles.regTypeSegBtnActiveTemp : ''}`}
                            onClick={() => update('registration_type', 'temporary')}
                          >
                            {isTemp && (
                              <motion.span
                                layoutId={`reg-type-pill-${uid}`}
                                className={`${styles.regTypePillBg} ${styles.regTypePillBgTemp}`}
                                transition={{ type: 'spring', stiffness: 480, damping: 36, mass: 0.65 }}
                                aria-hidden="true"
                              />
                            )}
                            <span className={styles.regTypeSegLabel}>Temporary</span>
                          </button>
                        </div>
                      </MotionConfig>
                    )}
                  </div>
                );
              }

              if ('type' in field && field.type === 'date') {
                return (
                  <div
                    key={field.key}
                    className={`${styles.fieldCell} ${missing ? styles.fieldCellMissing : ''}`}
                    style={
                      {
                        '--span-lg': String(span.lg),
                        '--span-md': String(span.md),
                      } as CSSProperties
                    }
                  >
                    <span className={styles.fieldCellHead}>
                      <span>
                        {field.label}
                        {editable && isRequiredField && <strong className={styles.requiredStar} aria-hidden="true">*</strong>}
                      </span>
                      {missing && <span className={styles.missedBadge}>Missed</span>}
                    </span>
                    <div style={{ marginTop: '5px' }}>
                      <DatePickerPopover
                        name={field.key}
                        label={field.label}
                        value={value}
                        onChange={(next) => update(field.key, next)}
                        disabled={readOnly}
                        missing={missing}
                        placeholder="Pick a date"
                      />
                    </div>
                  </div>
                );
              }

              return (
                <label
                  key={field.key}
                  className={`${styles.fieldCell} ${multiline ? styles.wide : ''} ${missing ? styles.fieldCellMissing : ''}`}
                  style={
                    {
                      '--span-lg': String(span.lg),
                      '--span-md': String(span.md),
                    } as CSSProperties
                  }
                >
                  <span className={styles.fieldCellHead}>
                    <span>
                      {field.label}
                      {editable && isRequiredField && <strong className={styles.requiredStar} aria-hidden="true">*</strong>}
                    </span>
                    {missing && <span className={styles.missedBadge}>Missed</span>}
                  </span>
                  {!readOnly && ('options' in field || suggest) ? (
                    <SearchSelect
                      name={field.key}
                      label={field.label}
                      options={options}
                      allowCustom={!('options' in field)}
                      value={value}
                      placeholder={fieldPlaceholders[field.key]}
                      onChange={v => update(field.key, v)}
                      onAddCustom={
                        field.key === 'financier_branch'
                          ? (branch) => rememberBranch(effective.financier_name || '', branch)
                          : field.key === 'financier_name'
                          ? rememberBank
                          : undefined
                      }
                      missing={missing}
                    />
                  ) : multiline ? (
                    <textarea aria-label={field.label} name={field.key} value={value} onChange={event => update(field.key, event.target.value)} maxLength={2000} rows={2} readOnly={readOnly} disabled={!editable} />
                  ) : (
                      <input
                        aria-label={field.label}
                        name={field.key}
                        value={'options' in field && readOnly ? field.options.find(([v]) => v === value)?.[1] || 'Not recorded' : value}
                        onChange={event => update(field.key, event.target.value)}
                        type={'type' in field ? field.type : 'text'}
                        placeholder={fieldPlaceholders[field.key]}
                        maxLength={200}
                        readOnly={readOnly}
                        disabled={!editable}
                        autoComplete="off"
                      />
                  )}
                </label>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}
