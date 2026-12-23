import type { CSSProperties } from 'react';
import { normalizeOwnershipType, type Form20Data } from './form20-types';

export const FORM20_PAGE_W = 595.22;
export const FORM20_PAGE_H = 842;

export type FieldOffset = { dx: number; dy: number };

export function form20FieldPosStyle(
  x: number,
  y: number,
  w: number,
  offset?: FieldOffset,
): CSSProperties {
  const dx = offset?.dx ?? 0;
  const dy = offset?.dy ?? 0;
  return {
    left: `${((x + dx) / FORM20_PAGE_W) * 100}%`,
    bottom: `${((y + 1.2 + dy) / FORM20_PAGE_H) * 100}%`,
    width: `${(w / FORM20_PAGE_W) * 100}%`,
  };
}

export function form20AreaPosStyle(
  x: number,
  firstLineY: number,
  w: number,
  h: number,
  offset?: FieldOffset,
): CSSProperties {
  const dx = offset?.dx ?? 0;
  const dy = offset?.dy ?? 0;
  return {
    left: `${((x + dx) / FORM20_PAGE_W) * 100}%`,
    top: `${((FORM20_PAGE_H - (firstLineY + 12 + dy)) / FORM20_PAGE_H) * 100}%`,
    width: `${(w / FORM20_PAGE_W) * 100}%`,
    height: `${(h / FORM20_PAGE_H) * 100}%`,
  };
}

export interface Form20OverlaySpec {
  id: string;
  page: 1 | 2 | 3 | 4;
  x: number;
  y: number;
  w: number;
  h?: number;
  mode?: 'bottom' | 'area';
  compact?: boolean;
  getValue: (data: Form20Data) => string;
}

