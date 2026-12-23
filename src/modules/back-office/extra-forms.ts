import type { BookingData } from '@/modules/bookings/fields';
import { getDefaultForm20Data, type Form20Data } from './form20-types';
import type { FieldOffset } from './form20-layout';

export type ExtraFormKey = 'form21' | 'form22' | 'form34';

export type ExtraFormValues = {
  field_offsets?: Record<string, FieldOffset>;
  [key: string]: string | Record<string, FieldOffset> | undefined;
};

export type ExtraFormsDataMap = Partial<Record<ExtraFormKey, ExtraFormValues>>;

export interface ExtraFormFieldDef {
  id: string;
  label: string;
  placeholder?: string;
  span2?: boolean;
  type?: 'text' | 'select';
  options?: readonly string[];
}

export interface ExtraFormSectionDef {
  title: string;
  fields: readonly ExtraFormFieldDef[];
}

export interface ExtraFormOverlaySpec {
  id: string;
  page: number;
  x: number;
  y: number;
  w: number;
  compact?: boolean;
}

export interface ExtraFormDefinition {
  key: ExtraFormKey;
  code: string;
  title: string;
  pageCount: number;
  pageImagePrefix: string;
  sections: readonly ExtraFormSectionDef[];
  overlays: readonly ExtraFormOverlaySpec[];
}

export const FORM21_DEF: ExtraFormDefinition = {
  key: 'form21',
  code: 'Form 21',
  title: 'Sale Certificate',
  pageCount: 2,
  pageImagePrefix: 'form21-page',
  sections: [
    {
      title: 'Part II — Dealer Sale Declaration',
      fields: [
        { id: 'brand_model', label: 'Brand & Model', span2: true },
        { id: 'buyer_name', label: 'Buyer / Registered Owner Name', span2: true },
        { id: 'sale_date', label: 'Sale / Invoice Date' },
        { id: 'mobile_number', label: 'Mobile Number' },
        { id: 'son_wife_daughter_of', label: 'Son / Wife / Daughter of', span2: true },
        { id: 'permanent_address', label: 'Permanent Address', span2: true },
        { id: 'temporary_address', label: 'Temporary Address', span2: true },
        { id: 'hypothecation_with', label: 'Hypothecation / Hire-Purchase With', span2: true, placeholder: 'Financier name or Not Applicable' },
      ],
    },
    {
      title: 'Vehicle Specifications (Items 1–14)',
      fields: [
        { id: 'class_of_vehicle', label: '1. Class of Vehicle' },
        { id: 'maker_name', label: "2. Maker's Name" },
        { id: 'chassis_no', label: '3. Chassis No.' },
        { id: 'engine_no', label: '4. Engine No.' },
        { id: 'hp_cc', label: '5. Horse Power / Cubic Capacity' },
        { id: 'fuel_used', label: '6. Fuel Used' },
        { id: 'num_cylinders', label: '7. Number of Cylinders' },
        { id: 'mfg_month_year', label: '8. Month & Year of Manufacture' },
        { id: 'seating_capacity', label: '9. Seating Capacity (incl. driver)' },
        { id: 'standing_capacity', label: '9A. Standing Capacity' },
        { id: 'sleeper_capacity', label: '9B. Sleeper Capacity' },
        { id: 'unladen_weight', label: '10. Unladen Weight' },
        { id: 'colour', label: '12. Colour of Body' },
        { id: 'gross_vehicle_weight', label: '13. Gross Vehicle Weight' },
        { id: 'type_of_body', label: '14. Type of Body' },
        { id: 'axle_tyres', label: '11. Axle Weight / Tyres (Transport only)' },
        { id: 'axle_front', label: '11(a) Front Axle' },
        { id: 'axle_rear', label: '11(b) Rear Axle' },
        { id: 'axle_other', label: '11(c) Any Other Axle' },
        { id: 'axle_tandem', label: '11(d) Tandem Axle' },
      ],
    },
  ],
  overlays: [
    // Page 1 — Part II + Part IV + Items 1–10
    { id: 'brand_model', page: 1, x: 158, y: 542.3, w: 225, compact: true },
    { id: 'buyer_name', page: 1, x: 230, y: 528.0, w: 80, compact: true },
    { id: 'sale_date', page: 1, x: 342, y: 529.0, w: 66, compact: true },
    { id: 'buyer_name_delivery', page: 1, x: 202, y: 513.6, w: 82, compact: true },
    { id: 'buyer_name_part4', page: 1, x: 172, y: 403.3, w: 240, compact: true },
    { id: 'mobile_number', page: 1, x: 162, y: 386.8, w: 200, compact: true },
    { id: 'son_wife_daughter_of', page: 1, x: 204, y: 370.4, w: 220, compact: true },
    { id: 'permanent_address', page: 1, x: 188, y: 353.9, w: 330, compact: true },
    { id: 'temporary_address', page: 1, x: 132, y: 337.5, w: 380, compact: true },
    { id: 'hypothecation_with', page: 1, x: 98, y: 306.7, w: 330, compact: true },
    { id: 'class_of_vehicle', page: 1, x: 434, y: 271.6, w: 120, compact: true },
    { id: 'maker_name', page: 1, x: 434, y: 257.3, w: 156, compact: true },
    { id: 'chassis_no', page: 1, x: 434, y: 243.0, w: 124, compact: true },
    { id: 'engine_no', page: 1, x: 434, y: 212.2, w: 120, compact: true },
    { id: 'hp_cc', page: 1, x: 434, y: 197.9, w: 126, compact: true },
    { id: 'fuel_used', page: 1, x: 434, y: 183.5, w: 120, compact: true },
    { id: 'num_cylinders', page: 1, x: 434, y: 169.2, w: 120, compact: true },
    { id: 'mfg_month_year', page: 1, x: 434, y: 154.9, w: 120, compact: true },
    { id: 'seating_capacity', page: 1, x: 434, y: 140.9, w: 120, compact: true },
    { id: 'standing_capacity', page: 1, x: 434, y: 124.3, w: 94, compact: true },
    { id: 'sleeper_capacity', page: 1, x: 434, y: 107.6, w: 94, compact: true },
    { id: 'unladen_weight', page: 1, x: 434, y: 90.9, w: 94, compact: true },
    // Page 2 — Items 11–14
    { id: 'axle_tyres', page: 2, x: 434, y: 735.4, w: 94, compact: true },
    { id: 'axle_front', page: 2, x: 434, y: 718.9, w: 94, compact: true },
    { id: 'axle_rear', page: 2, x: 434, y: 702.5, w: 94, compact: true },
    { id: 'axle_other', page: 2, x: 434, y: 687.5, w: 94, compact: true },
    { id: 'axle_tandem', page: 2, x: 434, y: 671.4, w: 94, compact: true },
    { id: 'colour', page: 2, x: 434, y: 655.5, w: 94, compact: true },
    { id: 'gross_vehicle_weight', page: 2, x: 434, y: 639.4, w: 94, compact: true },
    { id: 'type_of_body', page: 2, x: 434, y: 623.2, w: 94, compact: true },
  ],
};

