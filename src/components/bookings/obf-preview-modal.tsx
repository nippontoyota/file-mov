'use client';

import { useState, useEffect } from 'react';
import type { Json } from '@/lib/database.types';
import { bookingData, type BookingData } from '@/modules/bookings/fields';
import styles from './obf-preview-modal.module.css';

interface PaymentInfo {
  amount: number | string;
  payment_method?: string;
  reference_no?: string;
  receipt_no?: string | null;
  status?: string;
  created_at?: string;
}

interface BookingRecord {
  id: string;
  customer_id?: string | null;
  so_name?: string | null;
  branches?: { name: string } | null;
  teams?: { name: string } | null;
  data: Json;
}

export interface SubmissionInfo {
  allocation_ref?: string | null;
  allocated_at?: string | null;
  allocator_name?: string | null;
  sm_approved_at?: string | null;
  sm_approver_name?: string | null;
}

export function ObfPreviewModal({
  booking,
  advancePayment,
  submission,
}: {
  booking: BookingRecord;
  advancePayment?: PaymentInfo | null;
  submission?: SubmissionInfo | null;
}) {
  const [open, setOpen] = useState(false);
  const data: BookingData = bookingData(booking.data);

  const rawData = (booking.data && typeof booking.data === 'object' && !Array.isArray(booking.data))
    ? (booking.data as Record<string, any>)
    : {};

  const allocationRef = submission?.allocation_ref || rawData.allocation_ref;
  const smSignedAt = submission?.allocated_at || submission?.sm_approved_at || rawData.sm_signed_at;
  const smSignerName = submission?.allocator_name || submission?.sm_approver_name || rawData.sm_signer_name || 'Sales Manager';
  const isVerified = Boolean(allocationRef || smSignedAt);

  // Close on Escape key
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  // Extract 6 pin digits
  const rawPin = (data.pin || '682024').replace(/\D/g, '').padEnd(6, ' ');
  const pinDigits = rawPin.slice(0, 6).split('');

  // Payment info defaults
  const payAmount = Number(advancePayment?.amount || 25000);
  const payMethod = (advancePayment?.payment_method || 'upi').toUpperCase();
  const payRef = advancePayment?.reference_no || 'UTR-NT-180358';
  const payDate = advancePayment?.created_at
    ? new Date(advancePayment.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })
    : data.booking_date || new Date().toLocaleDateString('en-IN');

  const isWhiteBoard = data.registration_type !== 'temporary';
  const isCompany = data.gst_billing === 'yes';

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
          padding: '8px 18px',
          borderRadius: '7px',
          background: '#ffffff',
          border: '1px solid var(--line)',
          color: 'var(--ink)',
          fontSize: '14px',
          fontWeight: 650,
          cursor: 'pointer',
          boxShadow: '0 1px 2px rgba(0, 0, 0, 0.05)',
        }}
        title="Preview printable Order Booking Form"
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
          <polyline points="10 9 9 9 8 9" />
        </svg>
        <span>Preview OBF</span>
      </button>

      {open && (
        <div className={styles.backdrop} role="dialog" aria-modal="true" onClick={() => setOpen(false)}>
          {/* Modal Top Bar */}
          <div className={styles.modalHeader} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalTitle}>
              <span>Order Booking Form (OBF) Preview</span>
              <span className={styles.modalBadge}>Digital Replica</span>
              {isVerified && (
                <span className={styles.verifiedHeaderBadge}>
                  <img src="/images/verified.png" alt="" />
                  Verified & Signed by Sales Manager
                </span>
              )}
            </div>
            <div className={styles.modalControls}>
              <button type="button" className={styles.printBtn} onClick={() => window.print()}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="6 9 6 2 18 2 18 9" />
                  <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                  <rect x="6" y="14" width="12" height="8" />
                </svg>
                Print / Save PDF
              </button>
              <button type="button" className={styles.closeBtn} onClick={() => setOpen(false)} aria-label="Close modal">
                Close
              </button>
            </div>
          </div>

          {/* Printable A4 Physical Sheet Replica */}
          <div className={styles.sheet} onClick={(e) => e.stopPropagation()}>
            {isVerified && (
              <div className={styles.sheetVerifiedPill}>
                <img src="/images/verified.png" alt="" style={{ width: '15px', height: '15px', objectFit: 'contain' }} />
                <span>Nippon Toyota Official Booking • Digitally Verified & Chassis Allocated ({allocationRef || 'Allocated'})</span>
              </div>
            )}
            {/* Header Banner */}
            <div className={styles.banner}>Order Booking Form</div>

            {/* Reference numbers grid */}
            <div className={styles.refGrid}>
              <div className={styles.refLeft}>
                <div className={styles.refRow}>
                  <strong>CTDMS ENQUIRY NO :</strong>
                  <span className={styles.refVal}>{data.enquiry_number || 'ENQ-NT-93714'}</span>
                </div>
                <div className={styles.refRow}>
                  <strong>CTDMS ORDER BOOKING NO :</strong>
                  <span className={styles.refVal}>{data.booking_number || 'BK-KL07-93714'}</span>
                </div>
                <div className={styles.disclaimerText}>
                  Please read the terms and conditions stated overleaf before filling this form. (The order form is to be submitted to the Dealer with whom the vehicle is booked)
                </div>
              </div>

              <div className={styles.refRight}>
                <div className={styles.refRightRow}>
                  <strong>Sl No:</strong>
                  <span className={styles.refRightVal}>{data.customer_code || '71384'}</span>
                </div>
                <div className={styles.refRightRow}>
                  <strong>Order Booking Form No.</strong>
                  <span className={styles.refRightVal}>{booking.id.slice(0, 7).toUpperCase()}</span>
                </div>
              </div>
            </div>

            {/* Row 1: Vehicle Preference */}
            <div className={styles.formRow}>
              <div className={styles.cell} style={{ flex: '1.4' }}>
                <span className={styles.cellLabel}>Model Preference : Model</span>
                <span className={styles.cellValue}>{data.model || 'INNOVA HYCROSS'}</span>
              </div>
              <div className={styles.cell} style={{ flex: '1.2' }}>
                <span className={styles.cellLabel}>Color</span>
                <span className={styles.cellValue}>{data.colour_1 || 'BLACKISH AGEHA'}</span>
              </div>
              <div className={styles.cell} style={{ flex: '0.8' }}>
                <span className={styles.cellLabel}>Suffix</span>
                <span className={styles.cellValue}>{data.suffix_1 || 'ZX'}</span>
              </div>
              <div className={styles.cell} style={{ flex: '0.8' }}>
                <span className={styles.cellLabel}>Fuel Type</span>
                <span className={styles.cellValue}>HYBRID / PETROL</span>
              </div>
            </div>

            {/* Row 2: Customer Name */}
            <div className={styles.formRow}>
              <div className={styles.cell} style={{ flex: 1 }}>
                <span className={styles.cellLabel}>Customer Name :</span>
                <span className={styles.cellValue} style={{ fontSize: '13px' }}>
                  {data.customer_name || 'Shiva (test)'}
                </span>
              </div>
            </div>

            {/* Row 3: Communication Address & PIN */}
            <div className={styles.formRow}>
              <div className={styles.cell} style={{ flex: 1 }}>
                <span className={styles.cellLabel}>Communication Address:</span>
                <span className={styles.checkItem}>
                  <span className={styles.checkbox}>X</span> Res
                </span>
                <span className={styles.checkItem} style={{ marginRight: '8px' }}>
                  <span className={styles.checkbox}>&nbsp;</span> Off
                </span>
                <span className={styles.cellValue} style={{ flex: 1 }}>
                  {data.communication_address || 'Flat 4B, Skyline Apts, Edappally, Kochi'}
                </span>
                <span className={styles.cellLabel} style={{ marginLeft: '12px' }}>PIN</span>
                <div className={styles.pinContainer}>
                  {pinDigits.map((digit, idx) => (
                    <span key={idx} className={styles.pinBox}>
                      {digit.trim()}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Row 4: Contact & Identity */}
            <div className={styles.formRow}>
              <div className={styles.cell} style={{ flex: '1' }}>
                <span className={styles.cellLabel}>Contact Person / Mob :</span>
                <span className={styles.cellValue}>{data.contact_person || 'Shiva (test)'}</span>
              </div>
              <div className={styles.cell} style={{ flex: '1' }}>
                <span className={styles.cellLabel}>Email ID :</span>
                <span className={styles.cellValue} style={{ textTransform: 'lowercase' }}>
                  {data.customer_name?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'customer'}@nippon.in
                </span>
              </div>
              <div className={styles.cell} style={{ flex: '0.8' }}>
                <span className={styles.cellLabel}>Customer ID :</span>
                <span className={styles.cellValue}>{data.customer_code || 'CUST-93714'}</span>
              </div>
            </div>

            {/* Row 5: Registration Type & Purchase Options */}
            <div className={styles.formRow}>
              <div className={styles.cell} style={{ flex: '1.2' }}>
                <span className={styles.cellLabel}>Registration :</span>
                <span className={styles.checkItem}>
                  <span className={styles.checkbox}>{isWhiteBoard ? 'X' : ''}</span> White Board (Private)
                </span>
                <span className={styles.checkItem}>
                  <span className={styles.checkbox}>{!isWhiteBoard ? 'X' : ''}</span> Yellow Board (Commercial)
                </span>
              </div>
              <div className={styles.cell} style={{ flex: '1.4' }}>
                <span className={styles.cellLabel}>Vehicle Booked :</span>
                <span className={styles.checkItem}>
                  <span className={styles.checkbox}>X</span> First Purchase
                </span>
                <span className={styles.checkItem}>
                  <span className={styles.checkbox}>&nbsp;</span> Additional
                </span>
                <span className={styles.checkItem}>
                  <span className={styles.checkbox}>&nbsp;</span> Replacement
                </span>
              </div>
              <div className={styles.cell} style={{ flex: '1' }}>
                <span className={styles.cellLabel}>Purchase :</span>
                <span className={styles.checkItem}>
                  <span className={styles.checkbox}>&nbsp;</span> Cash
                </span>
                <span className={styles.checkItem}>
                  <span className={styles.checkbox}>X</span> In House Finance
                </span>
              </div>
            </div>

            {/* Row 6: Two Column Center Grid (Particulars vs Purchase Type) */}
            <div className={styles.twoColGrid}>
              {/* Left Column: Commercial Particulars Table */}
              <div className={styles.particularsCol}>
                <div className={styles.tableHeader}>
                  <span>PARTICULARS</span>
                  <span style={{ textAlign: 'right' }}>AMOUNT</span>
                </div>

                <div className={styles.partRow}>
                  <span className={styles.partLabel}>1. Vehicle Cost (Ex-showroom Price)</span>
                  <span className={styles.partAmount}>As Prevailing</span>
                </div>
                <div className={styles.partRow}>
                  <span className={styles.partLabel}>2. Toyota Protect (Standard/Add-on)</span>
                  <span className={styles.partAmount}>Applicable</span>
                </div>
                <div className={styles.partRow}>
                  <span className={styles.partLabel}>3. Registration + Road Tax + Fastag</span>
                  <span className={styles.partAmount}>At Delivery</span>
                </div>

                <div className={styles.watermarkBanner}>
                  PRICE PREVAILING AT THE TIME OF DELIVERY WILL BE APPLICABLE
                </div>

                <div className={styles.partRow}>
                  <span className={styles.partLabel}>4. TGA (Toyota Genuine Accessories)</span>
                  <span className={styles.partAmount}>Standard</span>
                </div>
                <div className={styles.partRow}>
                  <span className={styles.partLabel}>5. Smiles Package / Extended Warranty</span>
                  <span className={styles.partAmount}>Opted</span>
                </div>

                <div className={styles.partRow} style={{ background: '#f8fafc', fontWeight: 800 }}>
                  <span className={styles.partLabel}>BOOKING ADVANCE PAID</span>
                  <span className={styles.partAmount}>₹{payAmount.toLocaleString('en-IN')}</span>
                </div>
                <div className={styles.partRow} style={{ background: '#f8fafc', fontWeight: 800 }}>
                  <span className={styles.partLabel}>BALANCE PAYABLE AT ALLOCATION</span>
                  <span className={styles.partAmount}>As Invoiced</span>
                </div>
              </div>

              {/* Right Column: Individual vs Company Purchase Box */}
              <div className={styles.purchaseTypeCol}>
                <div className={styles.boxSection}>
                  <div className={styles.boxTitle}>INDIVIDUAL PURCHASE</div>
                  <div className={styles.fieldLine}>
                    <strong>Customer Name :</strong>
                    <span className={styles.fieldUnderline}>{data.customer_name || 'Shiva (test)'}</span>
                  </div>
                  <div className={styles.fieldLine}>
                    <strong>Registered Owner :</strong>
                    <span className={styles.fieldUnderline}>{data.registration_name || data.customer_name || 'Shiva (test)'}</span>
                  </div>
                  <div className={styles.fieldLine}>
                    <strong>Nominee / Relation :</strong>
                    <span className={styles.fieldUnderline}>Family Member</span>
                  </div>
                </div>

                <div className={styles.boxSection}>
                  <div className={styles.boxTitle}>COMPANY PURCHASE</div>
                  <div className={styles.fieldLine}>
                    <strong>Company Name :</strong>
                    <span className={styles.fieldUnderline}>{isCompany ? data.customer_name : 'N/A (Individual)'}</span>
                  </div>
                  <div className={styles.fieldLine}>
                    <strong>Main User of Vehicle :</strong>
                    <span className={styles.fieldUnderline}>{data.contact_person || 'Shiva (test)'}</span>
                  </div>
                  <div className={styles.fieldLine}>
                    <strong>GST Billing :</strong>
                    <span className={styles.fieldUnderline}>{isCompany ? 'YES (Registered)' : 'NO'}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Row 7: Payment Details Strip */}
            <div className={styles.paymentStrip}>
              <div className={styles.paymentNotice}>
                Payment towards the booking amount of the vehicle to be made by way of Cash / Cheque / Demand Draft / UPI / Bank Transfer in favour of <strong>Nippon Motor Corporation Pvt Ltd</strong>
              </div>
              <div className={styles.paymentLine}>
                <span>Payment Mode:</span>
                <span className={styles.paymentHighlight}>{payMethod}</span>
                <span>Ref / UTR No: <strong>{payRef}</strong></span>
                <span>Date: <strong>{payDate}</strong></span>
                <span>Amount: <strong>₹{payAmount.toLocaleString('en-IN')}/-</strong></span>
                {advancePayment?.receipt_no && (
                  <span style={{ color: '#15803d', fontWeight: 700 }}>
                    Receipt #{advancePayment.receipt_no}
                  </span>
                )}
              </div>
            </div>

            {/* Row 8: Declaration & Customer Signature */}
            <div className={styles.declarationBlock}>
              <p style={{ margin: 0 }}>
                I understand and agree that the vehicle specification, price & statutory levies shall be as applicable on the date of delivery by the dealer & irrespective of booking date or reasons of delay in delivery. I have carefully read the terms & conditions stated above & overleaf. These have also been explained to me in the language which I understand. Accordingly, I agree to all the terms & conditions. I hereby confirm that I have provided the correct & complete information.
              </p>
              <div className={styles.sigRow}>
                <div>Date: <strong>{data.booking_date || payDate}</strong></div>
                <div>Likely Delivery: <strong>3-4 Weeks</strong></div>
                <div className={styles.sigLine}>Customer Signature</div>
              </div>
            </div>

            {/* Row 9: Order Details (For Office Use) */}
            <div className={styles.officeUseBlock}>
              <div className={styles.officeHeader}>Order Details (Dealer Counter Use)</div>
              <div className={styles.officeBody}>
                <div>
                  Received order booking along with {payMethod} No. <strong>{payRef}</strong> Dtd <strong>{payDate}</strong> for Rs. <strong>{payAmount.toLocaleString('en-IN')}/-</strong> which is subject to terms and conditions overleaf.
                </div>
                <div style={{ marginTop: '2px', fontSize: '9px', fontStyle: 'italic', color: '#475569' }}>
                  The allocation of the vehicle will be made on &ldquo;first come first serve basis&rdquo;.
                </div>

                <div className={styles.officeGrid}>
                  <div>
                    <div>Date of Booking: <strong>{data.booking_date || payDate}</strong></div>
                    <div style={{ marginTop: '4px' }}>Sales Officer: <strong>{booking.so_name || 'Staff SO'}</strong></div>
                    <div style={{ marginTop: '2px' }}>Team Leader: <strong>{data.tl_name || 'Team Leader'}</strong></div>
                  </div>

                  <div className={styles.sealBox}>
                    NIPPON TOYOTA<br />
                    <span>{booking.branches?.name || 'Dealership Showroom'}</span><br />
                    <small>OFFICIAL BOOKING STAMP</small>
                  </div>

                  <div className={styles.sigLine} style={{ alignSelf: 'flex-end', position: 'relative' }}>
                    {isVerified && (
                      <div className={styles.obfVerifiedSealWrapper}>
                        <img
                          src="/images/verified.png"
                          alt="Dealer Verified Stamp"
                          className={styles.obfVerifiedSealImg}
                        />
                        <div className={styles.obfSignatureInfo}>
                          <span className={styles.obfSignerTitle}>Digitally Signed by Sales Manager</span>
                          <span className={styles.obfSignerName}>{smSignerName}</span>
                          <span className={styles.obfSignerTimestamp}>
                            {smSignedAt ? new Date(smSignedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : 'Verified'}
                          </span>
                          {allocationRef && (
                            <span className={styles.obfSignerVin}>VIN: {allocationRef}</span>
                          )}
                        </div>
                      </div>
                    )}
                    Authorised Signatory of the Dealer
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
