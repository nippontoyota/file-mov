import type { BookingData } from '@/modules/bookings/fields';

export const FORM20_OWNERSHIP_OPTIONS = [
  'INDIVIDUAL',
  'FIRM',
  'MULTIPLE OWNER',
  'EDUCATIONAL INSTITUTE',
  'GOVERNMENT UNDERTAKING',
  'STATE GOVERNMENT',
  'CENTRAL GOVERNMENT',
  'LOCAL AUTHORITY',
  'AUTONOMOUS BODY',
  'CHARITABLE TRUST',
  'DRIVING TRAINING SCHOOL',
  'DIVYANGJAN',
  'POLICE DEPARTMENT',
  'STATE TRANSPORT CORP',
  'OTHERS',
] as const;

export function normalizeOwnershipType(value?: string | null): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return 'INDIVIDUAL';
  const stripped = trimmed.replace(/^\d+\s*(?:\([a-z0-9]+\))?\s*[.)\-:]\s*/i, '').trim();
  return stripped || 'INDIVIDUAL';
}

export interface Form20Data {
  // Page 1
  licensing_authority: string;
  full_name: string;
  son_wife_daughter_of: string;
  age: string;
  permanent_address: string;
  temporary_address: string;
  ownership_type: string; // e.g. "INDIVIDUAL"

  // Page 2
  duration_of_stay: string;
  mobile_number: string;
  pan_number: string;
  place_of_birth: string;
  migration_year: string;
  nominee_name: string;
  nominee_relationship: string;
  dealer_name_address: string;
  ex_army_imported_proof: string;
  class_of_vehicle: string;
  vehicle_condition: {
    is_new: boolean;
    is_ex_army: boolean;
    is_imported: boolean;
    is_e_rickshaw: boolean;
  };
  type_of_body: string;
  type_of_vehicle: string;
  maker_name: string;
  mfg_month_year: string;
  number_of_cylinders: string;
  horse_power: string;
  cubic_capacity: string;
  maker_classification_wheelbase: string;
  chassis_no: string;
  engine_no: string;
  seating_capacity: string;
  standing_capacity: string;
  sleeper_capacity: string;
  fuel_used: string;
  unladen_weight: string;
  previous_registration: string;
  colour: string;

  // Page 3 - Transport & Insurance & Fees
  gross_vehicle_weight_mfg: string;
  gross_vehicle_weight_reg: string;
  insurance_cert_cover_no: string;
  insurance_date: string;
  insurance_company: string;
  insurance_valid_from: string;
  insurance_valid_to: string;
  insurance_exempted: string;
  prescribed_fee: string;
  application_date: string;

  // Hypothecation (Page 3 & 4)
  agreement_type: 'none' | 'hire_purchase' | 'hypothecation';
  financier_name: string;
  financier_address: string;

  // Page 4 - Inspection & Endorsement
  inspecting_authority_name: string;
  inspecting_authority_desig: string;
  inspecting_ref_no: string;
  inspecting_date: string;
  rto_office_endorsement: string;
  assigned_registration_no: string;
  endorsement_date: string;

  // Custom per-field position nudges (in PDF points)
  field_offsets?: Record<string, { dx: number; dy: number }>;
}

export const TOYOTA_SPECS: Record<string, {
  body: string;
  cylinders: string;
  hp: string;
  cc: string;
  wheelbase: string;
  unladen_weight: string;
  fuel: string;
  seating: string;
}> = {
  'innova hycross': {
    body: 'Saloon (MPV)',
    cylinders: '4',
    hp: '186 PS (137 kW)',
    cc: '1987 cc',
    wheelbase: '2850 mm',
    unladen_weight: '1730 Kgms',
    fuel: 'Petrol Hybrid',
    seating: '7 (including driver)',
  },
  'innova crysta': {
    body: 'Saloon (MPV)',
    cylinders: '4',
    hp: '150 PS (110 kW)',
    cc: '2393 cc',
    wheelbase: '2750 mm',
    unladen_weight: '1820 Kgms',
    fuel: 'Diesel',
    seating: '7 (including driver)',
  },
  'fortuner': {
    body: 'SUV (Station Wagon)',
    cylinders: '4',
    hp: '204 PS (150 kW)',
    cc: '2755 cc',
    wheelbase: '2745 mm',
    unladen_weight: '2180 Kgms',
    fuel: 'Diesel',
    seating: '7 (including driver)',
  },
  'urban cruiser hyryder': {
    body: 'SUV',
    cylinders: '4',
    hp: '116 PS (85 kW)',
    cc: '1490 cc',
    wheelbase: '2600 mm',
    unladen_weight: '1255 Kgms',
    fuel: 'Petrol Hybrid',
    seating: '5 (including driver)',
  },
  'glanza': {
    body: 'Hatchback',
    cylinders: '4',
    hp: '90 PS (66 kW)',
    cc: '1197 cc',
    wheelbase: '2520 mm',
    unladen_weight: '920 Kgms',
    fuel: 'Petrol',
    seating: '5 (including driver)',
  },
  'rumion': {
    body: 'MPV',
    cylinders: '4',
    hp: '103 PS (76 kW)',
    cc: '1462 cc',
    wheelbase: '2740 mm',
    unladen_weight: '1180 Kgms',
    fuel: 'Petrol',
    seating: '7 (including driver)',
  },
  'hilux': {
    body: 'Double Cab Pickup',
    cylinders: '4',
    hp: '204 PS (150 kW)',
    cc: '2755 cc',
    wheelbase: '3085 mm',
    unladen_weight: '2280 Kgms',
    fuel: 'Diesel',
    seating: '5 (including driver)',
  },
  'camry': {
    body: 'Saloon (Sedan)',
    cylinders: '4',
    hp: '218 PS (160 kW)',
    cc: '2487 cc',
    wheelbase: '2825 mm',
    unladen_weight: '1665 Kgms',
    fuel: 'Petrol Hybrid',
    seating: '5 (including driver)',
  },
  'vellfire': {
    body: 'Luxury MPV',
    cylinders: '4',
    hp: '193 PS (142 kW)',
    cc: '2487 cc',
    wheelbase: '3000 mm',
    unladen_weight: '2240 Kgms',
    fuel: 'Petrol Hybrid',
    seating: '7 (including driver)',
  },
};