export const FORM22_DEF: ExtraFormDefinition = {
  key: 'form22',
  code: 'Form 22',
  title: 'Road-Worthiness Certificate',
  pageCount: 2,
  pageImagePrefix: 'form22-page',
  sections: [
    {
      title: 'Vehicle & Compliance Details (Page 1)',
      fields: [
        { id: 'model_name', label: '1. Model / Commercial Name', span2: true },
        { id: 'chassis_no', label: '2. Chassis / VIN Number' },
        { id: 'engine_no', label: '3. Engine Number' },
        { id: 'emission_norms', label: '4. Applicable Emission Norms' },
        { id: 'type_approval_no', label: '5(i). Type Approval Certificate No.' },
        { id: 'fuel_type', label: '5(ii). Type of Fuel' },
      ],
    },
    {
      title: 'Emission & Noise Values (Page 2)',
      fields: [
        { id: 'val_co', label: '1. Carbon Monoxide (CO)' },
        { id: 'val_thc', label: '2. Hydrocarbon (THC / HC)' },
        { id: 'val_nmhc', label: '3. Non-Methane Hydrocarbon (NMHC)' },
        { id: 'val_nox', label: '4. Oxides of Nitrogen (NOx)' },
        { id: 'val_hc_nox', label: '5a. HC + NOx' },
        { id: 'val_thc_nox', label: '5b. THC + NOx' },
        { id: 'val_ch4', label: '6. Methane (CH4)' },
        { id: 'val_nh3', label: '7. Ammonia (NH3)' },
        { id: 'val_pm', label: '8. Mass of Particulate Matter (PM)' },
        { id: 'val_pn', label: '9. Number of Particles (PN)' },
        { id: 'horn_db', label: '(iv)(a) Horn Level dB(A)' },
        { id: 'pass_by_db', label: '(iv)(b) Pass-by Position dB(A)' },
        { id: 'driver_ear_db', label: '(iv)(c) Driver/Operator Ear Level dB(A)' },
      ],
    },
  ],
  overlays: [
    // Page 1
    { id: 'model_name', page: 1, x: 325, y: 604.6, w: 200, compact: true },
    { id: 'chassis_no', page: 1, x: 192, y: 588.4, w: 315, compact: true },
    { id: 'engine_no', page: 1, x: 465, y: 543.9, w: 72, compact: true },
    { id: 'emission_norms', page: 1, x: 254, y: 527.7, w: 265, compact: true },
    { id: 'type_approval_no', page: 1, x: 298, y: 436.5, w: 215, compact: true },
    { id: 'fuel_type', page: 1, x: 198, y: 420.3, w: 300, compact: true },
    // Page 2 table & noise levels
    { id: 'val_co', page: 2, x: 448, y: 651, w: 74, compact: true },
    { id: 'val_thc', page: 2, x: 448, y: 628, w: 74, compact: true },
    { id: 'val_nmhc', page: 2, x: 448, y: 600, w: 74, compact: true },
    { id: 'val_nox', page: 2, x: 448, y: 568, w: 74, compact: true },
    { id: 'val_hc_nox', page: 2, x: 448, y: 545, w: 74, compact: true },
    { id: 'val_thc_nox', page: 2, x: 448, y: 522, w: 74, compact: true },
    { id: 'val_ch4', page: 2, x: 448, y: 499, w: 74, compact: true },
    { id: 'val_nh3', page: 2, x: 448, y: 476, w: 74, compact: true },
    { id: 'val_pm', page: 2, x: 448, y: 448, w: 74, compact: true },
    { id: 'val_pn', page: 2, x: 448, y: 417, w: 74, compact: true },
    { id: 'horn_db', page: 2, x: 412, y: 360.8, w: 50, compact: true },
    { id: 'pass_by_db', page: 2, x: 312, y: 331.2, w: 70, compact: true },
    { id: 'driver_ear_db', page: 2, x: 400, y: 301.6, w: 70, compact: true },
  ],
};

