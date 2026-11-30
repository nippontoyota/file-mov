'use client';

import { useState, useEffect } from 'react';
import type { Json } from '@/lib/database.types';
import { bookingData, type BookingData } from '@/modules/bookings/fields';
import { getDefaultForm20Data, type Form20Data } from '@/modules/back-office/form20-types';
import { saveForm20Data } from '@/modules/back-office/actions';
import { downloadForm20PDF } from '@/modules/back-office/form20-pdf';
import styles from './form20-editor-modal.module.css';

interface Form20ModalProps {
  bookingId: string;
  bookingDataRaw: Json;
  allocationRef?: string | null;
  branchName?: string | null;
  savedForm20?: Partial<Form20Data> | null;
}

export function Form20EditorModal({
  bookingId,
  bookingDataRaw,
  allocationRef,
  branchName,
  savedForm20,
}: Form20ModalProps) {
  const [open, setOpen] = useState(false);
  const parsedBooking: BookingData = bookingData(bookingDataRaw);

  const [formData, setFormData] = useState<Form20Data>(() =>
    getDefaultForm20Data(parsedBooking, allocationRef, branchName, savedForm20)
  );

  const [isSaving, setIsSaving] = useState(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [saveStatus, setSaveStatus] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);

  const handleDownloadPDF = async () => {
    setIsGeneratingPdf(true);
    try {
      const filename = `Form20_${formData.chassis_no || parsedBooking.booking_number || 'draft'}.pdf`;
      await downloadForm20PDF(formData, filename);
    } catch {
      alert('Failed to generate Form 20 PDF. Please check the network connection and retry.');
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // Sync state if initial savedForm20 changes
  useEffect(() => {
    setFormData(getDefaultForm20Data(parsedBooking, allocationRef, branchName, savedForm20));
  }, [savedForm20, bookingDataRaw, allocationRef, branchName]);

  // Handle escape key
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  const updateField = <K extends keyof Form20Data>(field: K, value: Form20Data[K]) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    setSaveStatus(null);
  };

  const handleSave = async () => {
    setIsSaving(true);
    setSaveStatus(null);
    try {
      const res = await saveForm20Data(bookingId, formData);
      if (res.success) {
        setSaveStatus({ type: 'success', msg: 'Form 20 saved to customer file' });
        setTimeout(() => setSaveStatus(null), 3500);
      } else {
        setSaveStatus({ type: 'error', msg: res.error || 'Failed to save Form 20' });
      }
    } catch {
      setSaveStatus({ type: 'error', msg: 'Network error while saving' });
    } finally {
      setIsSaving(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="secondaryAction"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '8px',
          padding: '8px 16px',
          borderRadius: '7px',
          background: '#ffffff',
          border: '1px solid #cbd5e1',
          color: '#0f172a',
          fontSize: '13px',
          fontWeight: 650,
          cursor: 'pointer',
          boxShadow: '0 1px 2px 0 rgba(0, 0, 0, 0.05)',
        }}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
          <polyline points="10 9 9 9 8 9" />
        </svg>
        <span>Open & Edit Form 20</span>
      </button>

      {open && (
        <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="Statutory Form 20 Editor">
          <div className={styles.modalWindow}>
            {/* Top Toolbar */}
            <div className={styles.toolbar}>
              <div className={styles.toolbarTitle}>
                <strong>FORM 20 · Statutory Motor Vehicle Registration Document</strong>
                <small>Editable Central Motor Vehicles Rules 47 & 53A · Direct Dealership Filing</small>
              </div>

              <div className={styles.toolbarActions}>
                {saveStatus && (
                  <span className={`${styles.statusToast} ${saveStatus.type === 'success' ? styles.statusSuccess : styles.statusError}`}>
                    {saveStatus.msg}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleDownloadPDF}
                  disabled={isGeneratingPdf}
                  className={styles.printBtn}
                  style={{ background: '#0284c7', borderColor: '#0284c7', color: '#ffffff' }}
                  title="Download official Form 20 PDF with all details pre-filled"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  <span>{isGeneratingPdf ? 'Generating...' : 'Download Form 20 PDF'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleSave}
                  disabled={isSaving}
                  className={styles.saveBtn}
                  title="Save Form 20 details directly into the booking file"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                    <polyline points="17 21 17 13 7 13 7 21" />
                    <polyline points="7 3 7 8 15 8" />
                  </svg>
                  <span>{isSaving ? 'Saving...' : 'Save Form 20'}</span>
                </button>

                <button
                  type="button"
                  onClick={handlePrint}
                  className={styles.printBtn}
                  title="Print all 4 statutory pages or save as PDF"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="6 9 6 2 18 2 18 9" />
                    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                    <rect x="6" y="14" width="12" height="8" />
                  </svg>
                  <span>Print / PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className={styles.closeBtn}
                  aria-label="Close Form 20 Editor"
                >
                  Close
                </button>
              </div>
            </div>

            {/* Document Pages Container */}
            <div className={styles.documentScroll}>
              {/* PAGE 1 */}
              <div className={styles.formPage} data-page="1">
                <div className={styles.pageHeader}>
                  <div className={styles.formTitle}>FORM 20</div>
                  <div className={styles.formRule}>(Refer Rule 47 and Rule 53A)</div>
                  <div className={styles.formSubtitle}>
                    APPLICATION FOR REGISTRATION OR TEMPORARY REGISTRATION<br />
                    OF A MOTOR VEHICLE
                  </div>
                  <div className={styles.formNote}>
                    (To be made in duplicate if the vehicle is held under an agreement of
                    Hire-Purchase/Lease/Hypothecation and duplicate copy with the endorsement of the
                    Registering Authority to be returned to the Financier simultaneously on Registration of
                    motor vehicle)
                  </div>
                </div>

                <div className={styles.recipient}>
                  <div className={styles.recipientTitle}>To</div>
                  <div className={styles.authorityLine}>The Licensing Authority,</div>
                  <input
                    className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                    value={formData.licensing_authority}
                    onChange={e => updateField('licensing_authority', e.target.value)}
                    placeholder="Enter Sub RT Office / RTO..."
                  />
                </div>

                {/* Field 1 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>1.</span>
                  <div className={styles.fieldLabel}>
                    Full Name of person to be registered as Registered owner:
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                      value={formData.full_name}
                      onChange={e => updateField('full_name', e.target.value)}
                      placeholder="Full Name"
                    />
                    <div style={{ marginTop: '4px' }}>
                      Son/Wife/Daughter of:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.son_wife_daughter_of}
                        onChange={e => updateField('son_wife_daughter_of', e.target.value)}
                        placeholder="Father / Husband / Guardian Name"
                      />
                    </div>
                  </div>
                </div>

                {/* Field 2 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>2.</span>
                  <div className={styles.fieldLabel}>
                    Age of person to be registered as Registered owner:
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputInline}`}
                      style={{ marginLeft: '8px', width: '80px' }}
                      value={formData.age}
                      onChange={e => updateField('age', e.target.value)}
                      placeholder="e.g. 38"
                    />
                  </div>
                </div>

                {/* Field 3 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>3.</span>
                  <div className={styles.fieldLabel}>
                    Permanent address:
                    <textarea
                      className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                      rows={2}
                      value={formData.permanent_address}
                      onChange={e => updateField('permanent_address', e.target.value)}
                      placeholder="House Name / Street, Village, District, State, PIN"
                    />
                    <span className={styles.fieldDesc}>
                      (Electoral Roll/Life Insurance Policy/Passport/Pay slip issued by any office of the Central Government/State Government or a local body/Any other document or documents as may be prescribed by the State Government/Affidavit sworn before an Executive Magistrate or a First Class Judicial Magistrate or a Notary Public to be enclosed)
                    </span>
                  </div>
                </div>

                {/* Field 4 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>4.</span>
                  <div className={styles.fieldLabel}>
                    Temporary address/Official address, if any:
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                      value={formData.temporary_address}
                      onChange={e => updateField('temporary_address', e.target.value)}
                      placeholder="Leave blank if same as permanent address"
                    />
                  </div>
                </div>

                {/* Field 4A */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>4A</span>
                  <div className={styles.fieldLabel}>
                    Ownership type:
                    <select
                      className={styles.dottedSelect}
                      style={{ marginLeft: '10px' }}
                      value={formData.ownership_type}
                      onChange={e => updateField('ownership_type', e.target.value)}
                    >
                      <option value="9. INDIVIDUAL">9. INDIVIDUAL (Standard Customer)</option>
                      <option value="7. FIRM">7. FIRM (Commercial / Partnership)</option>
                      <option value="1. AUTONOMOUS BODY">1. AUTONOMOUS BODY</option>
                      <option value="2. CENTRAL GOVERNMENT">2. CENTRAL GOVERNMENT</option>
                      <option value="3. CHARITABLE TRUST">3. CHARITABLE TRUST</option>
                      <option value="4. DRIVING TRAINING SCHOOL">4. DRIVING TRAINING SCHOOL</option>
                      <option value="5. DIVYANGJAN (a) AVAILING GST CONCESSION">5(a). DIVYANGJAN (GST CONCESSION)</option>
                      <option value="5. DIVYANGJAN (b) WITHOUT AVAILING GST CONCESSION">5(b). DIVYANGJAN (WITHOUT GST)</option>
                      <option value="6. EDUCATIONAL INSTITUTE">6. EDUCATIONAL INSTITUTE</option>
                      <option value="8. GOVERNMENT UNDERTAKING">8. GOVERNMENT UNDERTAKING</option>
                      <option value="10. LOCAL AUTHORITY">10. LOCAL AUTHORITY</option>
                      <option value="11. MULTIPLE OWNER">11. MULTIPLE OWNER</option>
                      <option value="12. OTHERS">12. OTHERS</option>
                      <option value="13. POLICE DEPARTMENT">13. POLICE DEPARTMENT</option>
                      <option value="14. STATE GOVERNMENT">14. STATE GOVERNMENT</option>
                      <option value="15. STATE TRANSPORT CORPORATION OR DEPARTMENT">15. STATE TRANSPORT CORPORATION</option>
                    </select>

                    <div className={styles.ownershipBox}>
                      <div className={styles.ownershipGrid}>
                        <div>1. AUTONOMOUS BODY</div>
                        <div>2. CENTRAL GOVERNMENT</div>
                        <div>3. CHARITABLE TRUST</div>
                        <div>4. DRIVING TRAINING SCHOOL</div>
                        <div>5. DIVYANGJAN (a/b)</div>
                        <div>6. EDUCATIONAL INSTITUTE</div>
                        <div>7. FIRM</div>
                        <div>8. GOVERNMENT UNDERTAKING</div>
                        <div><strong>9. INDIVIDUAL</strong></div>
                        <div>10. LOCAL AUTHORITY</div>
                        <div>11. MULTIPLE OWNER</div>
                        <div>12. OTHERS</div>
                        <div>13. POLICE DEPARTMENT</div>
                        <div>14. STATE GOVERNMENT</div>
                        <div style={{ gridColumn: 'span 2' }}>15. STATE TRANSPORT CORPORATION OR DEPARTMENT]</div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className={styles.pageStamp}>Page 1 of 4</div>
              </div>

              {/* PAGE 2 */}
              <div className={styles.formPage} data-page="2">
                {/* Field 5 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>5.</span>
                  <div className={styles.fieldLabel}>
                    Duration of stay at the present address:
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputInline}`}
                      style={{ marginLeft: '10px' }}
                      value={formData.duration_of_stay}
                      onChange={e => updateField('duration_of_stay', e.target.value)}
                    />
                  </div>
                </div>

                {/* Field 5(A) */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>5(A)</span>
                  <div className={styles.fieldLabel}>
                    Mobile number of the owner of the vehicle:
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputInline}`}
                      style={{ marginLeft: '10px' }}
                      value={formData.mobile_number}
                      onChange={e => updateField('mobile_number', e.target.value)}
                    />
                  </div>
                </div>

                {/* Field 6 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>6.</span>
                  <div className={styles.fieldLabel}>
                    PAN number (optional):
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputInline}`}
                      style={{ marginLeft: '10px', textTransform: 'uppercase' }}
                      value={formData.pan_number}
                      onChange={e => updateField('pan_number', e.target.value)}
                    />
                  </div>
                </div>

                {/* Field 7 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>7.</span>
                  <div className={styles.fieldLabel}>
                    Place of birth:
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputInline}`}
                      style={{ marginLeft: '10px' }}
                      value={formData.place_of_birth}
                      onChange={e => updateField('place_of_birth', e.target.value)}
                    />
                  </div>
                </div>

                {/* Field 8 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>8.</span>
                  <div className={styles.fieldLabel}>
                    If place of birth is outside India, when migrated to India:
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputInline}`}
                      style={{ marginLeft: '10px' }}
                      value={formData.migration_year}
                      onChange={e => updateField('migration_year', e.target.value)}
                    />
                  </div>
                </div>

                {/* Field 9A */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>9A.</span>
                  <div className={styles.fieldLabel}>
                    Name of the nominee:
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                      value={formData.nominee_name}
                      onChange={e => updateField('nominee_name', e.target.value)}
                      placeholder="Optional Nominee Name"
                    />
                  </div>
                </div>

                {/* Field 9B */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>9B.</span>
                  <div className={styles.fieldLabel}>
                    Relationship with the nominee:
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputInline}`}
                      style={{ marginLeft: '10px' }}
                      value={formData.nominee_relationship}
                      onChange={e => updateField('nominee_relationship', e.target.value)}
                      placeholder="e.g. Spouse / Son"
                    />
                  </div>
                </div>

                {/* Field 10 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>10.</span>
                  <div className={styles.fieldLabel}>
                    Name and address of the Dealer or Manufacturer from whom the vehicle was purchased:
                    <textarea
                      className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                      rows={2}
                      value={formData.dealer_name_address}
                      onChange={e => updateField('dealer_name_address', e.target.value)}
                    />
                    <span className={styles.fieldDesc}>
                      (sale certificate and certificate of road worthiness issued by the manufacturer to be enclosed)
                    </span>
                  </div>
                </div>

                {/* Field 11 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>11.</span>
                  <div className={styles.fieldLabel}>
                    If ex-army vehicle or imported vehicle, enclose proof:
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputInline}`}
                      style={{ marginLeft: '10px' }}
                      value={formData.ex_army_imported_proof}
                      onChange={e => updateField('ex_army_imported_proof', e.target.value)}
                    />
                  </div>
                </div>

                {/* Field 12 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>12.</span>
                  <div className={styles.fieldLabel}>
                    Class of vehicle (if motor cycle, whether with or without gear):
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputInline}`}
                      style={{ marginLeft: '10px' }}
                      value={formData.class_of_vehicle}
                      onChange={e => updateField('class_of_vehicle', e.target.value)}
                    />
                  </div>
                </div>

                {/* Field 13 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>13.</span>
                  <div className={styles.fieldLabel}>
                    The motor vehicle is:
                    <div style={{ marginLeft: '14px', marginTop: '4px' }}>
                      (a) a new vehicle:{' '}
                      <input
                        className={styles.dottedInput}
                        style={{ width: '80px', fontWeight: 'bold' }}
                        value={formData.vehicle_condition.is_new ? 'Yes' : 'No'}
                        readOnly
                      />
                      {'  '}(b) ex-army vehicle:{' '}
                      <input
                        className={styles.dottedInput}
                        style={{ width: '60px' }}
                        value={formData.vehicle_condition.is_ex_army ? 'Yes' : 'No'}
                        readOnly
                      />
                      <br />
                      (c) imported vehicle:{' '}
                      <input
                        className={styles.dottedInput}
                        style={{ width: '60px' }}
                        value={formData.vehicle_condition.is_imported ? 'Yes' : 'No'}
                        readOnly
                      />
                      {'  '}(d) in use E-rickshaw or E-cart:{' '}
                      <input
                        className={styles.dottedInput}
                        style={{ width: '60px' }}
                        value={formData.vehicle_condition.is_e_rickshaw ? 'Yes' : 'No'}
                        readOnly
                      />
                    </div>
                  </div>
                </div>

                {/* Fields 14 - 28 */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 16px', marginTop: '6px' }}>
                  <div className={styles.fieldRow}>
                    <span className={styles.fieldNum}>14.</span>
                    <div className={styles.fieldLabel}>
                      Type of body:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.type_of_body}
                        onChange={e => updateField('type_of_body', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow}>
                    <span className={styles.fieldNum}>15.</span>
                    <div className={styles.fieldLabel}>
                      Type of vehicle:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.type_of_vehicle}
                        onChange={e => updateField('type_of_vehicle', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow} style={{ gridColumn: 'span 2' }}>
                    <span className={styles.fieldNum}>16.</span>
                    <div className={styles.fieldLabel}>
                      Maker’s name:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.maker_name}
                        onChange={e => updateField('maker_name', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow}>
                    <span className={styles.fieldNum}>17.</span>
                    <div className={styles.fieldLabel}>
                      Month & year of mfg:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.mfg_month_year}
                        onChange={e => updateField('mfg_month_year', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow}>
                    <span className={styles.fieldNum}>18.</span>
                    <div className={styles.fieldLabel}>
                      No. of cylinders:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.number_of_cylinders}
                        onChange={e => updateField('number_of_cylinders', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow}>
                    <span className={styles.fieldNum}>19.</span>
                    <div className={styles.fieldLabel}>
                      Horse power:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.horse_power}
                        onChange={e => updateField('horse_power', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow}>
                    <span className={styles.fieldNum}>20.</span>
                    <div className={styles.fieldLabel}>
                      Cubic capacity:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.cubic_capacity}
                        onChange={e => updateField('cubic_capacity', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow} style={{ gridColumn: 'span 2' }}>
                    <span className={styles.fieldNum}>21.</span>
                    <div className={styles.fieldLabel}>
                      Maker’s classification or wheel base:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.maker_classification_wheelbase}
                        onChange={e => updateField('maker_classification_wheelbase', e.target.value)}
                      />
                    </div>
                  </div>

                  {/* Chassis Field with Pencil Print */}
                  <div className={styles.fieldRow} style={{ gridColumn: 'span 2' }}>
                    <span className={styles.fieldNum}>22.</span>
                    <div className={styles.fieldLabel}>
                      Chassis No. (Affix Pencil print):
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        style={{ fontFamily: 'monospace', fontWeight: 'bold' }}
                        value={formData.chassis_no}
                        onChange={e => updateField('chassis_no', e.target.value)}
                      />
                      <div className={styles.pencilBox}>
                        <span>Affix Vehicle Chassis Number Pencil Print Here</span>
                        <strong>{formData.chassis_no || 'CHASSIS NO'}</strong>
                      </div>
                    </div>
                  </div>

                  <div className={styles.fieldRow} style={{ gridColumn: 'span 2' }}>
                    <span className={styles.fieldNum}>23.</span>
                    <div className={styles.fieldLabel}>
                      Engine Number or Motor Number:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        style={{ fontFamily: 'monospace', fontWeight: 'bold' }}
                        value={formData.engine_no}
                        onChange={e => updateField('engine_no', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow}>
                    <span className={styles.fieldNum}>24.</span>
                    <div className={styles.fieldLabel}>
                      Seating capacity:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.seating_capacity}
                        onChange={e => updateField('seating_capacity', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow}>
                    <span className={styles.fieldNum}>24A/B</span>
                    <div className={styles.fieldLabel}>
                      Standing / Sleeper:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={`${formData.standing_capacity} / ${formData.sleeper_capacity}`}
                        readOnly
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow}>
                    <span className={styles.fieldNum}>25.</span>
                    <div className={styles.fieldLabel}>
                      Fuel used in engine:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.fuel_used}
                        onChange={e => updateField('fuel_used', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow}>
                    <span className={styles.fieldNum}>26.</span>
                    <div className={styles.fieldLabel}>
                      Unladen weight:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.unladen_weight}
                        onChange={e => updateField('unladen_weight', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow} style={{ gridColumn: 'span 2' }}>
                    <span className={styles.fieldNum}>27.</span>
                    <div className={styles.fieldLabel}>
                      Particulars of previous registration (if any):
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.previous_registration}
                        onChange={e => updateField('previous_registration', e.target.value)}
                      />
                    </div>
                  </div>

                  <div className={styles.fieldRow} style={{ gridColumn: 'span 2' }}>
                    <span className={styles.fieldNum}>28.</span>
                    <div className={styles.fieldLabel}>
                      Colour or colours of body wings and front end:
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.colour}
                        onChange={e => updateField('colour', e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                <div className={styles.declaration}>
                  <strong>I hereby declare that the motor vehicle has not been registered in any State in India.</strong>
                </div>

                <div className={styles.pageStamp}>Page 2 of 4</div>
              </div>

              {/* PAGE 3 */}
              <div className={styles.formPage} data-page="3">
                <div className={styles.transportHeading}>
                  ADDITIONAL PARTICULARS TO BE COMPLETED ONLY IN THE CASE OF<br />
                  TRANSPORT VEHICLE OTHER THAN MOTOR CAB
                </div>

                {/* Fields 29 - 36 (Transport) */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>29.</span>
                  <div className={styles.fieldLabel}>
                    Number, description, size and ply rating of tyres, as declared by the manufacturer:
                    <div style={{ marginLeft: '12px', fontSize: '12px' }}>
                      (a) Front axle = 215/60 R17 Radial &nbsp;&nbsp;&nbsp;&nbsp; (b) Rear axle = 215/60 R17 Radial<br />
                      (c) Any other axle = N/A &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; (d) Tandem axle = N/A
                    </div>
                  </div>
                </div>

                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>30.</span>
                  <div className={styles.fieldLabel}>
                    Gross vehicle weight:
                    <div style={{ marginLeft: '12px' }}>
                      (a) as certified by manufacturer: {formData.gross_vehicle_weight_mfg}<br />
                      (b) To be registered: {formData.gross_vehicle_weight_reg}
                    </div>
                  </div>
                </div>

                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>31.</span>
                  <div className={styles.fieldLabel}>
                    Maximum axle weight: (a) Front axle: 1150 Kgms &nbsp; (b) Rear axle: 1220 Kgms
                  </div>
                </div>

                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>32.</span>
                  <div className={styles.fieldLabel}>
                    (a) Overall length: 4755 mm &nbsp; (b) Overall width: 1850 mm &nbsp; (c) Overall height: 1795 mm
                  </div>
                </div>

                <div style={{ margin: '6px 0 14px', fontSize: '11px', fontStyle: 'italic', color: '#444' }}>
                  The above particulars are to be filled in for a rigid frame motor vehicle of two or more axles for an articulated vehicle of three or more axles or trailer.
                </div>

                {/* Field 37 Insurance */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>37.</span>
                  <div className={styles.fieldLabel}>
                    The vehicle is covered by a valid certificate of Insurance under Chapter XI of the Act:
                    <div style={{ border: '1px solid #444', padding: '10px 14px', margin: '6px 0', background: '#fafafa' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                        <div>
                          <strong>Insurance Certificate / Cover Note No:</strong>
                          <input
                            className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                            value={formData.insurance_cert_cover_no}
                            onChange={e => updateField('insurance_cert_cover_no', e.target.value)}
                          />
                        </div>
                        <div>
                          <strong>Date of Issue:</strong>
                          <input
                            className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                            value={formData.insurance_date}
                            onChange={e => updateField('insurance_date', e.target.value)}
                          />
                        </div>
                        <div>
                          <strong>Name of Insurance Company:</strong>
                          <input
                            className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                            value={formData.insurance_company}
                            onChange={e => updateField('insurance_company', e.target.value)}
                          />
                        </div>
                        <div>
                          <strong>Valid From:</strong> {formData.insurance_valid_from} &nbsp; <strong>To:</strong> {formData.insurance_valid_to}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Field 38 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>38.</span>
                  <div className={styles.fieldLabel}>
                    The vehicle is exempted from insurance: The relevant order is enclosed:{' '}
                    <input
                      className={styles.dottedInput}
                      style={{ width: '80px' }}
                      value={formData.insurance_exempted}
                      onChange={e => updateField('insurance_exempted', e.target.value)}
                    />
                  </div>
                </div>

                {/* Field 39 */}
                <div className={styles.fieldRow}>
                  <span className={styles.fieldNum}>39.</span>
                  <div className={styles.fieldLabel}>
                    I have paid the prescribed fee of Rs.{' '}
                    <input
                      className={styles.dottedInput}
                      style={{ width: '100px', fontWeight: 'bold' }}
                      value={formData.prescribed_fee}
                      onChange={e => updateField('prescribed_fee', e.target.value)}
                    />
                  </div>
                </div>

                {/* Signatures of Dealer and Owner */}
                <div style={{ marginTop: '18px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
                  <div>
                    Date:{' '}
                    <input
                      className={styles.dottedInput}
                      style={{ width: '110px' }}
                      value={formData.application_date}
                      onChange={e => updateField('application_date', e.target.value)}
                    />
                  </div>
                  <div style={{ textAlign: 'center', width: '320px' }}>
                    <div style={{ minHeight: '40px' }} />
                    <div className={styles.sigLine}>
                      Signature or thumb impression of the dealer along with the specimen signature of the owner
                    </div>
                  </div>
                </div>

                {/* Hypothecation / Hire-Purchase Section */}
                <div style={{ marginTop: '22px', borderTop: '1px solid #666', paddingTop: '10px' }}>
                  <div style={{ fontWeight: 'bold', marginBottom: '6px' }}>
                    Note : The motor vehicle above described is—
                  </div>

                  <div style={{ marginLeft: '12px', lineHeight: '1.6' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                      <input
                        type="radio"
                        name="agreement_type"
                        checked={formData.agreement_type === 'hire_purchase'}
                        onChange={() => updateField('agreement_type', 'hire_purchase')}
                      />
                      <span>(i) Subject to Hire-Purchase agreement/Lease agreement with:</span>
                    </label>

                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginTop: '4px' }}>
                      <input
                        type="radio"
                        name="agreement_type"
                        checked={formData.agreement_type === 'hypothecation'}
                        onChange={() => updateField('agreement_type', 'hypothecation')}
                      />
                      <span>(ii) Subject to hypothecation in favour of:</span>
                    </label>

                    <div style={{ marginLeft: '26px', marginTop: '2px' }}>
                      <input
                        className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                        value={formData.financier_name}
                        onChange={e => updateField('financier_name', e.target.value)}
                        placeholder="Enter Financier / Bank Name & Branch (e.g. State Bank of India)"
                      />
                    </div>

                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', marginTop: '6px' }}>
                      <input
                        type="radio"
                        name="agreement_type"
                        checked={formData.agreement_type === 'none'}
                        onChange={() => updateField('agreement_type', 'none')}
                      />
                      <span>(iii) Not held under Hire-Purchase agreement, or lease agreement or subject to Hypothecation</span>
                    </label>
                  </div>
                </div>

                <div className={styles.pageStamp}>Page 3 of 4</div>
              </div>

              {/* PAGE 4 */}
              <div className={styles.formPage} data-page="4">
                <div style={{ fontSize: '11.5px', fontStyle: 'italic', marginBottom: '14px', lineHeight: '1.35' }}>
                  Strike out whatever is inapplicable, if the vehicle is subject to any such agreement the signature of the
                  Financier with whom such agreement has been entered into is to be obtained.
                </div>

                {/* Financier & Owner Signatures */}
                <div className={styles.signatureGrid} style={{ marginTop: '0', paddingTop: '0' }}>
                  <div className={styles.signatureBox}>
                    <div style={{ minHeight: '55px' }} />
                    <div className={styles.sigLine}>
                      Signature of financier with whom an Agreement of Hire-Purchase, Lease or Hypothecation has been entered into
                    </div>
                  </div>
                  <div className={styles.signatureBox}>
                    <div style={{ minHeight: '55px' }} />
                    <div className={styles.sigLine}>
                      Signature or thumb impression of the registered owner
                    </div>
                  </div>
                </div>

                {/* Certificate of Inspection */}
                <div style={{ marginTop: '24px', borderTop: '1px solid #333', paddingTop: '12px' }}>
                  <div style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '12px', marginBottom: '6px' }}>
                    CERTIFICATE OF INSPECTION OF MOTOR VEHICLE WHOSE BODY HAS BEEN<br />
                    FABRICATED SEPARATELY TO THE PURCHASED CHASSIS
                  </div>
                  <div style={{ fontSize: '11.5px', textAlign: 'justify', lineHeight: '1.4' }}>
                    Certified that the particulars contained in the application are true and that the vehicle complies with the
                    requirements of the Motor Vehicles Act, 1988, and the Rules made thereunder.
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: '14px' }}>
                    <div>
                      <div>Date: {formData.inspecting_date}</div>
                      <div style={{ marginTop: '6px' }}>Ref. No: {formData.inspecting_ref_no}</div>
                    </div>
                    <div style={{ textAlign: 'right', width: '280px' }}>
                      <div style={{ minHeight: '35px' }} />
                      <div className={styles.sigLine}>
                        Signature of the Inspecting Authority<br />
                        Name: {formData.inspecting_authority_name}<br />
                        Designation: {formData.inspecting_authority_desig}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Office Endorsement */}
                <div style={{ marginTop: '24px', borderTop: '1px solid #333', paddingTop: '12px' }}>
                  <div style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '13px', marginBottom: '4px' }}>
                    Office Endorsement
                  </div>
                  <div style={{ textAlign: 'center', marginBottom: '8px' }}>
                    Office of the {formData.rto_office_endorsement}
                  </div>

                  <div style={{ fontSize: '12px', textAlign: 'justify', lineHeight: '1.45' }}>
                    The above said motor vehicle has been assigned the Registration Number{' '}
                    <input
                      className={styles.dottedInput}
                      style={{ width: '150px', fontWeight: 'bold', textTransform: 'uppercase' }}
                      value={formData.assigned_registration_no}
                      onChange={e => updateField('assigned_registration_no', e.target.value)}
                      placeholder="KL-07-XX-0000"
                    />{' '}
                    and registered in the name of the applicant and the vehicle is subject to an agreement of
                    Hire-Purchase/Lease/Hypothecation with the Financier referred above.
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: '12px' }}>
                    <div>Date: {formData.endorsement_date}</div>
                    <div style={{ textAlign: 'center', width: '240px' }}>
                      <div style={{ minHeight: '35px' }} />
                      <div className={styles.sigLine}>Signature of the Registering Authority</div>
                    </div>
                  </div>

                  <div style={{ marginTop: '10px', fontSize: '11.5px' }}>
                    To The Financier:{' '}
                    <input
                      className={`${styles.dottedInput} ${styles.dottedInputFull}`}
                      value={formData.financier_address || formData.financier_name}
                      onChange={e => updateField('financier_address', e.target.value)}
                    />
                    <div style={{ fontSize: '10.5px', fontStyle: 'italic', textAlign: 'center', marginTop: '2px' }}>
                      (To be sent by registered post acknowledgement due)
                    </div>
                  </div>
                </div>

                {/* Specimen Signatures */}
                <div style={{ marginTop: '18px', borderTop: '1px solid #333', paddingTop: '10px' }}>
                  <div style={{ fontSize: '10.5px', textAlign: 'justify', lineHeight: '1.3' }}>
                    Specimen signature or thumb-impression of the person to be registered as Registered Owner and Financier are to
                    be obtained in original application for affixing and attestation by the Registering Authority with office seal
                    in Forms 23 and 24 in such a manner that the part of impression of seal or a stamp and attestation shall fall upon each signature.
                  </div>

                  <div className={styles.signatureGrid} style={{ marginTop: '8px', paddingTop: '6px' }}>
                    <div>
                      <div style={{ fontWeight: 'bold', fontSize: '11px', textAlign: 'center' }}>Specimen signature of the Financier</div>
                      <div className={styles.specimenBox}>
                        (1) Authorized Signatory
                      </div>
                      <div className={styles.specimenBox}>
                        (2) Branch Stamp & Sign
                      </div>
                    </div>

                    <div>
                      <div style={{ fontWeight: 'bold', fontSize: '11px', textAlign: 'center' }}>Specimen signature of the Registered Owner</div>
                      <div className={styles.specimenBox}>
                        (1) Customer Signature
                      </div>
                      <div className={styles.specimenBox}>
                        (2) Customer Signature
                      </div>
                    </div>
                  </div>
                </div>

                <div className={styles.pageStamp}>Page 4 of 4</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
