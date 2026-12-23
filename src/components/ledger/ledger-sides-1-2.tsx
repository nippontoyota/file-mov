'use client';

import { useEffect, useState } from 'react';
import type { CustomerFileLedgerProps, LedgerScope, ResolvedLedgerView } from './ledger-types';
import { formatLedgerInr, formatLedgerShortDate } from './ledger-types';
import styles from './customer-file-ledger.module.css';

function LedgerCustomerPhotoThumb({ documentId }: { documentId: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!documentId) return;
    let active = true;
    let objectUrl: string | null = null;
    fetch(`/api/booking-documents/${documentId}`)
      .then(async (r) => {
        if (!r.ok) return null;
        const ct = r.headers.get('content-type') || '';
        if (!ct.startsWith('image/')) return null;
        const blob = await r.blob();
        objectUrl = URL.createObjectURL(blob);
        return objectUrl;
      })
      .then((resolved) => {
        if (active && resolved) setUrl(resolved);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [documentId]);

  if (!url) return null;
  return (
    <img
      src={url}
      alt="Customer Passport Photo"
      style={{ width: '100%', height: '100%', maxHeight: 82, objectFit: 'cover', display: 'block' }}
    />
  );
}

function PinBoxes({ digits }: { digits: string[] }) {
  return (
    <span className={styles.pinStrip}>
      <span className={styles.cellLabel} style={{ marginRight: 2 }}>Pin</span>
      {digits.map((d, i) => (
        <span key={i} className={styles.pinDigitCell}>
          {d}
        </span>
      ))}
    </span>
  );
}

export function LedgerSide1Cover({
  props,
  vm,
  inSpread = false,
}: {
  props: CustomerFileLedgerProps;
  vm: ResolvedLedgerView;
  inSpread?: boolean;
}) {
  const f20 = props.savedForm20;
  const sub = props.submission;
  const s1 = vm.regStage1;
  const branchName = props.branchName || props.booking.branches?.name || 'Kalamassery';
  const rtoName =
    s1?.rto_name ||
    (f20?.licensing_authority ? f20.licensing_authority.replace('Sub RT Office, ', '') : branchName);

  const isHypothecated =
    s1?.finance_source === 'dlr_dsa' ||
    Boolean(f20?.agreement_type && f20.agreement_type !== 'none') ||
    vm.parsed.purchase_mode === 'in_house_finance' ||
    vm.parsed.purchase_mode === 'own_finance';
  const finLabel =
    s1?.hypothecation ||
    (isHypothecated
      ? [f20?.financier_name || vm.parsed.financier_name, f20?.financier_address].filter(Boolean).join(', ')
      : vm.allocationRef || vm.parsed.customer_name
      ? 'CASH PURCHASE'
      : '');
  const hasInsuranceNippon = s1?.insurance_provider ? s1.insurance_provider === 'nippon' : Boolean(props.insurancePolicy?.company_name || f20?.insurance_company);
  const hasInsuranceDirect = s1?.insurance_provider === 'direct';
  const isPrivate = s1?.insurance_usage ? s1.insurance_usage === 'private' : false;
  const isTaxi = s1?.insurance_usage === 'taxi';
  const nomineeAge = s1?.nominee_age || vm.raw.nominee_age || '';

  return (
    <div className={`${styles.cardboardSheet} ${inSpread ? styles.cardboardSheetInSpread : ''}`}>
      <div className={`${styles.clothSpine} ${styles.clothSpineLeft}`} aria-hidden="true" />
      <div className={`${styles.sheetInner} ${props.compact ? styles.sheetInnerCompact : ''}`}>
        {/* Top Header */}
        <div className={styles.side1HeaderRow}>
          <div className={styles.gstBox}>
            <span>GST Billing</span>
            <span className={styles.checkSquare}>{vm.gstYes ? '✓' : ''}</span>
          </div>
          <div className={styles.side1TitleWrap}>
            <div className={styles.side1Brand}>NIPPON TOYOTA</div>
            <div className={styles.side1Sub}>CUSTOMER FILE</div>
          </div>
          <table className={styles.permTempTable}>
            <tbody>
              <tr>
                <td>
                  <span className={`${styles.pillOption} ${vm.regPerm ? styles.pillOptionCircled : ''}`}>
                    Permanent
                  </span>
                </td>
                <td>
                  <span className={`${styles.pillOption} ${vm.regTemp ? styles.pillOptionCircled : ''}`}>
                    Temporary
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Meta Rows */}
        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '13%' }} />
            <col style={{ width: '37%' }} />
            <col style={{ width: '15%' }} />
            <col style={{ width: '35%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td className={styles.cellLabel}>SO Name</td>
              <td><span className={styles.inkBlue}>{vm.soName}</span></td>
              <td className={styles.cellLabel}>TL Name</td>
              <td><span className={styles.inkBlue}>{vm.tlName}</span></td>
            </tr>
            <tr>
              <td className={styles.cellLabel}>Cust Code</td>
              <td><span className={styles.inkBlack}>{vm.parsed.customer_code}</span></td>
              <td className={styles.cellLabel}>Enquiry No.</td>
              <td><span className={styles.inkBlack}>{vm.parsed.enquiry_number}</span></td>
            </tr>
            <tr>
              <td className={styles.cellLabel}>Booking No</td>
              <td><span className={styles.inkBlack}>{vm.parsed.booking_number}</span></td>
              <td className={styles.cellLabel}>Date</td>
              <td><span className={styles.inkBlue}>{vm.bookingDateStr}</span></td>
            </tr>
          </tbody>
        </table>

        {/* BOOKING DETAILS */}
        <div className={styles.shadeHeader}>BOOKING DETAILS</div>
        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '24%' }} />
            <col style={{ width: '40%' }} />
            <col style={{ width: '16%' }} />
            <col style={{ width: '20%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td className={styles.cellLabel}>Customer Name</td>
              <td colSpan={3}><span className={styles.inkBlue}>{vm.parsed.customer_name}</span></td>
            </tr>
            <tr>
              <td className={styles.cellLabel}>Communication Address :</td>
              <td colSpan={2} className={styles.cellLabel}>Contact Person</td>
              <td><span className={styles.inkBlue}>{vm.parsed.contact_person}</span></td>
            </tr>
            <tr>
              <td colSpan={4} style={{ height: 34, verticalAlign: 'top' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 8 }}>
                  <span className={styles.inkBlue} style={{ whiteSpace: 'pre-wrap' }}>
                    {vm.parsed.communication_address}
                  </span>
                  <PinBoxes digits={vm.commPinDigits} />
                </div>
              </td>
            </tr>
          </tbody>
        </table>

        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '17%' }} />
            <col style={{ width: '17%' }} />
            <col style={{ width: '15%' }} />
            <col style={{ width: '17%' }} />
            <col style={{ width: '17%' }} />
            <col style={{ width: '17%' }} />
          </colgroup>
          <thead>
            <tr>
              <th>Model</th>
              <th>Suffix 1</th>
              <th>Suffix 2</th>
              <th>Colour 1</th>
              <th>Colour 2</th>
              <th>Interior Colour</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className={styles.inkCenter}><span className={styles.inkBlue}>{vm.parsed.model}</span></td>
              <td className={styles.inkCenter}><span className={styles.inkBlue}>{vm.parsed.suffix_1}</span></td>
              <td />
              <td className={styles.inkCenter}><span className={styles.inkBlue}>{vm.parsed.colour_1}</span></td>
              <td />
              <td className={styles.inkCenter}><span className={styles.inkBlue}>{vm.parsed.interior_colour}</span></td>
            </tr>
          </tbody>
        </table>

        <div className={styles.gridBox} style={{ padding: '3px 6px' }}>
          <div className={styles.cellLabel}>Special Request</div>
          <div className={styles.signRow2Col}>
            <div className={styles.signSlot}>
              {vm.soName && (
                <span className={`${styles.signScript} ${styles.signScriptBlue}`}>
                  {vm.soName.split(' ')[0]}
                </span>
              )}
              <span className={styles.signCaption}>SO Sign</span>
            </div>
            <div className={styles.signSlot}>
              {vm.isTlApproved && (
                <span className={`${styles.signScript} ${styles.signScriptBlue}`}>
                  {(vm.tlName || 'TL').split(' ')[0]}
                </span>
              )}
              <span className={styles.signCaption}>TL Sign</span>
            </div>
          </div>
        </div>

        {/* REGISTRATION */}
        <div className={styles.shadeHeader}>REGISTRATION</div>
        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '24%' }} />
            <col style={{ width: '34%' }} />
            <col style={{ width: '14%' }} />
            <col style={{ width: '28%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td className={styles.cellLabel}>Customer Name</td>
              <td colSpan={3}>
                <span className={styles.inkBlue}>
                  {s1?.customer_name || f20?.full_name || vm.parsed.registration_name || vm.parsed.customer_name}
                </span>
              </td>
            </tr>
            <tr>
              <td className={styles.cellLabel}>S/o - D/o - W/o - Designation</td>
              <td><span className={styles.inkBlue}>{s1?.relation_designation || f20?.son_wife_daughter_of || ''}</span></td>
              <td className={styles.cellLabel}>RTO Name</td>
              <td><span className={styles.inkBlue}>{rtoName}</span></td>
            </tr>
            <tr>
              <td colSpan={2} style={{ height: 48, verticalAlign: 'top' }}>
                <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%' }}>
                  <div>
                    <span className={styles.cellLabel}>Permanent Address : </span>
                    <span className={styles.inkBlue}>
                      {s1?.permanent_address || f20?.permanent_address || vm.parsed.registration_address || vm.parsed.communication_address}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <PinBoxes digits={vm.permPinDigits} />
                  </div>
                </div>
              </td>
              <td colSpan={2} style={{ height: 48, verticalAlign: 'top' }}>
                <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%' }}>
                  <div>
                    <span className={styles.cellLabel}>Temporary Address : </span>
                    <span className={styles.inkBlue}>
                      {s1?.temporary_address || f20?.temporary_address || vm.parsed.communication_address}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <PinBoxes digits={vm.tempPinDigits} />
                  </div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>

        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '14%' }} />
            <col style={{ width: '20%' }} />
            <col style={{ width: '13%' }} />
            <col style={{ width: '20%' }} />
            <col style={{ width: '13%' }} />
            <col style={{ width: '20%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td className={styles.cellLabel}>Model</td>
              <td><span className={styles.inkBlue}>{vm.parsed.registration_model || vm.parsed.model}</span></td>
              <td className={styles.cellLabel}>Suffix</td>
              <td><span className={styles.inkBlue}>{vm.parsed.registration_suffix || vm.parsed.suffix_1}</span></td>
              <td className={styles.cellLabel}>Colour</td>
              <td><span className={styles.inkBlue}>{vm.parsed.registration_colour || vm.parsed.colour_1}</span></td>
            </tr>
          </tbody>
        </table>

        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '22%' }} />
            <col style={{ width: '28%' }} />
            <col style={{ width: '22%' }} />
            <col style={{ width: '28%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td className={styles.cellLabel}>Mobile No. (Adhar) :</td>
              <td><span className={styles.inkBlue}>{s1?.mobile_aadhaar || f20?.mobile_number || ''}</span></td>
              <td className={styles.cellLabel}>Mobile No. (Fastag) :</td>
              <td><span className={styles.inkBlue}>{s1?.mobile_fastag || f20?.mobile_number || vm.parsed.mobile || ''}</span></td>
            </tr>
            <tr>
              <td className={styles.cellLabel}>E-mail</td>
              <td><span className={styles.inkBlue}>{s1?.email || vm.parsed.email || vm.raw.email || ''}</span></td>
              <td className={styles.cellLabel}>PAN No :</td>
              <td><span className={styles.inkBlue}>{s1?.pan_no || f20?.pan_number || ''}</span></td>
            </tr>
          </tbody>
        </table>

        {/* FINANCE */}
        <div className={styles.shadeHeader}>FINANCE</div>
        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '32%' }} />
            <col style={{ width: '34%' }} />
            <col style={{ width: '17%' }} />
            <col style={{ width: '17%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td className={styles.cellLabel} />
              <td />
              <td className={styles.cellLabel} style={{ textAlign: 'center' }}>
                <span className={`${styles.pillOption} ${isHypothecated ? styles.pillOptionCircled : ''}`}>
                  Dir DSA
                </span>
              </td>
              <td className={styles.cellLabel} style={{ textAlign: 'center' }}>
                <span className={`${styles.pillOption} ${!isHypothecated ? styles.pillOptionCircled : ''}`}>
                  Customer
                </span>
              </td>
            </tr>
            <tr>
              <td className={styles.cellLabel}>Hypothecation (with branch)</td>
              <td colSpan={3}><span className={styles.inkBlue}>{finLabel}</span></td>
            </tr>
          </tbody>
        </table>

        {/* INSURANCE */}
        <div className={styles.shadeHeader}>INSURANCE</div>
        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '16%' }} />
            <col style={{ width: '16%' }} />
            <col style={{ width: '16%' }} />
            <col style={{ width: '16%' }} />
            <col style={{ width: '18%' }} />
            <col style={{ width: '18%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td style={{ textAlign: 'center' }}>
                <span className={`${styles.pillOption} ${hasInsuranceNippon ? styles.pillOptionCircled : ''}`}>
                  Nippon
                </span>
              </td>
              <td style={{ textAlign: 'center' }}>
                <span className={`${styles.pillOption} ${hasInsuranceDirect ? styles.pillOptionCircled : ''}`}>
                  Direct
                </span>
              </td>
              <td style={{ textAlign: 'center' }}>
                <span className={`${styles.pillOption} ${isPrivate ? styles.pillOptionCircled : ''}`}>
                  Private
                </span>
              </td>
              <td style={{ textAlign: 'center' }}>
                <span className={`${styles.pillOption} ${isTaxi ? styles.pillOptionCircled : ''}`}>
                  Taxi
                </span>
              </td>
              <td style={{ textAlign: 'center' }}>NCB</td>
              <td style={{ textAlign: 'center' }}>
                <span className={styles.inkBlue}>
                  {s1?.insurance_ncb ? (s1.insurance_ncb === 'yes' ? `Yes${s1.insurance_ncb_pct ? ` (${s1.insurance_ncb_pct}%)` : ''}` : 'No') : 'Yes / No'}
                </span>
              </td>
            </tr>
            <tr>
              <td className={styles.cellLabel}>Special Request</td>
              <td colSpan={2}><span className={styles.inkBlue}>{s1?.insurance_special_request || ''}</span></td>
              <td className={styles.cellLabel}>Driving Licence No.</td>
              <td colSpan={2}><span className={styles.inkBlue}>{s1?.driving_licence_no || vm.raw.dl_no || ''}</span></td>
            </tr>
          </tbody>
        </table>

        {/* Nominee Details */}
        <div className={styles.shadeHeader}>Nominee Details</div>
        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '40%' }} />
            <col style={{ width: '25%' }} />
            <col style={{ width: '35%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td><span className={styles.cellLabel}>Name : </span><span className={styles.inkBlue}>{s1?.nominee_name || f20?.nominee_name || vm.parsed.nominee_name || ''}</span></td>
              <td><span className={styles.cellLabel}>Age : </span><span className={styles.inkBlue}>{nomineeAge}</span></td>
              <td><span className={styles.cellLabel}>Relation : </span><span className={styles.inkBlue}>{s1?.nominee_relation || f20?.nominee_relationship || vm.parsed.nominee_relation || ''}</span></td>
            </tr>
          </tbody>
        </table>

        {/* DELIVERY */}
        <div className={styles.shadeHeader}>DELIVERY</div>
        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '50%' }} />
            <col style={{ width: '50%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td>
                <span className={styles.cellLabel}>Date : </span>
                <span className={styles.inkBlue}>{vm.deliveryDateStr}</span>
              </td>
              <td>
                <span className={styles.cellLabel}>Time : </span>
                <span className={styles.inkBlue}>{s1?.delivery_time || ''}</span>
              </td>
            </tr>
          </tbody>
        </table>
        <div className={styles.gridBox} style={{ padding: '3px 6px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
            <span className={styles.cellLabel}>Discount Details</span>
            {s1?.discount_details && <span className={styles.inkBlue}>{s1.discount_details}</span>}
          </div>
          <div className={styles.signRow2Col}>
            <div className={styles.signSlot}>
              {vm.soName && (
                <span className={`${styles.signScript} ${styles.signScriptBlue}`}>
                  {vm.soName.split(' ')[0]}
                </span>
              )}
              <span className={styles.signCaption}>SO Sign</span>
            </div>
            <div className={styles.signSlot}>
              {vm.isTlApproved && (
                <span className={`${styles.signScript} ${styles.signScriptBlue}`}>
                  {(vm.tlName || 'TL').split(' ')[0]}
                </span>
              )}
              <span className={styles.signCaption}>TL Sign</span>
            </div>
          </div>
        </div>

        {/* ALLOTMENT only for office use */}
        <div className={styles.shadeHeader}>ALLOTMENT only for office use</div>
        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '16%' }} />
            <col style={{ width: '20%' }} />
            <col style={{ width: '12%' }} />
            <col style={{ width: '20%' }} />
            <col style={{ width: '12%' }} />
            <col style={{ width: '20%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td className={styles.cellLabel}>Model</td>
              <td className={styles.inkCenter}><span className={styles.inkRed}>{vm.allocationRef ? vm.parsed.model : ''}</span></td>
              <td className={styles.cellLabel}>Suffix</td>
              <td className={styles.inkCenter}><span className={styles.inkRed}>{vm.allocationRef ? vm.parsed.suffix_1 : ''}</span></td>
              <td className={styles.cellLabel}>Colour</td>
              <td className={styles.inkCenter}><span className={styles.inkRed}>{vm.allocationRef ? vm.parsed.colour_1 : ''}</span></td>
            </tr>
            <tr>
              <td className={styles.cellLabel}>Chassis No</td>
              <td colSpan={5}><span className={styles.inkRed}>{vm.allocationRef}</span></td>
            </tr>
            <tr>
              <td className={styles.cellLabel}>Engine No</td>
              <td colSpan={2}><span className={styles.inkBlack}>{vm.engineNo}</span></td>
              <td colSpan={3}>
                <span className={styles.cellLabel}>RTO Application No: </span>
                <span className={styles.inkBlack}>{vm.vahanAppNo}</span>
              </td>
            </tr>
            <tr>
              <td className={styles.cellLabel}>Allotment No.</td>
              <td colSpan={5}>
                <span className={styles.inkRed}>
                  {vm.stockBlockRef
                    ? `${vm.stockBlockRef} · ${formatLedgerShortDate(sub?.stock_blocked_at || sub?.allocated_at)}`
                    : sub?.allocation_ref
                    ? `CTOMS · ${formatLedgerShortDate(sub.allocated_at)}`
                    : ''}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function LedgerSide2InsideLeft({
  props,
  vm,
  scope,
  inSpread = false,
}: {
  props: CustomerFileLedgerProps;
  vm: ResolvedLedgerView;
  scope?: LedgerScope;
  inSpread?: boolean;
}) {
  const f20 = props.savedForm20;
  const s2 = vm.regStage2;
  const side2Mode = scope?.side2Mode || 'full';
  const paymentRows = Array.from({ length: 7 }, (_, idx) => vm.allPayments[idx] || null);
  const priceRows = [
    { label: 'MODEL / VARIANT', val: [vm.parsed.model, vm.parsed.suffix_1].filter(Boolean).join(' '), isModel: true },
    { label: 'EX SHOWROOM', val: formatLedgerInr(vm.prices.exShowroom) },
    { label: 'TCS', val: formatLedgerInr(vm.prices.tcs) },
    { label: 'INSURANCE', val: formatLedgerInr(vm.prices.insurance) },
    { label: 'ROAD TAX', val: formatLedgerInr(vm.prices.roadTax) },
    { label: 'EXTENDED WARRANTY', val: formatLedgerInr(vm.prices.extendedWarranty) },
    { label: 'SMILES', val: formatLedgerInr(vm.prices.smiles) },
    { label: 'RTO FEES', val: formatLedgerInr(vm.prices.rtoFees) },
    { label: 'FASTAG', val: formatLedgerInr(vm.prices.fastag) },
    { label: 'VTD', val: formatLedgerInr(vm.prices.vtd) },
    { label: 'BASIC ACC (F+M)', val: formatLedgerInr(vm.prices.basicAcc) },
    { label: 'TEMP FEE', val: formatLedgerInr(vm.prices.tempFee) },
  ];

  if (side2Mode === 'cashier_receipts') {
    return (
      <div className={`${styles.cardboardSheet} ${inSpread ? styles.cardboardSheetInSpread : ''}`}>
        <div className={`${styles.sheetInner} ${props.compact ? styles.sheetInnerCompact : ''}`}>
          <div className={styles.shadeHeader}>CUSTOMER PAYMENTS &amp; RECEIPTS</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '2px 2px 4px', flexWrap: 'wrap' }}>
            <div>
              <span className={styles.cellLabelCaps}>CUSTOMER NAME : </span>
              <span className={styles.inkBlue}>{f20?.full_name || vm.parsed.registration_name || vm.parsed.customer_name}</span>
            </div>
            <div>
              <span className={styles.cellLabelCaps}>ORDER ID : </span>
              <span className={styles.inkBlack}>{vm.parsed.booking_number || '—'}</span>
            </div>
          </div>
          <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
            <colgroup>
              <col style={{ width: '17%' }} />
              <col style={{ width: '19%' }} />
              <col style={{ width: '40%' }} />
              <col style={{ width: '24%' }} />
            </colgroup>
            <thead>
              <tr><th colSpan={4}>CUSTOMER PAYMENTS</th></tr>
              <tr><th>RECPT No.</th><th>RECPT Dt.</th><th>PARTICULARS</th><th>AMOUNT</th></tr>
            </thead>
            <tbody>
              {paymentRows.map((pay, idx) => (
                <tr key={idx}>
                  <td><span className={styles.inkBlack}>{pay?.receipt_no || pay?.reference_no?.slice(-6) || ''}</span></td>
                  <td><span className={styles.inkBlack}>{formatLedgerShortDate(pay?.created_at)}</span></td>
                  <td className={styles.inkCenter}><span className={styles.inkBlack}>{pay?.payment_method ? pay.payment_method.toUpperCase() : ''}</span></td>
                  <td className={styles.rightAlign}><span className={styles.inkBlack}>{pay ? formatLedgerInr(pay.amount) : ''}</span></td>
                </tr>
              ))}
              <tr>
                <td colSpan={3} className={styles.cellLabelCaps} style={{ textAlign: 'center' }}>TOTAL - (D)</td>
                <td className={styles.rightAlign}><span className={styles.inkBlue}>{formatLedgerInr(vm.verifiedPaymentsTotal)}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (side2Mode === 'accessories_only') {
    return (
      <div className={`${styles.cardboardSheet} ${inSpread ? styles.cardboardSheetInSpread : ''}`}>
        <div className={`${styles.sheetInner} ${props.compact ? styles.sheetInnerCompact : ''}`}>
          <div className={styles.shadeHeader}>ACCESSORIES LEDGER</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '2px 2px 4px', flexWrap: 'wrap' }}>
            <div>
              <span className={styles.cellLabelCaps}>CUSTOMER NAME : </span>
              <span className={styles.inkBlue}>{f20?.full_name || vm.parsed.registration_name || vm.parsed.customer_name}</span>
            </div>
            <div>
              <span className={styles.cellLabelCaps}>CHASSIS NO : </span>
              <span className={styles.inkBlack}>{vm.allocationRef || 'Pending'}</span>
            </div>
          </div>
          <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
            <colgroup>
              <col style={{ width: '62%' }} />
              <col style={{ width: '38%' }} />
            </colgroup>
            <thead><tr><th colSpan={2}>ACCESSORIES SUMMARY</th></tr></thead>
            <tbody>
              <tr>
                <td className={styles.cellLabelCaps}>MODEL / VARIANT</td>
                <td className={styles.inkCenter}><span className={styles.inkBlue}>{[vm.parsed.model, vm.parsed.suffix_1].filter(Boolean).join(' ')}</span></td>
              </tr>
              <tr>
                <td className={styles.cellLabelCaps}>ACCESSORY BILL NO.</td>
                <td className={styles.inkCenter}><span className={styles.inkBlack}>{props.accessoriesRecord?.bill_number || 'Pending'}</span></td>
              </tr>
              <tr>
                <td className={styles.cellLabelCaps}>ACCESSORIES BILL - (B)</td>
                <td className={styles.rightAlign}><span className={styles.inkBlue}>{formatLedgerInr(vm.prices.accessoriesB) || '—'}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className={`${styles.cardboardSheet} ${inSpread ? styles.cardboardSheetInSpread : ''}`}>
      <div className={`${styles.sheetInner} ${props.compact ? styles.sheetInnerCompact : ''}`}>
        <div className={styles.shadeHeader}>CUSTOMER LEDGER</div>

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '2px 2px 4px', flexWrap: 'wrap' }}>
          <div>
            <span className={styles.cellLabelCaps}>CUSTOMER NAME : </span>
            <span className={styles.inkBlue}>
              {f20?.full_name || vm.parsed.registration_name || vm.parsed.customer_name}
            </span>
          </div>
          <div>
            <span className={styles.cellLabelCaps}>CHASSIS NO : </span>
            <span className={styles.inkBlack}>{vm.allocationRef}</span>
          </div>
        </div>

        {/* Side-by-side PRICES + CUSTOMER PAYMENTS */}
        <div style={{ display: 'grid', gridTemplateColumns: '0.95fr 1.05fr', gap: 6, alignItems: 'start' }}>
          {/* Left: PRICES */}
          <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
            <colgroup>
              <col style={{ width: '58%' }} />
              <col style={{ width: '42%' }} />
            </colgroup>
            <thead>
              <tr>
                <th colSpan={2}>PRICES</th>
              </tr>
            </thead>
            <tbody>
              {priceRows.map((row, idx) => (
                <tr key={idx}>
                  <td className={styles.cellLabelCaps}>{row.label}</td>
                  <td className={row.isModel ? styles.inkCenter : styles.rightAlign}>
                    <span className={row.isModel ? styles.inkBlue : styles.inkBlack}>{row.val}</span>
                  </td>
                </tr>
              ))}
              <tr>
                <td className={styles.cellLabelCaps}>TOTAL - (A)</td>
                <td className={styles.rightAlign}>
                  <span className={styles.inkBlack}>{formatLedgerInr(vm.prices.totalA)}</span>
                </td>
              </tr>
              <tr>
                <td className={styles.cellLabelCaps}>ACCESSORIES BILL - (B)</td>
                <td className={styles.rightAlign}>
                  <span className={styles.inkBlack}>{formatLedgerInr(vm.prices.accessoriesB)}</span>
                </td>
              </tr>
              <tr>
                <td className={styles.cellLabelCaps}>GRAND TOTAL - (A+B)=C</td>
                <td className={styles.rightAlign}>
                  <span className={styles.inkBlue}>{formatLedgerInr(vm.prices.grandTotalC)}</span>
                </td>
              </tr>
            </tbody>
          </table>

          {/* Right: CUSTOMER PAYMENTS + DISCOUNTS + ACC RECPT */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
              <colgroup>
                <col style={{ width: '17%' }} />
                <col style={{ width: '19%' }} />
                <col style={{ width: '40%' }} />
                <col style={{ width: '24%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th colSpan={4}>CUSTOMER PAYMENTS</th>
                </tr>
                <tr>
                  <th>RECPT No.</th>
                  <th>RECPT Dt.</th>
                  <th>PARTICULARS<br />(Cash/DD/CHQ/FT)</th>
                  <th>AMOUNT</th>
                </tr>
              </thead>
              <tbody>
                {paymentRows.map((pay, idx) => (
                  <tr key={idx}>
                    <td><span className={styles.inkBlack}>{pay?.receipt_no || pay?.reference_no?.slice(-6) || ''}</span></td>
                    <td><span className={styles.inkBlack}>{formatLedgerShortDate(pay?.created_at)}</span></td>
                    <td className={styles.inkCenter}>
                      <span className={styles.inkBlack}>
                        {pay?.payment_method ? pay.payment_method.toUpperCase() : ''}
                      </span>
                    </td>
                    <td className={styles.rightAlign}>
                      <span className={styles.inkBlack}>{pay ? formatLedgerInr(pay.amount) : ''}</span>
                    </td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={3} className={styles.cellLabelCaps} style={{ textAlign: 'center' }}>
                    TOTAL - (D)
                  </td>
                  <td className={styles.rightAlign}>
                    <span className={styles.inkBlue}>{formatLedgerInr(vm.verifiedPaymentsTotal)}</span>
                  </td>
                </tr>
              </tbody>
            </table>

            <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
              <colgroup>
                <col style={{ width: '75%' }} />
                <col style={{ width: '25%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th colSpan={2}>DISCOUNTS - TO BE DEDUCTED FROM SALES INVOICE - (E)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={styles.cellLabelCaps} style={{ textAlign: 'center' }}>
                    DISCOUNT APPROVAL SIGNATURE
                    {vm.isDiscountVerified && vm.approvedDiscount > 0 && (
                      <div style={{ fontSize: 9, fontWeight: 600, color: '#475569', textTransform: 'none', marginTop: 1 }}>
                        {vm.discountInvoiceTreatment === 'none'
                          ? `Off-Invoice: ${formatLedgerInr(vm.discountOffInvoice)}`
                          : vm.discountInvoiceTreatment === 'partial'
                          ? `Invoice: ${formatLedgerInr(vm.discountInvoiceDeduction)} · Off-Invoice: ${formatLedgerInr(vm.discountOffInvoice)}`
                          : 'Full Deduction on Sales Invoice'}
                        {(vm.smTkmShare > 0 || vm.smNipponShare > 0) &&
                          ` · TKM ${formatLedgerInr(vm.smTkmShare)} / Nippon ${formatLedgerInr(vm.smNipponShare)}`}
                      </div>
                    )}
                  </td>
                  <td className={styles.rightAlign}>
                    {vm.isDiscountVerified && (
                      <span className={styles.inkRed}>
                        {vm.discountInvoiceDeduction > 0
                          ? formatLedgerInr(vm.discountInvoiceDeduction)
                          : vm.approvedDiscount > 0
                          ? 'Rs. 0 (Off-Inv)'
                          : 'Nil'}
                        {' · '}
                        <span className={`${styles.signScript} ${styles.signScriptRed}`} style={{ fontSize: 12 }}>
                          {(vm.discountVerifierName || vm.smName || 'SM').split(' ')[0]}
                        </span>
                      </span>
                    )}
                  </td>
                </tr>
                <tr>
                  <td className={styles.cellLabelCaps} style={{ textAlign: 'center' }}>
                    TOTAL AMOUNT RECEIVED - (D+E)=F
                  </td>
                  <td className={styles.rightAlign}>
                    <span className={styles.inkBlack}>
                      {formatLedgerInr(vm.verifiedPaymentsTotal + vm.discountInvoiceDeduction)}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>

            <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
              <colgroup>
                <col style={{ width: '18%' }} />
                <col style={{ width: '18%' }} />
                <col style={{ width: '40%' }} />
                <col style={{ width: '24%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>ACC RECPT NO.</th>
                  <th>RECPT Dt.</th>
                  <th>PARTICULARS<br />(Cash/DD/CHQ/FT)</th>
                  <th>AMOUNT (G)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td />
                  <td />
                  <td />
                  <td />
                </tr>
                <tr>
                  <td colSpan={3} className={styles.cellLabelCaps} style={{ textAlign: 'center' }}>
                    AMOUNT RECEIVED INCLUDING ACCESSORY (F+G)=H
                  </td>
                  <td className={styles.rightAlign}>
                    <span className={styles.inkBlack}>
                      {formatLedgerInr(vm.verifiedPaymentsTotal + vm.discountInvoiceDeduction)}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* EXCESS AMOUNT DUE FOR REFUND */}
        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '62%' }} />
            <col style={{ width: '38%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td className={styles.cellLabelCaps} style={{ textAlign: 'center' }}>
                EXCESS AMOUNT DUE FOR REFUND - (H-C)
              </td>
              <td className={styles.inkCenter}>
                <span className={styles.inkBlack}>
                  {vm.excessRefund > 0 ? `Excess ${formatLedgerInr(vm.excessRefund)}/-` : ''}
                </span>
              </td>
            </tr>
          </tbody>
        </table>

        {/* PROVISIONAL APPROVAL */}
        <div className={styles.shadeHeader}>PROVISIONAL APPROVAL</div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '2px 0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className={styles.cellLabel}>Existing Customer :</span>
            <table className={styles.ledgerTable} style={{ width: 92 }}>
              <tbody>
                <tr>
                  <td style={{ textAlign: 'center' }}>
                    <span className={`${styles.pillOption} ${vm.existingCustomer === 'yes' ? styles.pillOptionCircled : ''}`}>
                      Yes
                    </span>
                  </td>
                  <td style={{ textAlign: 'center' }}>
                    <span className={`${styles.pillOption} ${vm.existingCustomer === 'no' ? styles.pillOptionCircled : ''}`}>
                      No
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className={styles.cellLabel}>No. of Vehicle :</span>
            <div className={styles.gridBox} style={{ minWidth: 84, height: 18, padding: '0 4px', display: 'flex', alignItems: 'center' }}>
              <span className={styles.inkBlue}>{s2?.no_of_vehicle || ''}</span>
            </div>
          </div>
        </div>

        <div className={styles.shadeHeader}>COMPLIMENTARY / DISCOUNT NOTE</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1.05fr 0.95fr', gap: 6 }}>
          <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
            <colgroup>
              <col style={{ width: '13%' }} />
              <col style={{ width: '58%' }} />
              <col style={{ width: '29%' }} />
            </colgroup>
            <thead>
              <tr>
                <th>S. No.</th>
                <th>PARTICULARS</th>
                <th>AMOUNT</th>
              </tr>
              <tr>
                <th colSpan={2}>CASH/VAS</th>
                <th className={styles.rightAlign}>
                  {s2?.cash_vas_amount ? formatLedgerInr(s2.cash_vas_amount) : ''}
                </th>
              </tr>
            </thead>
            <tbody>
              {[0, 1, 2, 3].map(idx => {
                const item = s2?.complimentary_items?.[idx];
                return (
                  <tr key={idx}>
                    <td style={{ textAlign: 'center' }}>{idx + 1}</td>
                    <td><span className={styles.inkBlue}>{item?.particulars || ''}</span></td>
                    <td className={styles.rightAlign}><span className={styles.inkBlack}>{item?.amount ? formatLedgerInr(item.amount) : ''}</span></td>
                  </tr>
                );
              })}
              <tr>
                <td colSpan={2} className={styles.shadeCell} style={{ textAlign: 'center' }}>TOTAL (G)</td>
                <td className={styles.rightAlign}>
                  <span className={styles.inkBlue}>
                    {formatLedgerInr(
                      Number(s2?.cash_vas_amount || 0) +
                        (s2?.complimentary_items || []).reduce((acc, it) => acc + (Number(it.amount) || 0), 0),
                    )}
                  </span>
                </td>
              </tr>
              <tr>
                <td colSpan={2} className={styles.cellLabel}>Additional Discount</td>
                <td className={styles.rightAlign}>
                  <span className={styles.inkRed}>
                    {formatLedgerInr(s2?.additional_discount || vm.approvedDiscount || vm.requestedDiscount)}
                  </span>
                </td>
              </tr>
              <tr>
                <td colSpan={2} className={styles.cellLabelCaps}>TOTAL</td>
                <td className={styles.rightAlign}>
                  <span className={styles.inkRed}>
                    {formatLedgerInr(
                      Number(s2?.cash_vas_amount || 0) +
                        (s2?.complimentary_items || []).reduce((acc, it) => acc + (Number(it.amount) || 0), 0) +
                        Number(s2?.additional_discount || vm.approvedDiscount || vm.requestedDiscount || 0),
                    )}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 78px', gap: 0, flex: 1 }}>
              <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
                <tbody>
                  <tr><th style={{ textAlign: 'left' }}>Source of Enquiry :</th></tr>
                  <tr><td style={{ height: 22 }}><span className={styles.inkBlue}>{s2?.source_of_enquiry || ''}</span></td></tr>
                  <tr><th style={{ textAlign: 'left' }}>Reffered by :</th></tr>
                  <tr><td style={{ height: 22 }}><span className={styles.inkBlue}>{s2?.referred_by || ''}</span></td></tr>
                  <tr><th style={{ textAlign: 'left' }}>Taxi / Pvt</th></tr>
                  <tr><td style={{ height: 22 }}><span className={styles.inkBlue}>{s2?.taxi_pvt || ''}</span></td></tr>
                </tbody>
              </table>
              <div className={styles.gridBox} style={{ borderLeft: 0, display: 'flex', flexDirection: 'column' }}>
                <div className={styles.shadeCell} style={{ fontSize: 8, textAlign: 'center', padding: '2px 4px', borderBottom: '1px solid #3f3f46' }}>
                  Customer Photo
                </div>
                <div style={{ flex: 1, minHeight: 82, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                  <LedgerCustomerPhotoThumb documentId={vm.customerPhotoDocId} />
                </div>
              </div>
            </div>

            <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
              <tbody>
                <tr><th>OTHER NEGOTIATIONS &amp; REMARKS</th></tr>
                <tr>
                  <td style={{ height: 34, verticalAlign: 'top' }}>
                    <span className={styles.inkBlue}>{vm.discountRemarks}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer 4 Role Signatures */}
        <div className={styles.signRow}>
          <div className={styles.signSlot}>
            {vm.soName && (
              <span className={`${styles.signScript} ${styles.signScriptBlue}`}>
                {vm.soName.split(' ')[0]}
              </span>
            )}
            <span className={styles.signCaption}>Sales Officer</span>
          </div>
          <div className={styles.signSlot}>
            {vm.isTlApproved && (
              <span className={`${styles.signScript} ${styles.signScriptBlue}`}>
                {(vm.tlName || 'TL').split(' ')[0]}
              </span>
            )}
            <span className={styles.signCaption}>Team Leader</span>
          </div>
          <div className={styles.signSlot}>
            {vm.isSmApproved && (
              <span className={`${styles.signScript} ${styles.signScriptRed}`}>
                {(vm.smName || 'SM').split(' ')[0]}
              </span>
            )}
            <span className={styles.signCaption}>Sales Manager</span>
          </div>
          <div className={styles.signSlot}>
            {vm.isAccountsCleared && (
              <span className={`${styles.signScript} ${styles.signScriptDark}`}>
                Accounts
              </span>
            )}
            <span className={styles.signCaption}>Accounts Manager</span>
          </div>
        </div>
      </div>
    </div>
  );
}
