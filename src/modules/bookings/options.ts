// Suggestions, not stock/variant eligibility. Grounded against official Toyota Bharat lineup (toyotabharat.com).
export const toyotaModels = [
  'Glanza',
  'Urban Cruiser Taisor',
  'Rumion',
  'Urban Cruiser Hyryder',
  'Urban Cruiser Ebella',
  'Innova Crysta',
  'Innova HyCross',
  'Hilux',
  'Fortuner',
  'Legender',
  'Camry',
  'Vellfire',
  'Land Cruiser 300',
];

export const modelSuffixes: Record<string, string[]> = {
  Glanza: ['E MT', 'S MT', 'S AMT', 'S E-CNG MT', 'G MT', 'G AMT', 'G E-CNG MT', 'V MT', 'V AMT'],
  'Urban Cruiser Taisor': ['E 1.2L MT', 'E 1.2L E-CNG MT', 'S 1.2L MT', 'S 1.2L AMT', 'S+ 1.2L MT', 'S+ 1.2L AMT', 'G 1.0L Turbo MT', 'G 1.0L Turbo AT', 'V 1.0L Turbo MT', 'V 1.0L Turbo AT'],
  Rumion: ['S MT', 'S AT', 'S E-CNG MT', 'G MT', 'G AT', 'V MT', 'V AT'],
  'Urban Cruiser Hyryder': ['E Neo Drive MT', 'S Neo Drive MT', 'S Neo Drive AT', 'S E-CNG MT', 'G Neo Drive MT', 'G Neo Drive AT', 'G E-CNG MT', 'V Neo Drive MT', 'V Neo Drive AT', 'V AWD AT', 'S Strong Hybrid e-CVT', 'G Strong Hybrid e-CVT', 'V Strong Hybrid e-CVT'],
  'Urban Cruiser Ebella': ['E1 (49 kWh)', 'E2 (49 kWh)', 'E3 (61 kWh)'],
  'Innova Crysta': ['GX 7S MT', 'GX 8S MT', 'GX+ 7S MT', 'GX+ 8S MT', 'VX 7S MT', 'VX 8S MT', 'ZX 7S MT'],
  'Innova HyCross': ['G 7S', 'G 8S', 'GX 7S', 'GX 8S', 'GX(O) 7S', 'GX(O) 8S', 'VX 7S Hybrid', 'VX 8S Hybrid', 'VX(O) 7S Hybrid', 'VX(O) 8S Hybrid', 'ZX 7S Hybrid', 'ZX(O) 7S Hybrid'],
  Hilux: ['STD 4x4 MT', 'High 4x4 MT', 'High 4x4 AT'],
  Fortuner: ['4x2 2.7L Petrol MT', '4x2 2.7L Petrol AT', '4x2 2.8L Diesel MT', '4x2 2.8L Diesel AT', '4x4 2.8L Diesel MT', '4x4 2.8L Diesel AT', 'GR-S 4x4 AT'],
  Legender: ['4x2 2.8L Diesel AT', '4x4 2.8L Diesel AT'],
  Camry: ['2.5L Hybrid Elegance e-CVT'],
  Vellfire: ['Hi Executive Lounge', 'VIP Executive Lounge'],
  'Land Cruiser 300': ['ZX 3.3L Diesel AT', 'GR Sport (GR-S) 3.3L Diesel AT'],
};