export const FORM20_OVERLAY_SPECS: Form20OverlaySpec[] = [
  // Page 1
  { id: 'licensing_authority', page: 1, x: 96, y: 571.7, w: 220, getValue: d => d.licensing_authority },
  { id: 'full_name', page: 1, x: 452, y: 555.2, w: 110, compact: true, getValue: d => d.full_name },
  { id: 'son_wife_daughter_of', page: 1, x: 234, y: 540.9, w: 215, getValue: d => d.son_wife_daughter_of },
  { id: 'age', page: 1, x: 458, y: 508.0, w: 68, getValue: d => d.age },
  { id: 'permanent_address', page: 1, x: 222, y: 474.7, w: 240, compact: true, getValue: d => d.permanent_address },
  { id: 'temporary_address', page: 1, x: 368, y: 355.8, w: 145, compact: true, getValue: d => d.temporary_address },
  { id: 'ownership_type', page: 1, x: 455, y: 322.5, w: 96, compact: true, getValue: d => normalizeOwnershipType(d.ownership_type) },

  // Page 2
  { id: 'duration_of_stay', page: 2, x: 456, y: 749.6, w: 96, compact: true, getValue: d => d.duration_of_stay },
  { id: 'mobile_number', page: 2, x: 456, y: 733.4, w: 96, compact: true, getValue: d => d.mobile_number },
  { id: 'pan_number', page: 2, x: 456, y: 717.5, w: 96, compact: true, getValue: d => d.pan_number },
  { id: 'place_of_birth', page: 2, x: 456, y: 701.4, w: 96, compact: true, getValue: d => d.place_of_birth },
  { id: 'migration_year', page: 2, x: 456, y: 685.2, w: 96, compact: true, getValue: d => d.migration_year },
  { id: 'nominee_name', page: 2, x: 456, y: 669.4, w: 96, compact: true, getValue: d => d.nominee_name },
  { id: 'nominee_relationship', page: 2, x: 456, y: 653.2, w: 96, compact: true, getValue: d => d.nominee_relationship },
  { id: 'dealer_name_address', page: 2, x: 456, y: 637.1, w: 108, h: 36, mode: 'area', compact: true, getValue: d => d.dealer_name_address },
  { id: 'ex_army_imported_proof', page: 2, x: 456, y: 592.6, w: 96, compact: true, getValue: d => d.ex_army_imported_proof },
  { id: 'class_of_vehicle', page: 2, x: 456, y: 531.9, w: 96, compact: true, getValue: d => d.class_of_vehicle },
  { id: 'vc_new', page: 2, x: 456, y: 499.6, w: 96, compact: true, getValue: d => (d.vehicle_condition.is_new ? '[X] New Vehicle' : '[ ] New Vehicle') },
  { id: 'vc_army', page: 2, x: 456, y: 483.7, w: 96, compact: true, getValue: d => (d.vehicle_condition.is_ex_army ? '[X] Ex-Army' : '—') },
  { id: 'vc_imported', page: 2, x: 456, y: 467.6, w: 96, compact: true, getValue: d => (d.vehicle_condition.is_imported ? '[X] Imported' : '—') },
  { id: 'type_of_body', page: 2, x: 456, y: 435.5, w: 108, compact: true, getValue: d => d.type_of_body },
  { id: 'type_of_vehicle', page: 2, x: 456, y: 419.4, w: 108, compact: true, getValue: d => d.type_of_vehicle },
  { id: 'maker_name', page: 2, x: 456, y: 403.2, w: 108, compact: true, getValue: d => d.maker_name },
  { id: 'mfg_month_year', page: 2, x: 456, y: 387.4, w: 96, compact: true, getValue: d => d.mfg_month_year },
  { id: 'number_of_cylinders', page: 2, x: 456, y: 371.2, w: 96, compact: true, getValue: d => d.number_of_cylinders },
  { id: 'horse_power', page: 2, x: 456, y: 355.1, w: 96, compact: true, getValue: d => d.horse_power },
  { id: 'cubic_capacity', page: 2, x: 456, y: 339.2, w: 96, compact: true, getValue: d => d.cubic_capacity },
  { id: 'maker_classification_wheelbase', page: 2, x: 456, y: 323.0, w: 108, compact: true, getValue: d => d.maker_classification_wheelbase },
  { id: 'chassis_no', page: 2, x: 456, y: 306.9, w: 108, compact: true, getValue: d => d.chassis_no },
  { id: 'engine_no', page: 2, x: 456, y: 291.0, w: 108, compact: true, getValue: d => d.engine_no },
  { id: 'seating_capacity', page: 2, x: 456, y: 260.5, w: 96, compact: true, getValue: d => d.seating_capacity },
  { id: 'standing_capacity', page: 2, x: 456, y: 242.1, w: 96, compact: true, getValue: d => d.standing_capacity },
  { id: 'sleeper_capacity', page: 2, x: 456, y: 226.1, w: 96, compact: true, getValue: d => d.sleeper_capacity },
  { id: 'fuel_used', page: 2, x: 456, y: 209.8, w: 96, compact: true, getValue: d => d.fuel_used },
  { id: 'unladen_weight', page: 2, x: 456, y: 194.0, w: 96, compact: true, getValue: d => d.unladen_weight },
  { id: 'previous_registration', page: 2, x: 456, y: 177.8, w: 96, compact: true, getValue: d => d.previous_registration },
  { id: 'colour', page: 2, x: 456, y: 147.7, w: 108, compact: true, getValue: d => d.colour },

  // Page 3
  { id: 'gross_vehicle_weight_mfg', page: 3, x: 272, y: 611.3, w: 54, compact: true, getValue: d => d.gross_vehicle_weight_mfg },
  { id: 'gross_vehicle_weight_reg', page: 3, x: 214, y: 595.5, w: 96, compact: true, getValue: d => d.gross_vehicle_weight_reg },
  { id: 'insurance_cert_cover_no', page: 3, x: 438, y: 261.8, w: 108, compact: true, getValue: d => d.insurance_cert_cover_no },
  { id: 'insurance_date', page: 3, x: 442, y: 247.4, w: 44, compact: true, getValue: d => d.insurance_date },
  { id: 'insurance_company', page: 3, x: 496, y: 247.4, w: 76, compact: true, getValue: d => d.insurance_company },
  { id: 'insurance_valid_from', page: 3, x: 463, y: 218.8, w: 40, compact: true, getValue: d => d.insurance_valid_from },
  { id: 'insurance_valid_to', page: 3, x: 512, y: 218.8, w: 56, compact: true, getValue: d => d.insurance_valid_to },
  { id: 'insurance_exempted', page: 3, x: 270, y: 188.3, w: 110, compact: true, getValue: d => d.insurance_exempted },
  { id: 'prescribed_fee', page: 3, x: 280, y: 172.1, w: 100, getValue: d => d.prescribed_fee },
  { id: 'application_date', page: 3, x: 94, y: 156.2, w: 78, compact: true, getValue: d => d.application_date },
  { id: 'financier_name', page: 3, x: 298, y: 77.2, w: 180, compact: true, getValue: d => (d.agreement_type === 'none' ? '' : d.financier_name) },

  // Page 4
  { id: 'inspecting_date', page: 4, x: 95, y: 536.3, w: 88, compact: true, getValue: d => d.inspecting_date },
  { id: 'inspecting_ref_no', page: 4, x: 108, y: 505.8, w: 100, compact: true, getValue: d => d.inspecting_ref_no },
  { id: 'inspecting_authority_name', page: 4, x: 364, y: 505.8, w: 140, compact: true, getValue: d => d.inspecting_authority_name },
  { id: 'inspecting_authority_desig', page: 4, x: 392, y: 475.6, w: 120, compact: true, getValue: d => d.inspecting_authority_desig },
  { id: 'rto_office_endorsement', page: 4, x: 392, y: 414.6, w: 120, compact: true, getValue: d => d.rto_office_endorsement },
  { id: 'assigned_registration_no', page: 4, x: 482, y: 385.6, w: 82, compact: true, getValue: d => d.assigned_registration_no },
  { id: 'endorsement_date', page: 4, x: 94, y: 343.2, w: 85, compact: true, getValue: d => d.endorsement_date },
  { id: 'financier_address', page: 4, x: 156, y: 311.2, w: 220, compact: true, getValue: d => d.financier_address },
];
