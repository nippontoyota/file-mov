export function inferClientRole(explicitRole?: string): string | null {
  if (explicitRole && explicitRole.trim()) {
    return explicitRole.toLowerCase().trim();
  }
  if (typeof window === 'undefined') return null;

  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get('as') || params.get('role');
  if (fromQuery && fromQuery.trim()) {
    return fromQuery.toLowerCase().trim();
  }

  const p = window.location.pathname;
  if (p.startsWith('/team-leader')) return 'tl';
  if (p.startsWith('/cashier')) return 'cashier';
  if (p.startsWith('/back-office')) return 'bo';
  if (p.startsWith('/pdi')) return 'pdi';
  if (p.startsWith('/sales-manager')) return 'sm';
  if (p.startsWith('/insurance')) return 'ins';
  if (p.startsWith('/accounts')) return 'acc';
  if (p.startsWith('/finance')) return 'fin';
  if (p.startsWith('/accessories')) return 'accessories';
  if (p.startsWith('/security')) return 'security';
  if (p.startsWith('/staff')) return 'admin';
  return null;
}

export function bookingDocumentsEndpoint(explicitRole?: string): string {
  const role = inferClientRole(explicitRole);
  return role ? `/api/booking-documents?as=${encodeURIComponent(role)}` : '/api/booking-documents';
}
