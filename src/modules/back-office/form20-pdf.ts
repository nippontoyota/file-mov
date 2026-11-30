'use client';

import { PDFDocument, rgb, StandardFonts, degrees } from 'pdf-lib';
import type { Form20Data } from './form20-types';

export async function generateForm20PDF(
  data: Form20Data,
  options: { stampSeal?: boolean; sealUrl?: string } = { stampSeal: true, sealUrl: '/images/verified.png' }
): Promise<Uint8Array> {
  // 1. Fetch official Form 20 template
  const templateRes = await fetch('/templates/form20_template.pdf');
  if (!templateRes.ok) {
    throw new Error('Failed to load official Form 20 template');
  }
  const templateBytes = await templateRes.arrayBuffer();
  const pdfDoc = await PDFDocument.load(templateBytes);

  // 2. Embed standard fonts
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  // Professional dealership filled-ink styling (dark navy blue)
  const inkBlue = rgb(0.04, 0.12, 0.42);
  const darkBlack = rgb(0.12, 0.12, 0.14);

  const pages = pdfDoc.getPages();
  const pageCount = pages.length;

  // PAGE 1: Applicant & Registration Address
  if (pageCount >= 1) {
    const p1 = pages[0];

    // Licensing Authority
    if (data.licensing_authority) {
      p1.drawText(data.licensing_authority, {
        x: 110,
        y: 642,
        size: 9,
        font: fontBold,
        color: inkBlue,
      });
    }

    // 1. Full Name of Registered Owner
    if (data.full_name) {
      p1.drawText(data.full_name, {
        x: 390,
        y: 622,
        size: 9.5,
        font: fontBold,
        color: inkBlue,
      });
    }

    // Son/Wife/Daughter of
    if (data.son_wife_daughter_of) {
      p1.drawText(data.son_wife_daughter_of, {
        x: 215,
        y: 604,
        size: 8.5,
        font: fontRegular,
        color: darkBlack,
      });
    }

    // 2. Age of Registered Owner
    if (data.age) {
      p1.drawText(`${data.age} Years`, {
        x: 410,
        y: 574,
        size: 9,
        font: fontRegular,
        color: inkBlue,
      });
    }

    // 3. Permanent address
    if (data.permanent_address) {
      // If address is long, split into 2 lines
      const addr = data.permanent_address.replace(/[\r\n]+/g, ', ');
      if (addr.length > 55) {
        const splitIdx = addr.lastIndexOf(', ', 55);
        const line1 = splitIdx > 0 ? addr.slice(0, splitIdx) : addr.slice(0, 55);
        const line2 = splitIdx > 0 ? addr.slice(splitIdx + 2) : addr.slice(55);
        p1.drawText(line1, { x: 215, y: 540, size: 8, font: fontRegular, color: inkBlue });
        p1.drawText(line2, { x: 110, y: 524, size: 8, font: fontRegular, color: inkBlue });
      } else {
        p1.drawText(addr, { x: 215, y: 540, size: 8.5, font: fontRegular, color: inkBlue });
      }
    }

    // 4. Temporary address
    const tempAddr = data.temporary_address || 'Same as permanent address';
    p1.drawText(tempAddr, {
      x: 380,
      y: 442,
      size: 8,
      font: fontRegular,
      color: darkBlack,
    });

    // 4A. Ownership Type
    const ownType = data.ownership_type || '9. INDIVIDUAL';
    p1.drawText(ownType, {
      x: 410,
      y: 412,
      size: 9,
      font: fontBold,
      color: inkBlue,
    });

    // Mark check on "9. INDIVIDUAL"
    p1.drawText('[X]', {
      x: 175,
      y: 220,
      size: 8,
      font: fontBold,
      color: inkBlue,
    });
  }

  // PAGE 2: Vehicle Technical Specifications
  if (pageCount >= 2) {
    const p2 = pages[1];

    // 5. Duration of stay
    p2.drawText(data.duration_of_stay || '5 Years', { x: 420, y: 792, size: 8.5, font: fontRegular, color: inkBlue });

    // 5(A). Mobile number
    if (data.mobile_number) {
      p2.drawText(data.mobile_number, { x: 420, y: 775, size: 8.5, font: fontBold, color: inkBlue });
    }

    // 6. PAN number
    if (data.pan_number) {
      p2.drawText(data.pan_number, { x: 420, y: 759, size: 8.5, font: fontBold, color: inkBlue });
    }

    // 7. Place of birth
    p2.drawText(data.place_of_birth || 'Kochi, Kerala', { x: 420, y: 742, size: 8.5, font: fontRegular, color: darkBlack });

    // 9A & 9B Nominee
    if (data.nominee_name) {
      p2.drawText(data.nominee_name, { x: 420, y: 708, size: 8.5, font: fontRegular, color: inkBlue });
    }
    if (data.nominee_relationship) {
      p2.drawText(data.nominee_relationship, { x: 420, y: 692, size: 8.5, font: fontRegular, color: darkBlack });
    }

    // 10. Dealer Name and Address
    const dealerInfo = data.dealer_name_address || 'NIPPON TOYOTA (Nippon Motor Corporation Pvt Ltd, Kalamassery, Kochi)';
    p2.drawText(dealerInfo.slice(0, 75), { x: 190, y: 654, size: 7.5, font: fontBold, color: inkBlue });

    // 12. Class of vehicle
    p2.drawText(data.class_of_vehicle || 'Motor Car (LMV - Passenger)', { x: 410, y: 585, size: 8.5, font: fontBold, color: inkBlue });

    // 13. Vehicle condition
    p2.drawText('[X] New Vehicle', { x: 420, y: 546, size: 8.5, font: fontBold, color: inkBlue });

    // 14. Type of body
    p2.drawText(data.type_of_body || 'Saloon (Station Wagon / MPV)', { x: 410, y: 494, size: 8.5, font: fontRegular, color: inkBlue });

    // 15. Type of vehicle
    p2.drawText(data.type_of_vehicle || 'Passenger Car', { x: 410, y: 477, size: 8.5, font: fontRegular, color: inkBlue });

    // 16. Maker's name
    p2.drawText(data.maker_name || 'TOYOTA KIRLOSKAR MOTOR PVT LTD', { x: 380, y: 461, size: 8, font: fontBold, color: inkBlue });

    // 17. Month & year of manufacture
    p2.drawText(data.mfg_month_year || '11/2026', { x: 420, y: 444, size: 8.5, font: fontBold, color: inkBlue });

    // 18. Number of cylinders
    p2.drawText(data.number_of_cylinders || '4', { x: 420, y: 428, size: 8.5, font: fontBold, color: inkBlue });

    // 19. Horse power
    p2.drawText(data.horse_power || '186 PS (137 kW)', { x: 410, y: 412, size: 8.5, font: fontRegular, color: inkBlue });

    // 20. Cubic capacity
    p2.drawText(data.cubic_capacity || '1987 cc', { x: 420, y: 395, size: 8.5, font: fontBold, color: inkBlue });

    // 21. Maker's classification or wheelbase
    p2.drawText(data.maker_classification_wheelbase || 'Innova HyCross ZX (O) / 2850 mm', { x: 370, y: 379, size: 8, font: fontBold, color: inkBlue });

    // 22. Chassis No.
    if (data.chassis_no) {
      p2.drawText(data.chassis_no, { x: 400, y: 362, size: 9, font: fontBold, color: inkBlue });
    }

    // 23. Engine Number
    if (data.engine_no) {
      p2.drawText(data.engine_no, { x: 400, y: 345, size: 9, font: fontBold, color: inkBlue });
    }

    // 24. Seating capacity
    p2.drawText(data.seating_capacity || '7 in all', { x: 420, y: 309, size: 8.5, font: fontRegular, color: inkBlue });

    // 25. Fuel used in engine
    p2.drawText(data.fuel_used || 'Petrol / Strong Hybrid Electric', { x: 390, y: 264, size: 8.5, font: fontRegular, color: inkBlue });

    // 26. Unladen weight
    p2.drawText(data.unladen_weight || '1730 Kgms', { x: 420, y: 247, size: 8.5, font: fontRegular, color: inkBlue });

    // 28. Colour
    p2.drawText(data.colour || 'Blackish Ageha Glass Flake', { x: 390, y: 198, size: 8.5, font: fontBold, color: inkBlue });
  }

  // PAGE 3: Insurance, Fees & Official Dealer Stamp
  if (pageCount >= 3) {
    const p3 = pages[2];

    // 37. Insurance Details
    if (data.insurance_cert_cover_no) {
      p3.drawText(data.insurance_cert_cover_no, { x: 440, y: 312, size: 8.5, font: fontBold, color: inkBlue });
    }
    if (data.insurance_date) {
      p3.drawText(data.insurance_date, { x: 440, y: 295, size: 8.5, font: fontRegular, color: inkBlue });
    }
    if (data.insurance_company) {
      p3.drawText(data.insurance_company.slice(0, 30), { x: 410, y: 279, size: 8, font: fontRegular, color: inkBlue });
    }
    if (data.insurance_valid_from || data.insurance_valid_to) {
      const valStr = `${data.insurance_valid_from || ''} to ${data.insurance_valid_to || ''}`;
      p3.drawText(valStr, { x: 410, y: 263, size: 8, font: fontRegular, color: darkBlack });
    }

    // 39. Prescribed fee
    p3.drawText(data.prescribed_fee || 'Rs. 600/-', { x: 420, y: 221, size: 8.5, font: fontRegular, color: inkBlue });

    // Application Date
    const appDate = data.application_date || new Date().toLocaleDateString('en-IN');
    p3.drawText(appDate, { x: 140, y: 198, size: 8.5, font: fontRegular, color: darkBlack });

    // Hypothecation financier note
    if (data.financier_name && data.agreement_type !== 'none') {
      p3.drawText(data.financier_name, { x: 260, y: 92, size: 8.5, font: fontBold, color: inkBlue });
    }

    // Official Dealer Seal / Rubber Stamp overlay on Dealer Signature Area (Page 3 Line 39)
    if (options.stampSeal) {
      try {
        const sealUrl = options.sealUrl || '/images/verified.png';
        const sealRes = await fetch(sealUrl);
        if (sealRes.ok) {
          const sealBytes = await sealRes.arrayBuffer();
          const sealImg = await pdfDoc.embedPng(sealBytes);
          p3.drawImage(sealImg, {
            x: 375,
            y: 118,
            width: 72,
            height: 72,
            opacity: 0.92,
            rotate: degrees(-6),
          });
        }
      } catch {
        // Silently continue if seal image fails to load
      }
    }
  }

  // PAGE 4: Financier & Endorsement Details
  if (pageCount >= 4) {
    const p4 = pages[3];

    // Office Endorsement RTO Office
    if (data.rto_office_endorsement) {
      p4.drawText(data.rto_office_endorsement, { x: 220, y: 476, size: 8.5, font: fontRegular, color: inkBlue });
    }

    // Financier Name in Endorsement
    if (data.financier_name && data.agreement_type !== 'none') {
      p4.drawText(data.financier_name, { x: 200, y: 398, size: 8.5, font: fontBold, color: inkBlue });
    }
  }

  return await pdfDoc.save();
}

export async function downloadForm20PDF(data: Form20Data, filename = 'Form_20.pdf'): Promise<void> {
  const pdfBytes = await generateForm20PDF(data);
  const blob = new Blob([pdfBytes as any], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
