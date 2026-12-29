import type { Json } from '@/lib/database.types';

// Printed header + Booking Details on page 1 of the blank customer file.
// Requiredness and duplicate rules are not inferred from the presence of a box.
export const bookingFields = [
  { key: 'booking_number', label: 'Order ID', group: 'File details' },
  { key: 'booking_date', label: 'Date', group: 'File details', type: 'date' },
  { key: 'enquiry_number', label: 'Enquiry No.', group: 'File details' },
  { key: 'customer_code', label: 'Customer ID', group: 'File details' },
  { key: 'tl_name', label: 'TL name', group: 'File details' },
  { key: 'gst_billing', label: 'GST billing', group: 'File details', options: [['yes','Yes'],['no','No']] },
  { key: 'registration_type', label: 'Registration', group: 'File details', options: [['permanent','Permanent'],['temporary','Temporary']] },
  { key: 'customer_name', label: 'Customer name', group: 'Booking customer' },
  { key: 'mobile', label: 'Mobile No.', group: 'Booking customer', type: 'tel' },
  { key: 'email', label: 'Email ID', group: 'Booking customer', type: 'email' },
  { key: 'contact_person', label: 'Contact person', group: 'Booking customer' },
  { key: 'pin', label: 'PIN', group: 'Booking customer' },
  { key: 'communication_address', label: 'Communication address', group: 'Booking customer', type: 'textarea' },
  { key: 'model', label: 'Model', group: 'Vehicle preferences' },
  { key: 'suffix_1', label: 'Suffix', group: 'Vehicle preferences' },
  { key: 'colour_1', label: 'Colour', group: 'Vehicle preferences' },
  { key: 'interior_colour', label: 'Interior colour', group: 'Vehicle preferences' },
  { key: 'purchase_mode', label: 'Mode of purchase', group: 'Deal & discount', options: [['cash','Cash'],['in_house_finance','In-House Finance'],['own_finance','Own Finance']] },
  { key: 'financier_name', label: 'Financier / Bank', group: 'Deal & discount' },
  { key: 'financier_branch', label: 'Bank branch', group: 'Deal & discount' },
  { key: 'nominee_name', label: 'Nominee name', group: 'Deal & discount' },
  { key: 'nominee_relation', label: 'Nominee relation', group: 'Deal & discount' },
  { key: 'requested_discount', label: 'Discount / VAS (Rs.)', group: 'Deal & discount', type: 'number' },
  { key: 'existing_customer', label: 'Existing customer', group: 'Deal & discount', options: [['yes','Yes'],['no','No']] },
  { key: 'likely_delivery_date', label: 'Likely Delivery Date', group: 'Deal & discount', type: 'date' },
  { key: 'discount_notes', label: 'Negotiation / VAS remarks', group: 'Deal & discount', type: 'textarea' },
  { key: 'registration_name', label: 'Registered owner name', group: 'Registration details' },
  { key: 'registration_address', label: 'Registration address', group: 'Registration details', type: 'textarea' },
  { key: 'registration_pin', label: 'Registration PIN', group: 'Registration details' },
  { key: 'registration_model', label: 'Registration model', group: 'Registration details' },
  { key: 'registration_suffix', label: 'Registration suffix', group: 'Registration details' },
  { key: 'registration_colour', label: 'Registration colour', group: 'Registration details' },
] as const;
export type BookingData = Partial<
  Record<(typeof bookingFields)[number]['key'] | 'registration_same' | 'model_2' | 'suffix_2' | 'colour_2' | 'special_request' | 'discount_items', string>
>;
export function bookingData(data: Json): BookingData {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  return {
    ...Object.fromEntries(bookingFields.map(f => [f.key, typeof data[f.key] === 'string' ? data[f.key] : ''])),
    registration_same: data.registration_same === 'yes' ? 'yes' : 'no',
    model_2: typeof data.model_2 === 'string' ? data.model_2 : '',
    suffix_2: typeof data.suffix_2 === 'string' ? data.suffix_2 : '',
    colour_2: typeof data.colour_2 === 'string' ? data.colour_2 : '',
    special_request: typeof data.special_request === 'string' ? data.special_request : '',
    discount_items: typeof data.discount_items === 'string'
      ? data.discount_items
      : Array.isArray(data.discount_items)
        ? JSON.stringify(data.discount_items)
        : '',
  };
}
export const bookingGroups = ['File details', 'Booking customer', 'Vehicle preferences', 'Deal & discount', 'Registration details'] as const;

export const registrationCopies = {
  registration_name: 'customer_name', registration_address: 'communication_address', registration_pin: 'pin',
  registration_model: 'model', registration_suffix: 'suffix_1', registration_colour: 'colour_1',
} as const;

export function generateSampleBookingData(): BookingData {
  const uniqueId = Math.floor(10000 + Math.random() * 90000);
  const today = new Date().toISOString().slice(0, 10);
  return {
    customer_code: `CUST-${uniqueId}`,
    booking_number: `BK-KL07-${uniqueId}`,
    enquiry_number: `ENQ-NT-${uniqueId}`,
    booking_date: today,
    tl_name: 'Suresh Kumar',
    gst_billing: 'no',
    registration_type: 'permanent',
    customer_name: 'Shiva (test)',
    communication_address: 'Flat 4B, Skyline Apts, Edappally, Kochi',
    contact_person: 'Shiva (test)',
    pin: '682024',
    model: 'Innova HyCross',
    suffix_1: 'ZX',
    colour_1: 'Blackish Ageha',
    interior_colour: 'Dark Chestnut',
    registration_same: 'yes',
    registration_name: 'Shiva (test)',
    registration_address: 'Flat 4B, Skyline Apts, Edappally, Kochi',
    registration_pin: '682024',
    registration_model: 'Innova HyCross',
    registration_suffix: 'ZX',
    registration_colour: 'Blackish Ageha',
  };
}