export const FORM34_DEF: ExtraFormDefinition = {
  key: 'form34',
  code: 'Form 34',
  title: 'Hire-Purchase / Hypothecation',
  pageCount: 1,
  pageImagePrefix: 'form34-page',
  sections: [
    {
      title: 'Hypothecation Agreement Details',
      fields: [
        { id: 'registering_authority', label: 'Registering Authority (RTO)', span2: true },
        { id: 'registration_no', label: 'Vehicle Registration / Application No.' },
        { id: 'owner_name', label: 'Registered Owner Name' },
        { id: 'financier_details', label: 'Financier Name, Address & Loan A/C No.', span2: true },
        { id: 'mobile_number', label: 'Owner Mobile Number' },
        { id: 'owner_date', label: 'Owner Sign Date' },
        { id: 'financier_date', label: 'Financier Sign Date' },
        { id: 'to_financier', label: 'To: Financier Copy Recipient', span2: true },
        { id: 'to_registering_authority', label: 'To: Registering Authority', span2: true },
      ],
    },
  ],
  overlays: [
    { id: 'registering_authority', page: 1, x: 74, y: 587.5, w: 230, compact: true },
    { id: 'registration_no', page: 1, x: 362, y: 573.5, w: 54, compact: true },
    { id: 'owner_name', page: 1, x: 376, y: 559.2, w: 62, compact: true },
    { id: 'financier_details', page: 1, x: 298, y: 544.8, w: 175, compact: true },
    { id: 'mobile_number', page: 1, x: 242, y: 466.1, w: 165, compact: true },
    { id: 'owner_date', page: 1, x: 98, y: 429.2, w: 76, compact: true },
    { id: 'financier_date', page: 1, x: 98, y: 400.5, w: 76, compact: true },
    { id: 'to_financier', page: 1, x: 174, y: 212.2, w: 240, compact: true },
    { id: 'to_registering_authority', page: 1, x: 242, y: 186.6, w: 220, compact: true },
  ],
};

