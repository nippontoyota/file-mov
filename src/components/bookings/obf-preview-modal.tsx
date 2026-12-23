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
  proposed_discount?: number | null;
  approved_discount?: number | null;
  ctdms_invoice_no?: string | null;
  discount_items?: Json | null;
  sm_tkm_share?: number | null;
  sm_nippon_share?: number | null;
  discount_invoice_treatment?: string | null;
  discount_invoice_deduction?: number | null;
  discount_off_invoice?: number | null;
  discount_verified_at?: string | null;
  discount_verifier_name?: string | null;
  discount_remarks?: string | null;
  stock_block_ref?: string | null;
  stock_blocked_at?: string | null;
  stock_block_source?: string | null;
  engine_no?: string | null;
  tl_special_request?: boolean | null;
  tl_special_request_notes?: string | null;
  finance_type?: string | null;
  outer_finance_bank?: string | null;
  tl_confirmed_delivery_date?: string | null;
  registration_stage1_data?: Json | null;
  registration_stage1_saved_at?: string | null;
  registration_stage1_saved_by_name?: string | null;
  registration_stage2_data?: Json | null;
  registration_stage2_saved_at?: string | null;
  registration_stage2_saved_by_name?: string | null;
  registration_edited_by_sm_at?: string | null;
  registration_edited_by_sm_name?: string | null;
  registration_sent_to_tl_at?: string | null;
  registration_sent_to_tl_by_name?: string | null;
  registration_tl_verified_at?: string | null;
  registration_tl_verifier_name?: string | null;
  registration_tl_comments?: string | null;
  registration_sent_to_sm_at?: string | null;
  registration_sent_to_sm_by_name?: string | null;
}

function formatSlashDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear());
  return `${dd}/${mm}/${yyyy}`;
}

