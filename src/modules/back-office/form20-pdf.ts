'use client';

import { PDFDocument, rgb, StandardFonts, degrees } from 'pdf-lib';
import { normalizeOwnershipType, type Form20Data } from './form20-types';

export async function generateForm20PDF(
  data: Form20Data,
  options: { stampSeal?: boolean; sealUrl?: string } = { stampSeal: false, sealUrl: '/images/verified.png' }
): Promise<Uint8Array> {
  const templateRes = await fetch('/templates/form20_template.pdf');
  if (!templateRes.ok) {
    throw new Error('Failed to load official Form 20 template');
  }
  const templateBytes = await templateRes.arrayBuffer();
  const pdfDoc = await PDFDocument.load(templateBytes);

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const inkBlue = rgb(0.04, 0.14, 0.45);
  const darkBlack = rgb(0.1, 0.12, 0.15);

  const pages = pdfDoc.getPages();
  const pageCount = pages.length;

  // PAGE 1 (595.22 x 842)
  if (pageCount >= 1) {
    const p1 = pages[0];

    if (data.licensing_authority) {
      p1.drawText(data.licensing_authority, {
        x: 96,
        y: 575.5,
        size: 9,
        font: fontBold,
        color: inkBlue,
      });
    }

    if (data.full_name) {
      p1.drawText(data.full_name, {
        x: 440,
        y: 558.5,
        size: 8.5,
        font: fontBold,
        color: inkBlue,
      });
    }

    if (data.son_wife_daughter_of) {
      p1.drawText(data.son_wife_daughter_of, {
        x: 244,
        y: 542.5,
        size: 8.5,
        font: fontRegular,
        color: darkBlack,
      });
    }

    if (data.age) {
      p1.drawText(`${data.age} Years`, {
        x: 459,
        y: 511.5,
        size: 9,
        font: fontRegular,
        color: inkBlue,
      });
    }

    if (data.permanent_address) {
      const addr = data.permanent_address.replace(/[\r\n]+/g, ', ');
      p1.drawText(addr.slice(0, 82), {
        x: 224,
        y: 478,
        size: 8,
        font: fontRegular,
        color: inkBlue,
      });
    }

    const tempAddr = data.temporary_address || 'Same as permanent address';
    p1.drawText(tempAddr.slice(0, 42), {
      x: 368,
      y: 359,
      size: 8,
      font: fontRegular,
      color: darkBlack,
    });

    const ownType = normalizeOwnershipType(data.ownership_type);
    p1.drawText(ownType, {
      x: 455,
      y: 325.5,
      size: 8.5,
      font: fontBold,
      color: inkBlue,
    });
  }

  // PAGE 2 (595.22 x 842) - dotted column starts at x=464
  if (pageCount >= 2) {
    const p2 = pages[1];
    const drawCol = (val: string | undefined, y: number, opts?: { bold?: boolean; size?: number; maxChars?: number }) => {
      if (!val) return;
      const text = opts?.maxChars ? val.slice(0, opts.maxChars) : val;
      p2.drawText(text, {
        x: 458,
        y: y + 3.5,
        size: opts?.size ?? 7.8,
        font: opts?.bold ? fontBold : fontRegular,
        color: inkBlue,
      });
    };

    drawCol(data.duration_of_stay || '5 Years', 749.6);
    drawCol(data.mobile_number, 733.4, { bold: true });
    drawCol(data.pan_number, 717.5, { bold: true });
    drawCol(data.place_of_birth || 'Kochi, Kerala', 701.4);
    drawCol(data.migration_year, 685.2);
    drawCol(data.nominee_name, 669.4);
    drawCol(data.nominee_relationship, 653.2);

    const dealer = (data.dealer_name_address || 'Nippon Toyota, Kalamassery, Kochi').replace(/[\r\n]+/g, ', ');
    p2.drawText(dealer.slice(0, 26), { x: 458, y: 639, size: 6.8, font: fontBold, color: inkBlue });
    if (dealer.length > 26) {
      p2.drawText(dealer.slice(26, 54).trim(), { x: 458, y: 629, size: 6.8, font: fontRegular, color: inkBlue });
    }
    if (dealer.length > 54) {
      p2.drawText(dealer.slice(54, 82).trim(), { x: 458, y: 619, size: 6.8, font: fontRegular, color: inkBlue });
    }

    drawCol(data.ex_army_imported_proof, 592.6);
    drawCol(data.class_of_vehicle || 'Motor Car (LMV)', 531.9, { bold: true });
    if (data.vehicle_condition?.is_new) drawCol('Yes (New)', 499.6, { bold: true });
    if (data.vehicle_condition?.is_ex_army) drawCol('Yes', 483.7, { bold: true });
    if (data.vehicle_condition?.is_imported) drawCol('Yes', 467.6, { bold: true });
    drawCol(data.type_of_body, 435.5);
    drawCol(data.type_of_vehicle, 419.4);
    drawCol(data.maker_name, 403.2, { size: 7, maxChars: 30, bold: true });
    drawCol(data.mfg_month_year, 387.4, { bold: true });
    drawCol(data.number_of_cylinders, 371.2, { bold: true });
    drawCol(data.horse_power, 355.1);
    drawCol(data.cubic_capacity, 339.2, { bold: true });
    drawCol(data.maker_classification_wheelbase, 323.0, { size: 7, maxChars: 28 });
    drawCol(data.chassis_no, 306.9, { bold: true });
    drawCol(data.engine_no, 291.0, { bold: true });
    drawCol(data.seating_capacity, 260.5);
    drawCol(data.standing_capacity, 242.1);
    drawCol(data.sleeper_capacity, 226.1);
    drawCol(data.fuel_used, 209.8);
    drawCol(data.unladen_weight, 194.0);
    drawCol(data.previous_registration, 177.8, { size: 7 });
    drawCol(data.colour, 147.7, { bold: true, size: 7.2, maxChars: 28 });
  }

  // PAGE 3 (595.22 x 842)
  if (pageCount >= 3) {
    const p3 = pages[2];

    if (data.gross_vehicle_weight_mfg) {
      p3.drawText(data.gross_vehicle_weight_mfg, { x: 274, y: 613, size: 8, font: fontRegular, color: inkBlue });
    }
    if (data.gross_vehicle_weight_reg) {
      p3.drawText(data.gross_vehicle_weight_reg, { x: 215, y: 597, size: 8, font: fontRegular, color: inkBlue });
    }
    if (data.insurance_cert_cover_no) {
      p3.drawText(data.insurance_cert_cover_no.slice(0, 26), { x: 438, y: 263, size: 7.5, font: fontBold, color: inkBlue });
    }
    if (data.insurance_date) {
      p3.drawText(data.insurance_date, { x: 443, y: 249, size: 7.5, font: fontRegular, color: inkBlue });
    }
    if (data.insurance_company) {
      p3.drawText(data.insurance_company.slice(0, 18), { x: 500, y: 249, size: 7.2, font: fontRegular, color: inkBlue });
    }
    if (data.insurance_valid_from) {
      p3.drawText(data.insurance_valid_from, { x: 463, y: 220, size: 7, font: fontRegular, color: darkBlack });
    }
    if (data.insurance_valid_to) {
      p3.drawText(data.insurance_valid_to, { x: 511, y: 220, size: 7, font: fontRegular, color: darkBlack });
    }
    if (data.insurance_exempted) {
      p3.drawText(data.insurance_exempted, { x: 272, y: 190, size: 8, font: fontRegular, color: darkBlack });
    }
    if (data.prescribed_fee) {
      p3.drawText(data.prescribed_fee, { x: 280, y: 175.5, size: 8.5, font: fontBold, color: inkBlue });
    }
    const appDate = data.application_date || new Date().toLocaleDateString('en-IN');
    p3.drawText(appDate, { x: 96, y: 158, size: 8.5, font: fontRegular, color: darkBlack });

    if (data.financier_name && data.agreement_type !== 'none') {
      const finY = data.agreement_type === 'hire_purchase' ? 96 : 79;
      const finX = data.agreement_type === 'hire_purchase' ? 134 : 300;
      p3.drawText(data.financier_name, { x: finX, y: finY, size: 8, font: fontBold, color: inkBlue });
    }

    if (options.stampSeal) {
      try {
        const sealUrl = options.sealUrl || '/images/verified.png';
        const sealRes = await fetch(sealUrl);
        if (sealRes.ok) {
          const sealBytes = await sealRes.arrayBuffer();
          const sealImg = await pdfDoc.embedPng(sealBytes);
          p3.drawImage(sealImg, {
            x: 425,
            y: 112,
            width: 64,
            height: 64,
            opacity: 0.9,
            rotate: degrees(-6),
          });
        }
      } catch {
        // Silently continue if seal image fails to load
      }
    }
  }

  // PAGE 4 (595.22 x 842)
  if (pageCount >= 4) {
    const p4 = pages[3];

    if (data.inspecting_date) {
      p4.drawText(data.inspecting_date, { x: 96, y: 538, size: 8, font: fontRegular, color: darkBlack });
    }
    if (data.inspecting_ref_no) {
      p4.drawText(data.inspecting_ref_no, { x: 108, y: 507, size: 8, font: fontRegular, color: inkBlue });
    }
    if (data.inspecting_authority_name) {
      p4.drawText(data.inspecting_authority_name, { x: 365, y: 507, size: 8, font: fontRegular, color: darkBlack });
    }
    if (data.inspecting_authority_desig) {
      p4.drawText(data.inspecting_authority_desig, { x: 392, y: 477, size: 8, font: fontRegular, color: darkBlack });
    }
    if (data.rto_office_endorsement) {
      p4.drawText(data.rto_office_endorsement, { x: 392, y: 416, size: 8, font: fontRegular, color: inkBlue });
    }
    if (data.assigned_registration_no) {
      p4.drawText(data.assigned_registration_no, { x: 482, y: 389, size: 8.5, font: fontBold, color: inkBlue });
    }
    if (data.endorsement_date) {
      p4.drawText(data.endorsement_date, { x: 96, y: 345, size: 8, font: fontRegular, color: darkBlack });
    }
    if (data.financier_address && data.agreement_type !== 'none') {
      p4.drawText(data.financier_address, { x: 158, y: 313, size: 8, font: fontRegular, color: inkBlue });
    }
  }

  return await pdfDoc.save();
}

export async function downloadForm20PDF(data: Form20Data, filename = 'Form_20.pdf'): Promise<void> {
  const pdfBytes = await generateForm20PDF(data);
  const blob = new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
