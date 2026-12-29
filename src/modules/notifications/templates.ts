export type SoWhatsappStage =
  | 'insurance_done'
  | 'temp_reg_completed'
  | 'perm_waiting_plate';

export const SO_WHATSAPP_STAGE_META: Record<
  string,
  { label: string; shortLabel: string; description: string }
> = {
  insurance_done: {
    label: '1. Insurance Done → BO',
    shortLabel: 'Insurance → BO',
    description: 'Notifies assigned SO when insurance policy/external details are sent to Back Office.',
  },
  temp_reg_completed: {
    label: '2. Road Tax Paid & Temp Reg Completed',
    shortLabel: 'Temp Reg Completed',
    description: 'Notifies assigned SO after Back Office uploads the Temporary Registration Certificate and completes Temporary Registration.',
  },
  perm_waiting_plate: {
    label: '2. Road Tax Paid & Waiting for Plate',
    shortLabel: 'Waiting for Number Plate',
    description: 'Notifies assigned SO when Road Tax is paid and Permanent Registration awaits number plate allocation.',
  },
};

/**
 * Normalizes a mobile / WhatsApp number to E.164 format (+91XXXXXXXXXX for 10-digit Indian numbers).
 * Returns null if blank or invalid.
 */
export function normalizeWhatsappPhone(raw: string | null | undefined): string | null {
  const cleaned = String(raw || '').replace(/[^0-9+]/g, '').trim();
  if (!cleaned) return null;

  let normalized: string;
  if (cleaned.startsWith('+')) {
    normalized = cleaned;
  } else if (/^[0-9]{10}$/.test(cleaned)) {
    normalized = `+91${cleaned}`;
  } else if (/^91[0-9]{10}$/.test(cleaned)) {
    normalized = `+${cleaned}`;
  } else if (/^[1-9][0-9]{7,14}$/.test(cleaned)) {
    normalized = `+${cleaned}`;
  } else {
    return null;
  }

  return /^\+[1-9][0-9]{7,14}$/.test(normalized) ? normalized : null;
}

export interface BuiltSoWhatsappTemplate {
  stage: SoWhatsappStage;
  templateName: string;
  language: string;
  placeholders: string[];
  messagePreview: string;
}

export function buildSoWhatsappTemplate(params: {
  stage: SoWhatsappStage;
  soName: string;
  customerName: string;
  orderId: string;
  vehicleLabel: string;
  insuranceSummary?: string;
  vahanAppNo?: string;
  roadTaxRef?: string;
  roadTaxAmount?: number | string | null;
  env?: Record<string, string | undefined>;
}): BuiltSoWhatsappTemplate {
  const env = params.env || process.env;
  const language = (env.DOUBLETICK_TEMPLATE_LANGUAGE || 'en').trim() || 'en';

  const soName = (params.soName || 'Sales Officer').trim();
  const customerName = (params.customerName || 'Customer').trim();
  const orderId = (params.orderId || 'Booking').trim();
  const vehicleLabel = (params.vehicleLabel || 'Toyota Vehicle').trim();
  const vahanAppNo = (params.vahanAppNo || 'Submitted').trim();
  const roadTaxRef = (params.roadTaxRef || 'Paid').trim();
  const amountNum = Number(params.roadTaxAmount || 0);
  const amountLabel =
    Number.isFinite(amountNum) && amountNum > 0
      ? `Rs. ${Math.round(amountNum).toLocaleString('en-IN')}`
      : 'Road Tax Recorded';

  if (params.stage === 'insurance_done') {
    const templateName = (env.DOUBLETICK_TEMPLATE_INSURANCE_DONE || 'nt_so_insurance_done').trim();
    const ins = (params.insuranceSummary || 'Insurance completed').trim();
    return {
      stage: 'insurance_done',
      templateName,
      language,
      placeholders: [soName, customerName, orderId, vehicleLabel, ins],
      messagePreview: `Hi ${soName}, Insurance is completed (${ins}) and sent to Back Office for ${customerName} (${orderId} · ${vehicleLabel}).`,
    };
  }

  if (params.stage === 'temp_reg_completed') {
    const templateName = (env.DOUBLETICK_TEMPLATE_TEMP_COMPLETED || 'nt_so_temp_reg_completed').trim();
    return {
      stage: 'temp_reg_completed',
      templateName,
      language,
      placeholders: [soName, customerName, orderId, vehicleLabel, vahanAppNo, roadTaxRef, amountLabel],
      messagePreview: `Hi ${soName}, Road Tax paid (Ref ${roadTaxRef} · ${amountLabel}) and Temporary Registration is COMPLETED for ${customerName} (${orderId} · ${vehicleLabel} · VAHAN ${vahanAppNo}).`,
    };
  }

  const templateName = (env.DOUBLETICK_TEMPLATE_PERM_WAITING || 'nt_so_perm_waiting_plate').trim();
  return {
    stage: 'perm_waiting_plate',
    templateName,
    language,
    placeholders: [soName, customerName, orderId, vehicleLabel, vahanAppNo, roadTaxRef, amountLabel],
    messagePreview: `Hi ${soName}, Road Tax paid (Ref ${roadTaxRef} · ${amountLabel}) for ${customerName} (${orderId} · ${vehicleLabel} · VAHAN ${vahanAppNo}). Permanent Registration is WAITING for Vehicle Number Plate allocation.`,
  };
}
