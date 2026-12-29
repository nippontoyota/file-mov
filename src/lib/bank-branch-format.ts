export function formatHypothecation(bank: string, branch: string): string {
  const cleanBank = (bank || '').trim();
  if (!cleanBank) return '';
  if (cleanBank.toUpperCase() === 'CASH PURCHASE') return 'CASH PURCHASE';
  const cleanBranch = (branch || '').trim();
  return cleanBranch ? `${cleanBank}, ${cleanBranch}` : cleanBank;
}

export function parseHypothecation(
  hypothecation?: string | null,
  explicitBank?: string | null,
  explicitBranch?: string | null,
): { bank: string; branch: string } {
  const bankFromProp = (explicitBank || '').trim();
  const branchFromProp = (explicitBranch || '').trim();
  if (bankFromProp) {
    if (bankFromProp.toUpperCase() === 'CASH PURCHASE') {
      return { bank: 'CASH PURCHASE', branch: '' };
    }
    return { bank: bankFromProp, branch: branchFromProp };
  }

  const raw = (hypothecation || '').trim();
  if (!raw) return { bank: '', branch: branchFromProp };
  if (raw.toUpperCase() === 'CASH PURCHASE') {
    return { bank: 'CASH PURCHASE', branch: '' };
  }

  const commaIdx = raw.indexOf(',');
  if (commaIdx > 0) {
    const left = raw.slice(0, commaIdx).trim();
    const right = raw.slice(commaIdx + 1).trim();
    return { bank: left, branch: branchFromProp || right };
  }

  return { bank: raw, branch: branchFromProp };
}
