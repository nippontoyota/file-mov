import { describe, expect, it } from 'vitest';
import { buildCsvText, buildXlsxBuffer, parseSpreadsheetBuffer } from './excel-xlsx';

describe('excel-xlsx workbook builder and parser', () => {
  it('round-trips multi-sheet XLSX buffers back into structured rows', () => {
    const buf = buildXlsxBuffer([
      {
        name: 'TL Pipeline',
        headers: ['Order ID', 'TL Confirmed Delivery Date', 'Special Request', '2nd Choice Model'],
        rows: [
          ['ORD26100180', '2027-01-05', 'Yes', 'Innova Crysta'],
          ['ORD26100181', '2027-01-10', 'No', ''],
        ],
      },
      {
        name: 'Metrics',
        headers: ['Metric', 'Value'],
        rows: [['Total', 2]],
      },
    ]);

    const parsed = parseSpreadsheetBuffer(buf, 'pipeline.xlsx');
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      order_id: 'ORD26100180',
      tl_confirmed_delivery_date: '2027-01-05',
      special_request: 'Yes',
      '2nd_choice_model': 'Innova Crysta',
    });
    expect(parsed[1].order_id).toBe('ORD26100181');
  });

  it('parses quoted CSV files cleanly', () => {
    const csv = buildCsvText(
      ['Order ID', 'Special Request Notes'],
      [['ORD26100999', 'VIP handover, auspicious 10 AM slot']],
    );
    const parsed = parseSpreadsheetBuffer(Buffer.from(csv, 'utf8'), 'import.csv');
    expect(parsed).toHaveLength(1);
    expect(parsed[0].order_id).toBe('ORD26100999');
    expect(parsed[0].special_request_notes).toBe('VIP handover, auspicious 10 AM slot');
  });
});
