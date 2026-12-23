'use client';

import type { CustomerFileLedgerProps, ResolvedLedgerView } from './ledger-types';
import { formatLedgerInr, formatLedgerShortDate } from './ledger-types';
import styles from './customer-file-ledger.module.css';

export function LedgerSide3InsideRight({
  props,
  vm,
  inSpread = false,
}: {
  props: CustomerFileLedgerProps;
  vm: ResolvedLedgerView;
  inSpread?: boolean;
}) {
  const f20 = props.savedForm20;
  const pol = props.insurancePolicy;
  const acc = props.accountsRecord;
  const acs = props.accessoriesRecord;
  const fin = props.financeLedger;

  const n = (v: unknown) => {
    if (v === null || v === undefined || v === '') return 0;
    const parsed = Number(v);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const isHypothecated = Boolean(f20?.agreement_type && f20.agreement_type !== 'none');
  const finCompany = fin?.finance_company || (isHypothecated ? f20?.financier_name || '' : '');
  const insCompany = pol?.company_name ? String(pol.company_name) : '';
  const insAmount = formatLedgerInr(pol?.premium_amount as string | number | null | undefined);
  const accSales = formatLedgerInr(acs?.total_bill_amount as string | number | null | undefined);
  const accMarginNum = n(acs?.profit_loss_amount);
  const accMargin = formatLedgerInr(acs?.profit_loss_amount as string | number | null | undefined);
  const tallyInv = acc?.invoice_number
    ? `${String(acc.invoice_number)}${acc.invoice_date ? ` · ${formatLedgerShortDate(String(acc.invoice_date))}` : ''}`
    : '';

  const tkmTotal = n(fin?.tkm_non_target) + n(fin?.tkm_target);
  const incTotal = n(fin?.incentive_so) + n(fin?.incentive_insurance) + n(fin?.incentive_finance) + n(fin?.incentive_accessories);
  const totalInflows =
    n(fin?.finance_balance) +
    n(fin?.insurance_commission) +
    accMarginNum +
    n(fin?.veh_margin) +
    tkmTotal +
    n(fin?.other_income);
  const totalOutflows =
    incTotal +
    n(fin?.dealer_discount) +
    n(fin?.acc_incentive) +
    n(fin?.admn_incentive) +
    n(fin?.kmpl_interest) +
    n(fin?.other_expense);
  const nettVal = fin?.nett_profit !== null && fin?.nett_profit !== undefined ? n(fin.nett_profit) : totalInflows - totalOutflows;

  return (
    <div className={`${styles.cardboardSheet} ${inSpread ? styles.cardboardSheetInSpread : ''}`}>
      <div className={`${styles.sheetInner} ${props.compact ? styles.sheetInnerCompact : ''}`}>
        {/* Top Row: FINANCE CALCULATION | INSURANCE CALCULATION */}
        <div style={{ display: 'grid', gridTemplateColumns: '0.92fr 1.08fr', gap: 8 }}>
          <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
            <colgroup>
              <col style={{ width: '48%' }} />
              <col style={{ width: '52%' }} />
            </colgroup>
            <thead>
              <tr><th colSpan={2}>FINANCE CALCULATION</th></tr>
            </thead>
            <tbody>
              <tr>
                <td className={styles.cellLabelCaps}>FINANCE COMPANY</td>
                <td><span className={styles.inkBlack}>{finCompany}</span></td>
              </tr>
              <tr>
                <td className={styles.cellLabelCaps}>DSA / DMA</td>
                <td><span className={styles.inkBlack}>{fin?.dsa_dma || ''}</span></td>
              </tr>
              <tr>
                <td className={styles.cellLabelCaps}>COMMISSION</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.finance_commission)}</span></td>
              </tr>
              <tr>
                <td className={styles.cellLabelCaps}>SUBVENTION</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.finance_subvention)}</span></td>
              </tr>
              <tr>
                <td className={styles.cellLabelCaps}>BALANCE (A)</td>
                <td className={styles.rightAlign}><span className={styles.inkBlue}>{formatLedgerInr(fin?.finance_balance)}</span></td>
              </tr>
            </tbody>
          </table>

          <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
            <colgroup>
              <col style={{ width: '46%' }} />
              <col style={{ width: '54%' }} />
            </colgroup>
            <thead>
              <tr><th colSpan={2}>INSURANCE CALCULATION</th></tr>
            </thead>
            <tbody>
              <tr>
                <td className={styles.cellLabelCaps}>INSURANCE COMPANY</td>
                <td className={styles.inkCenter}><span className={styles.inkBlue}>{insCompany}</span></td>
              </tr>
              <tr>
                <td className={styles.cellLabelCaps}>INSURANCE AMOUNT</td>
                <td className={styles.inkCenter}><span className={styles.inkBlue}>{insAmount}</span></td>
              </tr>
              <tr>
                <td className={styles.cellLabelCaps}>INSURANCE COMMISSION (B)</td>
                <td className={styles.inkCenter}><span className={styles.inkBlue}>{formatLedgerInr(fin?.insurance_commission)}</span></td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Second Row: TKM SUPPORT | INVOICE DETAILS */}
        <div style={{ display: 'grid', gridTemplateColumns: '0.92fr 1.08fr', gap: 8 }}>
          <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
            <colgroup>
              <col style={{ width: '48%' }} />
              <col style={{ width: '52%' }} />
            </colgroup>
            <thead>
              <tr><th colSpan={2}>TKM SUPPORT</th></tr>
            </thead>
            <tbody>
              <tr><td className={styles.cellLabelCaps}>NON TARGET LINKED</td><td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.tkm_non_target)}</span></td></tr>
              <tr><td className={styles.cellLabelCaps}>TARGET LINKED</td><td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.tkm_target)}</span></td></tr>
              <tr><td className={styles.cellLabelCaps}>TOTAL</td><td className={styles.rightAlign}><span className={styles.inkBlue}>{formatLedgerInr(tkmTotal)}</span></td></tr>
            </tbody>
          </table>

          <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
            <colgroup>
              <col style={{ width: '28%' }} />
              <col style={{ width: '36%' }} />
              <col style={{ width: '36%' }} />
            </colgroup>
            <thead>
              <tr><th colSpan={3}>INVOICE DETAILS</th></tr>
            </thead>
            <tbody>
              <tr>
                <td rowSpan={2} className={styles.shadeCell} style={{ textAlign: 'center', fontWeight: 800 }}>
                  INVOICE NO &amp; DATE
                </td>
                <th style={{ height: 15 }}>TDMS</th>
                <th style={{ height: 15 }}>TALLY</th>
              </tr>
              <tr>
                <td style={{ height: 26 }} />
                <td className={styles.inkCenter} style={{ height: 26 }}>
                  <span className={styles.inkBlack}>{tallyInv}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Third Row: INCENTIVE TO DEPT | REMARKS */}
        <div style={{ display: 'grid', gridTemplateColumns: '0.92fr 1.08fr', gap: 8 }}>
          <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
            <colgroup>
              <col style={{ width: '48%' }} />
              <col style={{ width: '26%' }} />
              <col style={{ width: '26%' }} />
            </colgroup>
            <thead>
              <tr><th colSpan={3}>INCENTIVE TO DEPT</th></tr>
            </thead>
            <tbody>
              <tr><td className={styles.cellLabelCaps}>VEHICLE (SO)</td><td colSpan={2} className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.incentive_so)}</span></td></tr>
              <tr><td className={styles.cellLabelCaps}>INSURANCE</td><td /><td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.incentive_insurance)}</span></td></tr>
              <tr><td className={styles.cellLabelCaps}>FINANCE</td><td /><td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.incentive_finance)}</span></td></tr>
              <tr><td className={styles.cellLabelCaps}>ACCESSORIES</td><td /><td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.incentive_accessories)}</span></td></tr>
              <tr><td /><td colSpan={2} /></tr>
              <tr><td className={styles.cellLabelCaps}>TOTAL (F)</td><td colSpan={2} className={styles.rightAlign}><span className={styles.inkBlue}>{formatLedgerInr(incTotal)}</span></td></tr>
            </tbody>
          </table>

          <div className={styles.gridBox} style={{ padding: '4px 7px', minHeight: 112 }}>
            <div className={styles.cellLabelCaps}>REMARKS :</div>
            {fin?.remarks && <div className={styles.inkBlack} style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{fin.remarks}</div>}
          </div>
        </div>

        {/* Responsibility for personal cheque / DD */}
        <div className={styles.gridBox} style={{ padding: '5px 10px 7px' }}>
          <div style={{ fontSize: 8.5, textAlign: 'right', paddingBottom: 4 }}>
            .................................................take the responsibility for the personal cheque / DD issue by the customer
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginBottom: 6 }}>
            <div className={styles.gridBox} style={{ height: 24, padding: '2px 5px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className={styles.cellLabel}>Rs.</span>
              <span className={styles.inkBlack}>{formatLedgerInr(fin?.cheque_responsibility_amt)}</span>
            </div>
            <div className={styles.gridBox} style={{ height: 24, padding: '2px 5px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className={styles.cellLabel}>Chq/DD No.</span>
              <span className={styles.inkBlack}>{fin?.cheque_responsibility_no || ''}</span>
            </div>
            <div className={styles.gridBox} style={{ height: 24, padding: '2px 5px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className={styles.cellLabel}>Date</span>
              <span className={styles.inkBlack}>{formatLedgerShortDate(fin?.cheque_responsibility_date)}</span>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18, padding: '0 18px' }}>
            <div className={styles.gridBox} style={{ height: 24, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', paddingBottom: 2 }}>
              <span className={styles.cellLabel}>SO / TL</span>
            </div>
            <div className={styles.gridBox} style={{ height: 24, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', paddingBottom: 2 }}>
              <span className={styles.cellLabel}>Sales Manager</span>
            </div>
          </div>
        </div>

        {/* Bottom Row: ACCESSORY + INTEREST | P&L Summary NETT */}
        <div style={{ display: 'grid', gridTemplateColumns: '0.92fr 1.08fr', gap: 8, alignItems: 'start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
              <colgroup>
                <col style={{ width: '48%' }} />
                <col style={{ width: '52%' }} />
              </colgroup>
              <thead>
                <tr><th colSpan={2}>ACCESSORY DETAILS</th></tr>
              </thead>
              <tbody>
                <tr>
                  <td className={styles.cellLabelCaps}>SALES</td>
                  <td className={styles.rightAlign}><span className={styles.inkBlack}>{accSales}</span></td>
                </tr>
                <tr><td /><td /></tr>
                <tr>
                  <td className={styles.cellLabelCaps}>MARGIN (C)</td>
                  <td className={styles.rightAlign}><span className={styles.inkBlack}>{accMargin}</span></td>
                </tr>
              </tbody>
            </table>

            <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
              <colgroup>
                <col style={{ width: '52%' }} />
                <col style={{ width: '48%' }} />
              </colgroup>
              <thead>
                <tr><th colSpan={2}>INTEREST CALCULATION</th></tr>
              </thead>
              <tbody>
                <tr>
                  <td className={styles.cellLabelCaps}>DATE OF BOOKING</td>
                  <td className={styles.inkCenter}><span className={styles.inkBlack}>{vm.bookingDateStr}</span></td>
                </tr>
                <tr>
                  <td className={styles.cellLabelCaps}>DATE OF DELIVERY</td>
                  <td className={styles.inkCenter}><span className={styles.inkBlack}>{vm.deliveryDateStr}</span></td>
                </tr>
                <tr>
                  <td className={styles.cellLabelCaps}>NO. OF DAYS</td>
                  <td className={styles.inkCenter}><span className={styles.inkBlack}>{vm.daysHeld !== null ? String(vm.daysHeld) : ''}</span></td>
                </tr>
                <tr>
                  <td className={styles.cellLabelCaps}>LESS 7 DAYS</td>
                  <td className={styles.inkCenter}><span className={styles.inkBlack}>{vm.daysHeld !== null ? '7' : ''}</span></td>
                </tr>
                <tr>
                  <td className={styles.cellLabelCaps}>EFFECTIVE DAYS FOR INTEREST</td>
                  <td className={styles.inkCenter}>
                    <span className={styles.inkBlack}>{vm.effectiveInterestDays !== null ? String(vm.effectiveInterestDays) : ''}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
            <colgroup>
              <col style={{ width: '27%' }} />
              <col style={{ width: '23%' }} />
              <col style={{ width: '27%' }} />
              <col style={{ width: '23%' }} />
            </colgroup>
            <tbody>
              <tr>
                <td className={styles.shadeCell}>A (Finance)</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.finance_balance)}</span></td>
                <td className={styles.shadeCell}>F (Incentive)</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(incTotal)}</span></td>
              </tr>
              <tr>
                <td className={styles.shadeCell}>B (Insurance)</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.insurance_commission)}</span></td>
                <td className={styles.shadeCell}>G (Discount)</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.dealer_discount)}</span></td>
              </tr>
              <tr>
                <td className={styles.shadeCell}>C Accessories)</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{accMargin}</span></td>
                <td className={styles.shadeCell}>ACC INC</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.acc_incentive)}</span></td>
              </tr>
              <tr>
                <td className={styles.shadeCell}>VEH. MGN</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.veh_margin)}</span></td>
                <td className={styles.shadeCell}>ADMN INC</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.admn_incentive)}</span></td>
              </tr>
              <tr>
                <td className={styles.shadeCell}>TKM SUP</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(tkmTotal)}</span></td>
                <td className={styles.shadeCell}>KMPL INT</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.kmpl_interest)}</span></td>
              </tr>
              <tr>
                <td className={styles.shadeCell}>OTHERS</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.other_income)}</span></td>
                <td className={styles.shadeCell}>OTHERS</td>
                <td className={styles.rightAlign}><span className={styles.inkBlack}>{formatLedgerInr(fin?.other_expense)}</span></td>
              </tr>
              <tr>
                <td className={styles.shadeCell}>TOTAL</td>
                <td className={styles.rightAlign}><span className={styles.inkBlue}>{formatLedgerInr(totalInflows)}</span></td>
                <td className={styles.shadeCell}>TOTAL</td>
                <td className={styles.rightAlign}><span className={styles.inkBlue}>{formatLedgerInr(totalOutflows)}</span></td>
              </tr>
              <tr>
                <td
                  colSpan={2}
                  className={styles.shadeCell}
                  style={{ height: 24, fontSize: 11, fontWeight: 900, textAlign: 'center' }}
                >
                  NETT:
                </td>
                <td colSpan={2} className={styles.rightAlign} style={{ height: 24, paddingRight: 8 }}>
                  <span className={styles.inkBlue} style={{ fontSize: 13, fontWeight: 800 }}>
                    {nettVal !== 0 ? formatLedgerInr(nettVal) : ''}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Footer 4 Departments */}
        <div className={styles.signRow}>
          <div className={styles.signSlot}>
            {vm.soName && (
              <span className={`${styles.signScript} ${styles.signScriptBlue}`}>
                {vm.soName.split(' ')[0]}
              </span>
            )}
            <span className={styles.signCaption}>SALES DEPT.</span>
          </div>
          <div className={styles.signSlot}>
            {acs?.bill_number ? (
              <span className={`${styles.signScript} ${styles.signScriptDark}`}>Acc</span>
            ) : null}
            <span className={styles.signCaption}>ACCESSORY DEPT.</span>
          </div>
          <div className={styles.signSlot}>
            {vm.isInsuranceIssued && (
              <span className={`${styles.signScript} ${styles.signScriptBlue}`}>Insured</span>
            )}
            <span className={styles.signCaption}>INSURANCE DEPT.</span>
          </div>
          <div className={styles.signSlot}>
            {vm.isAccountsCleared && (
              <span className={`${styles.signScript} ${styles.signScriptBlue}`}>Cleared</span>
            )}
            <span className={styles.signCaption}>ACCOUNTS DEPT.</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function LedgerSide4BackCover({
  props,
  vm,
}: {
  props: CustomerFileLedgerProps;
  vm: ResolvedLedgerView;
}) {
  const del = props.deliveryRecord;
  const gatePassNo = del?.gate_pass_no ? String(del.gate_pass_no) : '';
  const deliveredDate = del?.delivered_at ? formatLedgerShortDate(String(del.delivered_at)) : '';
  const deliveredTime = del?.delivered_at
    ? new Date(String(del.delivered_at)).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'Asia/Kolkata',
      })
    : '';

  return (
    <div className={styles.cardboardSheet}>
      <div className={`${styles.sheetInner} ${props.compact ? styles.sheetInnerCompact : ''}`}>
        {/* INTIMATION OF CHANGES IN BOOKING */}
        <div className={styles.shadeHeader}>INTIMATION OF CHANGES IN BOOKING</div>
        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '24%' }} />
            <col style={{ width: '16%' }} />
            <col style={{ width: '26%' }} />
            <col style={{ width: '13%' }} />
            <col style={{ width: '21%' }} />
          </colgroup>
          <tbody>
            <tr>
              <td colSpan={2} className={styles.cellLabelCaps}>BOOKING No.</td>
              <td colSpan={3} />
            </tr>
            <tr>
              <td className={styles.cellLabelCaps}>BOOKING RECEIVED</td>
              <td className={styles.cellLabelCaps}>MODEL</td>
              <td />
              <td className={styles.cellLabelCaps}>COLOUR</td>
              <td />
            </tr>
            <tr>
              <td className={styles.cellLabelCaps}>CHANGED TO</td>
              <td className={styles.cellLabelCaps}>MODEL</td>
              <td />
              <td className={styles.cellLabelCaps}>COLOUR</td>
              <td />
            </tr>
          </tbody>
        </table>

        <div className={styles.gridBox} style={{ padding: '4px 6px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
              <span className={styles.cellLabelCaps} style={{ minWidth: 205 }}>
                CUSTOMER NAME AND ADDRESS AT THE TIME OF BOOKING
              </span>
              <div style={{ flex: 1, borderBottom: '1px solid #3f3f46', height: 11 }} />
            </div>
            <div style={{ borderBottom: '1px solid #3f3f46', height: 10 }} />
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
              <span className={styles.cellLabelCaps} style={{ minWidth: 145 }}>
                CHANGED NAME AND ADDRESS
              </span>
              <div style={{ flex: 1, borderBottom: '1px solid #3f3f46', height: 11 }} />
            </div>
            <div style={{ borderBottom: '1px solid #3f3f46', height: 10 }} />
          </div>
          <div className={styles.signRow3Col}>
            <div className={styles.signSlot} style={{ borderTop: '1px solid #3f3f46', minHeight: 18 }}>
              <span className={styles.signCaption}>Sales Executive Sign</span>
            </div>
            <div className={styles.signSlot} style={{ borderTop: '1px solid #3f3f46', minHeight: 18 }}>
              <span className={styles.signCaption}>TL Sign</span>
            </div>
            <div className={styles.signSlot} style={{ borderTop: '1px solid #3f3f46', minHeight: 18 }}>
              <span className={styles.signCaption}>Sales Manager</span>
            </div>
          </div>
        </div>

        {/* REGISTRATION DOCUMENTS */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr auto',
            alignItems: 'center',
            gap: 10,
            marginTop: 2,
          }}
        >
          <div className={styles.shadeHeader} style={{ justifySelf: 'center', padding: '3px 16px' }}>
            REGISTRATION DOCUMENTS
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <span
              className={`${styles.shadeHeader} ${vm.regPerm ? styles.pillOptionCircled : ''}`}
              style={{ padding: '2px 8px' }}
            >
              PERMANENT
            </span>
            <span
              className={`${styles.shadeHeader} ${vm.regTemp ? styles.pillOptionCircled : ''}`}
              style={{ padding: '2px 8px' }}
            >
              TEMPORARY
            </span>
          </div>
        </div>

        <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
          <colgroup>
            <col style={{ width: '50%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '41%' }} />
          </colgroup>
          <thead>
            <tr>
              <th style={{ background: 'transparent', borderTop: 0, borderLeft: 0 }} />
              <th style={{ background: 'transparent', borderTop: 0 }} />
              <th style={{ background: 'transparent', border: 0, borderBottom: '1px solid #3f3f46' }}>
                REMARKS
              </th>
            </tr>
          </thead>
          <tbody>
            {vm.docChecklist.map(item => (
              <tr key={item.num}>
                <td style={{ border: 0, paddingLeft: 2, fontSize: 8.5, fontWeight: 550 }}>
                  {item.num}. {item.label}
                </td>
                <td style={{ textAlign: 'center' }}>
                  {item.status === 'yes' && <span className={styles.inkBlue}>✓</span>}
                  {item.status === 'no' && <span className={styles.inkBlack}>✗</span>}
                </td>
                <td
                  style={{
                    borderTop: 0,
                    borderLeft: 0,
                    borderRight: 0,
                    paddingLeft: 8,
                  }}
                >
                  <span className={styles.inkBlack} style={{ fontSize: 9.5 }}>{item.remark}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* DELIVERY REMARKS */}
        <div className={styles.gridBox} style={{ minHeight: 46, padding: '4px 7px' }}>
          <div className={styles.cellLabelCaps}>DELIVERY REMARKS :</div>
        </div>

        {/* Bottom signatures + SECURITY CHECKING box */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 205px', gap: 10, alignItems: 'end', marginTop: 4 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '18px 12px' }}>
            <div className={styles.signSlot}>
              <span className={styles.signCaption}>ACCESSORY IN CHARGE</span>
            </div>
            <div className={styles.signSlot}>
              {vm.soName && (
                <span className={`${styles.signScript} ${styles.signScriptBlue}`}>
                  {vm.soName.split(' ')[0]}
                </span>
              )}
              <span className={styles.signCaption}>SALES OFFICER</span>
            </div>
            <div className={styles.signSlot}>
              {vm.isSmApproved && (
                <span className={`${styles.signScript} ${styles.signScriptRed}`}>
                  {(vm.smName || 'SM').split(' ')[0]}
                </span>
              )}
              <span className={styles.signCaption}>SALES MANAGER</span>
            </div>
            <div className={styles.signSlot}>
              <span className={styles.signCaption}>DELIVERY IN CHARGE</span>
            </div>
          </div>

          <div>
            <table className={`${styles.ledgerTable} ${styles.ledgerTableCompact}`}>
              <tbody>
                <tr><th>SECURITY CHECKING</th></tr>
                <tr>
                  <td>
                    <span className={styles.cellLabelCaps}>NAME : </span>
                    <span className={styles.inkBlue}>{vm.isSecurityChecked ? 'Security Officer' : ''}</span>
                  </td>
                </tr>
                <tr>
                  <td>
                    <span className={styles.cellLabelCaps}>DATE : </span>
                    <span className={styles.inkBlue}>{deliveredDate}</span>
                  </td>
                </tr>
                <tr>
                  <td>
                    <span className={styles.cellLabelCaps}>TIME : </span>
                    <span className={styles.inkBlue}>{deliveredTime}</span>
                  </td>
                </tr>
                <tr>
                  <td>
                    <span className={styles.cellLabelCaps}>SEAL &amp; SIGN </span>
                    <span className={styles.inkBlue}>{gatePassNo}</span>
                  </td>
                </tr>
              </tbody>
            </table>

            <div className={styles.securityStampWrap}>
              <span className={styles.securityStampTitle}>SECURITY SUPERVISOR</span>
              <span className={styles.securityStampMeta}>
                Date: <span className={styles.inkBlue} style={{ fontSize: 10 }}>{deliveredDate || '........'}</span>
              </span>
              <span className={styles.securityStampMeta}>Signature: ..........................</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Red Cloth Spine + White Plastic Loop Fastener */}
      <div className={`${styles.clothSpine} ${styles.clothSpineRight}`} aria-hidden="true">
        <div className={styles.plasticClipVertical} />
      </div>
    </div>
  );
}
