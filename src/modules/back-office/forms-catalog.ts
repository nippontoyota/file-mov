export type BoFormKey = 'form20' | 'form21' | 'form22' | 'form34';

export interface BoFormSpec {
  key: BoFormKey;
  code: string;
  title: string;
  description: string;
  docKind: BoFormKey;
  templatePdf: string;
  pageCount: number;
  hasInlineEditor?: boolean;
}

export const BO_FORMS_CATALOG: readonly BoFormSpec[] = [
  {
    key: 'form20',
    code: 'Form 20',
    title: 'Application for Registration',
    description: '4-page RTO Form 20 editor, A4 printout, and signed scan upload.',
    docKind: 'form20',
    templatePdf: '/templates/form20_template.pdf',
    pageCount: 4,
    hasInlineEditor: true,
  },
  {
    key: 'form21',
    code: 'Form 21',
    title: 'Sale Certificate',
    description: 'Dealer sale certificate (Rule 47(a) & (d)), A4 template, and signed copy.',
    docKind: 'form21',
    templatePdf: '/templates/FORM-21.pdf',
    pageCount: 2,
  },
  {
    key: 'form22',
    code: 'Form 22',
    title: 'Road-Worthiness Certificate',
    description: 'Manufacturer emission & noise compliance certificate and signed copy.',
    docKind: 'form22',
    templatePdf: '/templates/FORM-22.pdf',
    pageCount: 2,
  },
  {
    key: 'form34',
    code: 'Form 34',
    title: 'Hire-Purchase / Hypothecation',
    description: 'Financier hypothecation endorsement template and signed copy upload.',
    docKind: 'form34',
    templatePdf: '/templates/form34_template.pdf',
    pageCount: 1,
  },
] as const;

const VALID_KEYS = new Set<string>(BO_FORMS_CATALOG.map(f => f.key));

export function getBoFormSpec(key: BoFormKey): BoFormSpec {
  return BO_FORMS_CATALOG.find(f => f.key === key) || BO_FORMS_CATALOG[0];
}

export function resolveAddedBoForms(
  rawAdded: unknown,
  legacyHasForm20: boolean
): BoFormKey[] {
  if (Array.isArray(rawAdded)) {
    const clean = rawAdded
      .map(v => String(v))
      .filter((k): k is BoFormKey => VALID_KEYS.has(k));
    return Array.from(new Set(clean));
  }
  return legacyHasForm20 ? ['form20'] : [];
}