export const EXTRA_FORM_DEFS: Record<ExtraFormKey, ExtraFormDefinition> = {
  form21: FORM21_DEF,
  form22: FORM22_DEF,
  form34: FORM34_DEF,
};

export function resolveExtraFormOverlayText(
  key: ExtraFormKey,
  values: ExtraFormValues,
  overlayId: string
): string {
  if (key === 'form21') {
    if (overlayId === 'buyer_name_delivery' || overlayId === 'buyer_name_part4') {
      return typeof values.buyer_name === 'string' ? values.buyer_name : '';
    }
  }
  return typeof values[overlayId] === 'string' ? values[overlayId] : '';
}

export function getDefaultExtraFormValues(
  key: ExtraFormKey,
  booking: BookingData,
  allocationRef?: string | null,
  branchName?: string | null,
  savedForm20?: Partial<Form20Data> | null,
  savedExtra?: ExtraFormsDataMap | null
): ExtraFormValues {
  const f20 = getDefaultForm20Data(booking, allocationRef, branchName, savedForm20);
  const existing = (savedExtra?.[key] ?? {}) as Partial<ExtraFormValues>;
  const today = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const modelLine = [booking.model, booking.suffix_1].filter(Boolean).join(' ').trim() || 'Toyota Motor Vehicle';

  let base: ExtraFormValues = {};

  if (key === 'form21') {
    base = {
      brand_model: `TOYOTA ${modelLine.toUpperCase()}`,
      buyer_name: f20.full_name || '',
      sale_date: today,
      mobile_number: f20.mobile_number || '',
      son_wife_daughter_of: f20.son_wife_daughter_of || '',
      permanent_address: f20.permanent_address || '',
      temporary_address: f20.temporary_address || '',
      hypothecation_with:
        f20.agreement_type !== 'none' && f20.financier_name
          ? f20.financier_name
          : 'Not Applicable',
      class_of_vehicle: f20.class_of_vehicle || 'Motor Car',
      maker_name: f20.maker_name || 'TOYOTA KIRLOSKAR MOTOR PVT LTD',
      chassis_no: f20.chassis_no || allocationRef || '',
      engine_no: f20.engine_no || '',
      hp_cc: [f20.horse_power, f20.cubic_capacity].filter(Boolean).join(' / '),
      fuel_used: f20.fuel_used || '',
      num_cylinders: f20.number_of_cylinders || '4',
      mfg_month_year: f20.mfg_month_year || '',
      seating_capacity: f20.seating_capacity || '',
      standing_capacity: f20.standing_capacity || '0',
      sleeper_capacity: f20.sleeper_capacity || '0',
      unladen_weight: f20.unladen_weight || '',
      axle_tyres: '',
      axle_front: '',
      axle_rear: '',
      axle_other: '',
      axle_tandem: '',
      colour: f20.colour || '',
      gross_vehicle_weight: f20.gross_vehicle_weight_mfg || '',
      type_of_body: f20.type_of_body || 'STATION WAGON',
    };
  } else if (key === 'form22') {
    base = {
      model_name: modelLine.toUpperCase(),
      chassis_no: f20.chassis_no || allocationRef || '',
      engine_no: f20.engine_no || '',
      emission_norms: 'Bharat Stage VI',
      type_approval_no: '',
      fuel_type: f20.fuel_used || '',
      val_co: '',
      val_thc: '',
      val_nmhc: '',
      val_nox: '',
      val_hc_nox: '',
      val_thc_nox: '',
      val_ch4: 'Not Applicable',
      val_nh3: 'Not Applicable',
      val_pm: '',
      val_pn: '',
      horn_db: '',
      pass_by_db: '',
      driver_ear_db: 'Not Applicable',
    };
  } else {
    const financierStr = [f20.financier_name, f20.financier_address].filter(Boolean).join(', ');
    base = {
      registering_authority: f20.licensing_authority || '',
      registration_no: f20.assigned_registration_no || 'NEW',
      owner_name: f20.full_name || '',
      financier_details: financierStr,
      mobile_number: f20.mobile_number || '',
      owner_date: today,
      financier_date: today,
      to_financier: financierStr,
      to_registering_authority: f20.licensing_authority || '',
    };
  }

  return {
    ...base,
    ...existing,
    field_offsets: existing.field_offsets || {},
  };
}