export function getDefaultForm20Data(
  data: BookingData,
  allocationRef?: string | null,
  _branchName?: string | null,
  savedForm20?: Partial<Form20Data> | null
): Form20Data {
  const modelKey = (data.model || '').toLowerCase().trim();
  const matchedSpec = Object.entries(TOYOTA_SPECS).find(([key]) => modelKey.includes(key))?.[1] || {
    body: 'Saloon (Motor Car)',
    cylinders: '4',
    hp: '150 PS',
    cc: '1987 cc',
    wheelbase: '2750 mm',
    unladen_weight: '1600 Kgms',
    fuel: 'Petrol / Hybrid',
    seating: '5 (including driver)',
  };

  const dealerAddress = `Nippon Motor Corporation Private Ltd, NH 47, South Kalamassery, Kochi, Kerala - 682033`;

  const now = new Date();
  const monthYear = `${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
  const todayFormatted = now.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  const fullAddress = [
    data.registration_address || data.communication_address || '',
    data.registration_pin || data.pin ? `PIN - ${data.registration_pin || data.pin}` : '',
  ].filter(Boolean).join(', ');

  const defaultChassis = allocationRef || 'MBJ11ZX2026TEST';
  const defaultEngine = defaultChassis ? `M20A-E${defaultChassis.slice(-7)}` : 'M20A-E9012481';

  const rawData = data as Record<string, unknown>;
  const financerBankText = typeof rawData.financer_bank === 'string' ? rawData.financer_bank.trim() : '';
  const hasFinancier = Boolean(financerBankText);
  const panRaw = typeof rawData.pan_number === 'string' ? rawData.pan_number : typeof rawData.pan === 'string' ? rawData.pan : '';

  const base: Form20Data = {
    licensing_authority: `Sub RT Office, Kalamassery / Ernakulam`,
    full_name: (data.registration_name || data.customer_name || '').toUpperCase(),
    son_wife_daughter_of: '',
    age: '38',
    permanent_address: fullAddress,
    temporary_address: '',
    ownership_type: 'INDIVIDUAL',

    duration_of_stay: '12 Years',
    mobile_number: data.contact_person || '',
    pan_number: panRaw.toUpperCase(),
    place_of_birth: 'Ernakulam, Kerala',
    migration_year: 'N/A',
    nominee_name: '',
    nominee_relationship: '',
    dealer_name_address: dealerAddress,
    ex_army_imported_proof: 'N/A',
    class_of_vehicle: 'Motor Car (LMV)',
    vehicle_condition: {
      is_new: true,
      is_ex_army: false,
      is_imported: false,
      is_e_rickshaw: false,
    },
    type_of_body: matchedSpec.body,
    type_of_vehicle: 'Passenger Car (LMV)',
    maker_name: 'TOYOTA KIRLOSKAR MOTOR PVT LTD',
    mfg_month_year: monthYear,
    number_of_cylinders: matchedSpec.cylinders,
    horse_power: matchedSpec.hp,
    cubic_capacity: matchedSpec.cc,
    maker_classification_wheelbase: `${matchedSpec.wheelbase} (Wheelbase)`,
    chassis_no: defaultChassis,
    engine_no: defaultEngine,
    seating_capacity: matchedSpec.seating,
    standing_capacity: 'NIL',
    sleeper_capacity: 'NIL',
    fuel_used: matchedSpec.fuel,
    unladen_weight: matchedSpec.unladen_weight,
    previous_registration: 'NIL (New Motor Vehicle)',
    colour: (data.colour_1 || 'Super White / Attitude Black').toUpperCase(),

    gross_vehicle_weight_mfg: '2370 Kgms',
    gross_vehicle_weight_reg: '2370 Kgms',
    insurance_cert_cover_no: `TATA-AIG-MOT-${todayFormatted.replace(/\//g, '')}-0042`,
    insurance_date: todayFormatted,
    insurance_company: 'Tata AIG General Insurance Co. Ltd',
    insurance_valid_from: todayFormatted,
    insurance_valid_to: new Date(now.getFullYear() + 3, now.getMonth(), now.getDate()).toLocaleDateString('en-IN'),
    insurance_exempted: 'No',
    prescribed_fee: '600',
    application_date: todayFormatted,

    agreement_type: hasFinancier ? 'hypothecation' : 'none',
    financier_name: hasFinancier ? financerBankText : '',
    financier_address: hasFinancier ? `${financerBankText}, Kalamassery Branch, Kochi` : '',

    inspecting_authority_name: 'Motor Vehicles Inspector',
    inspecting_authority_desig: 'MVI / AMVI, Kalamassery SRTO',
    inspecting_ref_no: `SRTO-KL07-INSP-${now.getFullYear()}-8821`,
    inspecting_date: todayFormatted,
    rto_office_endorsement: 'Sub RT Office, Kalamassery',
    assigned_registration_no: '',
    endorsement_date: todayFormatted,
  };

  if (!savedForm20) return base;

  return {
    ...base,
    ...savedForm20,
    ownership_type: normalizeOwnershipType(savedForm20.ownership_type ?? base.ownership_type),
    vehicle_condition: {
      ...base.vehicle_condition,
      ...(savedForm20.vehicle_condition || {}),
    },
  };
}