export const modelColours: Record<string, string[]> = {
  Glanza: ['Cafe White', 'Enticing Silver', 'Gaming Grey', 'Sportin Red', 'Insta Blue', 'Bluish Black', 'Digital Teal Green'],
  'Urban Cruiser Taisor': ['Cafe White', 'Enticing Silver', 'Gaming Grey', 'Sportin Red', 'Lucent Orange', 'Cafe White / Black Roof (Dual-Tone)', 'Enticing Silver / Black Roof (Dual-Tone)', 'Sportin Red / Black Roof (Dual-Tone)'],
  Rumion: ['Spunky Blue', 'Rustic Brown', 'Iconic Grey', 'Cafe White', 'Enticing Silver'],
  'Urban Cruiser Hyryder': ['Cafe White', 'Enticing Silver', 'Gaming Grey', 'Sportin Red', 'Midnight Black', 'Cave Black', 'Speedy Blue', 'Cafe White / Midnight Black (Dual-Tone)', 'Sportin Red / Midnight Black (Dual-Tone)', 'Enticing Silver / Midnight Black (Dual-Tone)', 'Speedy Blue / Midnight Black (Dual-Tone)'],
  'Urban Cruiser Ebella': ['Cafe White', 'Enticing Silver', 'Gaming Grey', 'Sportin Red', 'Bluish Black', 'Cafe White / Black Roof (Dual-Tone)', 'Sportin Red / Black Roof (Dual-Tone)', 'Land Breeze Green / Black Roof (Dual-Tone)', 'Enticing Silver / Black Roof (Dual-Tone)'],
  'Innova Crysta': ['Super White', 'Platinum White Pearl', 'Silver Metallic', 'Avant-Garde Bronze Metallic', 'Attitude Black Mica'],
  'Innova HyCross': ['Super White', 'Platinum White Pearl', 'Silver Metallic', 'Avant Garde Bronze Metallic', 'Attitude Black Mica', 'Sparkling Black Pearl Crystal Shine', 'Blackish Ageha Glass Flake'],
  Hilux: ['Emotional Red', 'White Pearl Crystal Shine', 'Super White', 'Silver Metallic', 'Grey Metallic'],
  Fortuner: ['Super White', 'Platinum White Pearl', 'Silver Metallic', 'Grey Metallic', 'Avant-Garde Bronze', 'Phantom Brown', 'Attitude Black', 'Sparkling Black Crystal Shine'],
  Legender: ['Platinum White Pearl / Black Roof (Dual-Tone)', 'Attitude Black'],
  Camry: ['Platinum White Pearl', 'Attitude Black Mica', 'Burning Black', 'Silver Metallic', 'Graphite Metallic', 'Phantom Brown', 'Red Mica Metallic'],
  Vellfire: ['Platinum White Pearl', 'Precious Metal', 'Attitude Black Mica'],
  'Land Cruiser 300': ['Precious White Pearl', 'Attitude Black'],
};

export const modelInteriors: Record<string, string[]> = {
  Glanza: ['Dual-Tone Black & Bordeaux', 'All-Black Cabin'],
  'Urban Cruiser Taisor': ['Dual-Tone Black & Bordeaux'],
  Rumion: ['Dual-Tone Beige & Dark Wood Finish'],
  'Urban Cruiser Hyryder': ['Black & Brown Leatherette (Hybrid)', 'All-Black Cabin (Neo Drive)'],
  'Urban Cruiser Ebella': ['Urban Tech Dual-Tone Black & Grey'],
  'Innova Crysta': ['Camel Tan Leather', 'Ivory & Black Wood Finish', 'Black Fabric'],
  'Innova HyCross': ['Dark Chestnut Quilted Leather', 'Black & Chestnut Dual-Tone', 'All-Black Fabric'],
  Hilux: ['All-Black Leather', 'All-Black Heavy Duty Fabric'],
  Fortuner: ['Chamois Tan Leather', 'All-Black Leather', 'GR-S Black Suede & Red Stitch'],
  Legender: ['Dual-Tone Black & Maroon Accent Leather'],
  Camry: ['Fromage Ivory Leather', 'Black Perforated Leather'],
  Vellfire: ['Sunset Brown Leather', 'Flaxen Ivory Leather', 'Black Nappa Leather'],
  'Land Cruiser 300': ['Neutral Beige Leather', 'Black Leather', 'GR-S Black & Dark Red'],
};

export const financierSuggestions = [
  'Toyota Financial Services',
  'SBI (State Bank of India)',
  'HDFC Bank',
  'ICICI Bank',
  'Federal Bank',
  'Axis Bank',
  'Kotak Mahindra Prime',
  'South Indian Bank',
];

export const nomineeRelationOptions = [
  'Spouse',
  'Father',
  'Mother',
  'Son',
  'Daughter',
  'Brother',
  'Sister',
];

export const defaultInteriorChoices = [...new Set(Object.values(modelInteriors).flat())];
export const defaultColourChoices = [...new Set(Object.values(modelColours).flat())];
export const defaultSuffixChoices = [...new Set(Object.values(modelSuffixes).flat())];

export type BookingSuggestions = Record<string, string[]>;