function resolveObfContext(
  booking: BookingRecord,
  advancePayment?: PaymentInfo | null,
  submission?: SubmissionInfo | null
) {
  const data: BookingData = bookingData(booking.data);
  const rawData =
    booking.data && typeof booking.data === 'object' && !Array.isArray(booking.data)
      ? (booking.data as Record<string, string | undefined>)
      : {};

  const allocationRef = submission?.allocation_ref || rawData.allocation_ref;
  const smSignedAt = submission?.allocated_at || submission?.sm_approved_at || rawData.sm_signed_at;
  const smSignerName =
    submission?.allocator_name ||
    submission?.sm_approver_name ||
    rawData.sm_signer_name ||
    'Sales Manager';
  const isVerified = Boolean(allocationRef || smSignedAt);

  const rawPin = (data.pin || '').replace(/\D/g, '').slice(0, 6).padEnd(6, ' ');
  const pinDigits = rawPin.split('');

  const payAmount = Number(advancePayment?.amount || 0);
  const payMethod = (advancePayment?.payment_method || '').toUpperCase();
  const payRef = advancePayment?.reference_no || '';
  const payDate = advancePayment?.created_at
    ? formatSlashDate(advancePayment.created_at)
    : data.booking_date
      ? formatSlashDate(data.booking_date)
      : '';

  const bookingSlashDate = data.booking_date ? formatSlashDate(data.booking_date) : payDate;
  const isWhiteBoard = data.registration_type !== 'temporary';
  const isCompany = data.gst_billing === 'yes';

  const discountVal = Number(
    submission?.approved_discount ?? submission?.proposed_discount ?? data.requested_discount ?? 0
  );

  const modelUpper = (data.model || '').toUpperCase();
  const fuelGuess =
    rawData.fuel_type ||
    (modelUpper.includes('HYCROSS') || modelUpper.includes('HYRYDER')
      ? 'PETROL / HYBRID'
      : modelUpper.includes('FORTUNER') || modelUpper.includes('CRYSTA') || modelUpper.includes('HILUX')
        ? 'DIESEL'
        : 'PETROL');

  const serialNo =
    data.customer_code && /^\d{4,7}$/.test(data.customer_code.trim())
      ? data.customer_code.trim()
      : booking.id.replace(/[^0-9]/g, '').slice(0, 5).padEnd(5, '4') || '73642';

  const mobileGuess =
    data.mobile ||
    rawData.mobile ||
    rawData.phone ||
    (data.contact_person && /^\+?\d[\d\s-]{7,}$/.test(data.contact_person.trim())
      ? data.contact_person.trim()
      : '');
  const emailValue = data.email || rawData.email || '';
  const purchaseMode = data.purchase_mode || 'cash';
  const financierName = (data.financier_name || '').toUpperCase();
  const nomineeText = [
    (data.nominee_name || '').toUpperCase(),
    data.nominee_relation ? `(${data.nominee_relation})` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return {
    data,
    rawData,
    allocationRef,
    smSignedAt,
    smSignerName,
    isVerified,
    pinDigits,
    payAmount,
    payMethod,
    payRef,
    payDate,
    bookingSlashDate,
    isWhiteBoard,
    isCompany,
    discountVal,
    fuelGuess,
    serialNo,
    mobileGuess,
    emailValue,
    purchaseMode,
    financierName,
    nomineeText,
  };
}

export function ObfDocumentSheet({
  booking,
  advancePayment,
  submission,
  compact = false,
}: {
  booking: BookingRecord;
  advancePayment?: PaymentInfo | null;
  submission?: SubmissionInfo | null;
  compact?: boolean;
}) {
  const {
    data,
    rawData,
    allocationRef,
    smSignedAt,
    smSignerName,
    isVerified,
    pinDigits,
    payAmount,
    payMethod,
    payRef,
    payDate,
    bookingSlashDate,
    isWhiteBoard,
    isCompany,
    discountVal,
    fuelGuess,
    serialNo,
    mobileGuess,
    emailValue,
    purchaseMode,
    financierName,
    nomineeText,
  } = resolveObfContext(booking, advancePayment, submission);

  const penText = (val?: string | null) => (val ? val : '');
  const addressUpper = (data.communication_address || '').toUpperCase();
  const customerUpper = (data.customer_name || '').toUpperCase();
  const regUpper = (data.registration_name || '').toUpperCase();

  return (
    <div
      className={`${styles.sheet} ${compact ? styles.sheetCompact : ''}`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Top Grey Banner matching physical OBF */}
      <div className={styles.banner}>
        <span>ORDER BOOKING FORM</span>
      </div>

      {/* Header Reference Grid + Serial No */}
      <div className={styles.topMetaGrid}>
        <div className={styles.topMetaLeft}>
          <table className={styles.refBoxTable}>
            <tbody>
              <tr>
                <th>CTDMS ENQUIRY NO :</th>
                <td>
                  <span className={styles.ink}>{penText(data.enquiry_number)}</span>
                </td>
              </tr>
              <tr>
                <th>CTDMS ORDER BOOKING NO :</th>
                <td>
                  <span className={styles.ink}>{penText(data.booking_number)}</span>
                </td>
              </tr>
            </tbody>
          </table>
          <p className={styles.leadDisclaimer}>
            Please read the terms and conditions stated overleaf before filling this form.
            <br />
            (The order form is to be submitted to the Dealer with whom the vehicle is booked)
          </p>
        </div>

        <div className={styles.topMetaRight}>
          <div className={styles.slNoRow}>
            <span className={styles.slLabel}>Sl No:</span>
            <span className={styles.slValue}>{serialNo}</span>
          </div>
          <div className={styles.obfNoBox}>
            <div className={styles.obfNoLine}>
              <span className={styles.ink}>{data.booking_number || booking.id.slice(0, 8).toUpperCase()}</span>
            </div>
            <div className={styles.obfNoCaption}>Order Booking Form No.</div>
          </div>
        </div>
      </div>

      {/* Model Preference & Customer Lines */}
      <div className={styles.linesBlock}>
        <div className={styles.lineRow}>
          <span className={styles.lbl}>Model Preference : Model</span>
          <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '1.25' }}>
            {(data.model || '').toUpperCase()}
          </span>
          <span className={styles.lbl}>Color</span>
          <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '1' }}>
            {(data.colour_1 || '').toUpperCase()}
          </span>
          <span className={styles.lbl}>Suffix</span>
          <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '0.8' }}>
            {(data.suffix_1 || '').toUpperCase()}
          </span>
          <span className={styles.lbl}>Fuel Type</span>
          <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '0.9' }}>
            {fuelGuess}
          </span>
        </div>

        <div className={styles.microNote}>(Please consult the dealer before indicating option)</div>

        <div className={styles.lineRow}>
          <span className={styles.lbl}>Customer Name :</span>
          <span className={`${styles.fillLine} ${styles.ink}`}>{customerUpper}</span>
        </div>

        <div className={styles.lineRow}>
          <span className={styles.lbl}>Communication Address:</span>
          <span className={styles.chkWrap}>
            <span className={styles.chkBox}>{isCompany ? '' : '✓'}</span> Res
          </span>
          <span className={styles.chkWrap}>
            <span className={styles.chkBox}>{isCompany ? '✓' : ''}</span> Off
          </span>
          <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: 1 }}>
            {addressUpper}
          </span>
          <span className={styles.lbl}>PIN</span>
          <span className={styles.pinGrid}>
            {pinDigits.map((d, idx) => (
              <span key={idx} className={`${styles.pinCell} ${styles.ink}`}>
                {d.trim()}
              </span>
            ))}
          </span>
        </div>

        <div className={styles.lineRow}>
          <span className={styles.lbl}>Resi. No.</span>
          <span className={styles.fillLine} style={{ flex: '0.9' }} />
          <span className={styles.lbl}>Mob No. :</span>
          <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '1' }}>
            {mobileGuess}
          </span>
          <span className={styles.lbl}>Email ID :</span>
          <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '1.2' }}>
            {emailValue}
          </span>
        </div>

        <div className={styles.lineRow}>
          <span className={styles.lbl}>Customer ID :</span>
          <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '0.9' }}>
            {data.customer_code || booking.customer_id || ''}
          </span>
          <span className={styles.lbl}>Occupation :</span>
          <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '1.4' }}>
            {isCompany ? 'BUSINESS' : rawData.occupation || ''}
          </span>
        </div>

        <div className={styles.lineRow}>
          <span className={styles.lbl}>Registration :</span>
          <span className={styles.chkWrap}>
            <span className={styles.chkBox}>{isWhiteBoard ? '✓' : ''}</span> White Board
          </span>
          <span className={styles.chkWrap}>
            <span className={styles.chkBox}>{!isWhiteBoard ? '✓' : ''}</span> Yellow Board
          </span>
          <span className={styles.lblMuted}>( State Permit / All India Permit )</span>
        </div>

        <div className={styles.lineRow}>
          <span className={styles.lbl}>Vehicle Booked</span>
          <span className={styles.chkWrap}>
            <span className={styles.chkBox}>{data.existing_customer !== 'yes' ? '✓' : ''}</span> First Purchase
          </span>
          <span className={styles.chkWrapCol}>
            <span>
              <span className={styles.chkBox}>{data.existing_customer === 'yes' ? '✓' : ''}</span> Additional
            </span>
            <span className={styles.subFill}>
              Vehicle already owned <span className={styles.subUnderline} />
            </span>
          </span>
          <span className={styles.chkWrapCol}>
            <span>
              <span className={styles.chkBox} /> Replacement
            </span>
            <span className={styles.subFill}>
              Current vehicle that is being replaced <span className={styles.subUnderline} />
            </span>
          </span>
        </div>

        <div className={styles.lineRow}>
          <span className={styles.lbl}>Mode of Purchase</span>
          <span className={styles.chkWrap}>
            <span className={styles.chkBox}>{purchaseMode === 'cash' ? '✓' : ''}</span> Cash
          </span>
          <span className={styles.chkWrapCol}>
            <span>
              <span className={styles.chkBox}>{purchaseMode === 'own_finance' ? '✓' : ''}</span> Own Finance
            </span>
            <span className={styles.subFill}>
              Bank{' '}
              <span className={`${styles.subUnderline} ${styles.ink}`}>
                {purchaseMode === 'own_finance' ? financierName : ''}
              </span>
            </span>
          </span>
          <span className={styles.chkWrapCol}>
            <span>
              <span className={styles.chkBox}>{purchaseMode === 'in_house_finance' ? '✓' : ''}</span> In House Finance
            </span>
            <span className={styles.subFill}>
              Preferred{' '}
              <span className={`${styles.subUnderline} ${styles.ink}`}>
                {purchaseMode === 'in_house_finance' ? financierName : ''}
              </span>
            </span>
          </span>
        </div>
      </div>

      {/* Main Two-Column Section: Particulars Table + Purchase Boxes */}
      <div className={styles.midSectionGrid}>
        {/* Faint Toyota-style watermark circle */}
        <div className={styles.watermarkCrest} aria-hidden="true">
          <svg viewBox="0 0 120 80" fill="none" stroke="currentColor" strokeWidth="4">
            <ellipse cx="60" cy="40" rx="54" ry="34" />
            <ellipse cx="60" cy="24" rx="22" ry="11" />
            <ellipse cx="60" cy="40" rx="14" ry="34" />
          </svg>
        </div>

        {/* Left: Particulars Table */}
        <table className={styles.partTable}>
          <thead>
            <tr>
              <th>PARTICULARS</th>
              <th className={styles.amountCol}>AMOUNT</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Vehicle Cost (Ex-showroom Price)</td>
              <td className={styles.amountCell} />
            </tr>
            <tr>
              <td>Toyota Protect (Standard/Add-on)</td>
              <td className={styles.amountCell} />
            </tr>
            <tr>
              <td>Registration + Road Tax</td>
              <td className={styles.amountCell} />
            </tr>
            <tr className={styles.handwrittenOverlayRow}>
              <td>TGA (Selected)</td>
              <td className={styles.amountCell} rowSpan={3}>
                <span className={`${styles.ink} ${styles.prevailingHand}`}>
                  Price prevailing at the time of delivery will be applicable
                </span>
              </td>
            </tr>
            <tr>
              <td>Smiles Package / Long Life Body Coating</td>
            </tr>
            <tr>
              <td>Extended Warranty</td>
            </tr>
            <tr>
              <td>Others</td>
              <td className={styles.amountCell} />
            </tr>
            <tr>
              <td>Others</td>
              <td className={styles.amountCell} />
            </tr>
            <tr>
              <td>Others</td>
              <td className={styles.amountCell} />
            </tr>
            <tr className={styles.subBand}>
              <th>
                TOTAL ON ROAD PRICE (A) <span className={styles.bandNote}>Booking</span>
              </th>
              <th className={styles.amountCol}>Balance</th>
            </tr>
            <tr>
              <td>Total Loan Amount</td>
              <td className={styles.amountCell} />
            </tr>
            <tr>
              <td>Advance EMI + Processing fee / Stamp Duty</td>
              <td className={styles.amountCell} />
            </tr>
            <tr>
              <td>Down Payment</td>
              <td className={styles.amountCell} />
            </tr>
            <tr className={styles.subBand}>
              <th>BALANCE TO BE PAID</th>
              <th />
            </tr>
            <tr>
              <td>Other Deduction</td>
              <td className={styles.amountCell} />
            </tr>
            <tr>
              <td>Used car procurement Price</td>
              <td className={styles.amountCell} />
            </tr>
            <tr>
              <td>Total Discount / Scheme Offered for the month</td>
              <td className={`${styles.amountCell} ${styles.ink}`}>
                {discountVal > 0 ? `${discountVal.toLocaleString('en-IN')}/-` : ''}
              </td>
            </tr>
            <tr className={styles.netRow}>
              <th>Net Amount Payable</th>
              <td className={styles.amountCell} />
            </tr>
          </tbody>
        </table>

        {/* Right: Individual Purchase & Company Purchase Cards */}
        <div className={styles.purchaseBoxesCol}>
          <div className={styles.purchaseBox}>
            <div className={styles.purchaseBoxHeader}>INDIVIDUAL PURCHASE</div>
            <div className={styles.purchaseBoxBody}>
              <div className={styles.boxField}>
                <span>Customer Name</span>
                <span className={`${styles.boxUnderline} ${styles.ink}`}>
                  {!isCompany ? regUpper || customerUpper : ''}
                </span>
              </div>
              <div className={styles.nomineeRow}>
                <div className={styles.nomineeLeft}>
                  <span>Name of Nominee/s</span>
                  <small>
                    (No change of name or transfer is permissible unless it is in favour of Nominee)
                    (Note: to be filled at the time of booking )
                  </small>
                </div>
                <span className={`${styles.nomineeFill} ${styles.ink}`}>
                  {!isCompany ? nomineeText : ''}
                </span>
              </div>
              <div className={styles.boxField}>
                <span>Mother&apos;s Maiden Name</span>
                <span className={styles.boxUnderline} />
              </div>
            </div>
          </div>

          <div className={styles.purchaseBox}>
            <div className={styles.purchaseBoxHeader}>COMPANY PURCHASE</div>
            <div className={styles.purchaseBoxBody}>
              <div className={styles.boxField}>
                <span>Company Name</span>
                <span className={`${styles.boxUnderline} ${styles.ink}`}>
                  {isCompany ? customerUpper : ''}
                </span>
              </div>
              <div className={styles.boxField}>
                <span>Main User of the vehicle:</span>
                <span className={`${styles.boxUnderline} ${styles.ink}`}>
                  {isCompany ? regUpper || (data.contact_person || '').toUpperCase() : ''}
                </span>
              </div>
              <div className={styles.boxField}>
                <span>Contact person Name :</span>
                <span className={`${styles.boxUnderline} ${styles.ink}`}>
                  {(data.contact_person || '').toUpperCase()}
                </span>
              </div>
              <div className={styles.boxField}>
                <span>Designation :</span>
                <span className={styles.boxUnderline} />
              </div>
              <div className={styles.boxField}>
                <span>Driving Licence Number:</span>
                <span className={styles.boxUnderline} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Demographics Strip */}
      <div className={styles.demoStrip}>
        <div className={styles.demoRow}>
          <span className={styles.lbl}>Date of Birth</span>
          <span className={styles.fillLine} style={{ flex: '0.8' }} />
          <span className={styles.lbl}>Marital Status</span>
          <span className={styles.chkWrap}>
            <span className={styles.chkBox} /> Married
          </span>
          <span className={styles.chkWrap}>
            <span className={styles.chkBox} /> Unmarried
          </span>
          <span className={styles.lbl}>Wedding Anniversary</span>
          <span className={styles.fillLine} style={{ flex: '0.9' }} />
        </div>
        <div className={styles.demoRow}>
          <span className={styles.lbl}>Family Size</span>
          <span className={styles.fillLine} style={{ flex: '0.8' }} />
          <span className={styles.lbl}>Family Status:</span>
          <span className={styles.chkWrap}>
            <span className={styles.chkBox} /> Nuclear
          </span>
          <span className={styles.chkWrap}>
            <span className={styles.chkBox} /> Joint
          </span>
          <span className={styles.lbl}>Qualification:</span>
          <span className={styles.fillLine} style={{ flex: '1.1' }} />
        </div>
        <div className={styles.demoRow}>
          <span className={styles.lbl}>Income Group :</span>
          <span className={styles.chkWrap}><span className={styles.chkBox} /> 2-4 lacs</span>
          <span className={styles.chkWrap}><span className={styles.chkBox} /> 4-6 lacs</span>
          <span className={styles.chkWrap}><span className={styles.chkBox} /> 6-8 lacs</span>
          <span className={styles.chkWrap}><span className={styles.chkBox} /> 8-10 lacs</span>
          <span className={styles.chkWrap}><span className={styles.chkBox} /> 10-15 lacs</span>
          <span className={styles.chkWrap}><span className={styles.chkBox} /> 15-20 lacs</span>
          <span className={styles.chkWrap}><span className={styles.chkBox} /> Above 20 lacs</span>
        </div>
      </div>

      {/* Payment Details Shaded Section */}
      <div className={styles.shadedSection}>
        <div className={styles.shadedBar}>Payment Details</div>
        <div className={styles.shadedBody}>
          <div className={styles.lineRow}>
            <span>
              Payment towards the booking amount of the vehicle to be made by way of Cash / Cheque/ Demand Draft / Pay order in favour of{' '}
              <span className={styles.inlineUnderline}>Nippon Motor Corporation Pvt. Ltd.</span>
            </span>
          </div>
          <div className={styles.lineRow}>
            <span className={styles.chkWrap}>
              <span className={styles.chkBox}>{payAmount > 0 ? '✓' : ''}</span> Cheque/ DD/ PO / Cash Details
            </span>
          </div>
          <div className={styles.lineRow}>
            <span>Payment Instrument No.</span>
            <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '1.1' }}>
              {payRef ? `${payMethod ? `${payMethod} ` : ''}${payRef}` : ''}
            </span>
            <span>Date:</span>
            <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '0.7' }}>
              {payDate}
            </span>
            <span>Amount:</span>
            <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '0.75' }}>
              {payAmount > 0 ? `${payAmount.toLocaleString('en-IN')}/-` : ''}
            </span>
            <span>Drawn on (Bank Name):</span>
            <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '0.9' }}>
              {advancePayment?.receipt_no ? `Rcpt #${advancePayment.receipt_no}` : ''}
            </span>
          </div>

          <p className={styles.declPara}>
            I understand and agree that the vehicle specification, price &amp; statutory levies shall be as applicable on the date of delivery by the dealer &amp; irrespective of booking date or reasons of delay in delivery. I have carefully read the terms &amp; conditions stated above &amp; overleaf. These have also been explained to me in the language which I understand. Accordingly, I agree to all the terms &amp; conditions. I hereby confirm that I have provided the correct &amp; complete information.
          </p>

          <div className={styles.custSigRow}>
            <div>
              <span>Date: </span>
              <span className={`${styles.inlineUnderline} ${styles.ink}`}>{bookingSlashDate}</span>
            </div>
            <div>
              <span>Likely Delivery Date: </span>
              <span className={`${styles.inlineUnderline} ${styles.ink}`}>0-3 months</span>
              <span style={{ marginLeft: '4px' }}>(Special occasion)</span>
            </div>
            <div className={styles.custSigRight}>Customer signature</div>
          </div>
        </div>
      </div>

      {/* Order Details Bottom Counterfoil */}
      <div className={styles.shadedSection} style={{ marginTop: '6px' }}>
        <div className={styles.shadedBar}>Order Details</div>
        <div className={styles.shadedBody}>
          <div className={styles.lineRow}>
            <span>Received order booking along with Cash / Cheque / DD/ PO No.</span>
            <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '1' }}>
              {payRef}
            </span>
            <span>Dtd</span>
            <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '0.65' }}>
              {payDate}
            </span>
            <span>for Rs</span>
            <span className={`${styles.fillLine} ${styles.ink}`} style={{ flex: '0.7' }}>
              {payAmount > 0 ? `${payAmount.toLocaleString('en-IN')}/-` : ''}
            </span>
            <span>which is</span>
          </div>
          <div style={{ fontSize: '9px' }}>subject to terms and conditions overleaf.</div>
          <div style={{ fontSize: '9px', marginTop: '2px' }}>
            The allocation of the vehicle will be made on &ldquo; first come first serve basis&rdquo;.
          </div>

          <div className={styles.dealerFooterRow}>
            <div>
              <span>Date: </span>
              <span className={`${styles.inlineUnderline} ${styles.ink}`}>{bookingSlashDate}</span>
              <div style={{ marginTop: '3px', fontSize: '9px', color: '#475569' }}>
                SO: <strong>{booking.so_name || 'Sales Officer'}</strong>
                {data.tl_name ? ` · TL: ${data.tl_name}` : ''}
              </div>
            </div>

            <div className={styles.sealLabel}>
              Seal: {booking.branches?.name ? `(${booking.branches.name.split('(')[0].trim()})` : ''}
            </div>

            <div className={styles.dealerSigWrap}>
              {isVerified && (
                <div className={styles.obfVerifiedSealWrapper}>
                  <img
                    src="/images/verified.png"
                    alt="Dealer Verified Stamp"
                    className={styles.obfVerifiedSealImg}
                  />
                  <div className={styles.obfSignatureInfo}>
                    <span className={styles.obfSignerTitle}>Signed · Sales Manager</span>
                    <span className={styles.obfSignerName}>{smSignerName}</span>
                    <span className={styles.obfSignerTimestamp}>
                      {smSignedAt
                        ? new Date(smSignedAt).toLocaleString('en-IN', {
                            timeZone: 'Asia/Kolkata',
                            dateStyle: 'medium',
                          })
                        : 'Verified'}
                    </span>
                    {allocationRef && <span className={styles.obfSignerVin}>VIN: {allocationRef}</span>}
                  </div>
                </div>
              )}
              <span>Authorised Signatory of the Dealer</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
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
  const { data, allocationRef } = resolveObfContext(booking, advancePayment, submission);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        style={{
          background: '#0f172a',
          color: '#ffffff',
          border: 'none',
          padding: '8px 14px',
          borderRadius: '6px',
          fontSize: '13px',
          fontWeight: 600,
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '8px',
        }}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="16" y1="13" x2="8" y2="13" />
          <line x1="16" y1="17" x2="8" y2="17" />
          <polyline points="10 9 9 9 8 9" />
        </svg>
        <span>Preview OBF</span>
      </button>

      {open && (
        <div
          className={styles.backdrop}
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Order Booking Form Preview"
        >
          <div className={styles.modalHeader} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalTitle}>
              <span>Order Booking Form</span>
              {(data.booking_number || allocationRef) && (
                <span className={styles.modalSubMeta}>
                  {[data.booking_number ? `Order ${data.booking_number}` : null, allocationRef]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
            </div>
            <div className={styles.modalControls}>
              <button
                type="button"
                className={styles.printBtn}
                onClick={() => window.print()}
              >
                Print A4
              </button>
              <button
                type="button"
                className={styles.closeBtn}
                onClick={() => setOpen(false)}
              >
                Close
              </button>
            </div>
          </div>

          <ObfDocumentSheet booking={booking} advancePayment={advancePayment} submission={submission} />
        </div>
      )}
    </>
  );
}
