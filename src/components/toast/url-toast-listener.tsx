'use client';

import { Suspense, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { toast } from './toast-manager';

const KNOWN_MESSAGES: Record<string, { type: 'success' | 'info'; title?: string; message: string }> = {
  saved: { type: 'success', title: 'Draft Saved', message: 'Booking details saved.' },
  submitted: { type: 'success', title: 'Sent to Team Leader', message: 'Submitted for verification.' },
  approved: { type: 'success', title: 'Approval Recorded', message: 'File approved.' },
  allocated: { type: 'success', title: 'Vehicle Allocated', message: 'Chassis VIN assigned to booking.' },
  dispatched: { type: 'success', title: 'Dispatched', message: 'File forwarded to department.' },
  insurance_dispatched: { type: 'success', title: 'Sent to Insurance', message: 'File added to Insurance Desk.' },
  accounts_dispatched: { type: 'success', title: 'Sent to Accounts', message: 'File added to Accounts Desk.' },
  accessories_dispatched: { type: 'success', title: 'Sent to Accessories', message: 'File added to Accessories Desk.' },
  dispatches_reset: { type: 'info', title: 'Dispatches Reset', message: 'Department dispatches cleared.' },
  form20_saved: { type: 'success', title: 'Form 20 Saved', message: 'Registration form details updated.' },
  pdi_saved: { type: 'success', title: 'PDI Saved', message: 'Inspection outcome recorded.' },
  vahan_saved: { type: 'success', title: 'VAHAN Saved', message: 'Application reference saved.' },
  prep_completed: { type: 'success', title: 'Prep Complete', message: 'Back Office preparations saved.' },
  accounts_cleared: { type: 'success', title: 'Accounts Cleared', message: 'Returned to Back Office.' },
  accessories_forwarded: { type: 'success', title: 'Accessories Billed', message: 'Forwarded with margin sign-off.' },
  accessories_completed: { type: 'success', title: 'Accessories Complete', message: 'Fitment and billing saved.' },
  policy_issued: { type: 'success', title: 'Policy Issued', message: 'Saved and returned to Back Office.' },
  invoiced: { type: 'success', title: 'Invoice Saved', message: 'Commercial tax invoice recorded.' },
  fastag: { type: 'success', title: 'FASTag Assigned', message: 'RFID tag details recorded.' },
  road_tax: { type: 'success', title: 'Road Tax Saved', message: 'e-Treasury challan recorded.' },
  clearance: { type: 'success', title: 'Accounts Updated', message: 'Changes saved.' },
  accessories: { type: 'success', title: 'Accessories Saved', message: 'Fitment and billing updated.' },
  rto: { type: 'success', title: 'RTO Registered', message: 'Registration details saved.' },
  financial_closure: { type: 'success', title: 'Closure Recorded', message: 'Cleared for Security gate pass.' },
  gate_pass: { type: 'success', title: 'Gate Pass Issued', message: 'Showroom exit pass created.' },
  delivered: { type: 'success', title: 'Vehicle Delivered', message: 'Delivery confirmation saved.' },
  file_returned: { type: 'success', title: 'File Returned', message: 'Returned to Accounts for archiving.' },
  archived: { type: 'success', title: 'File Archived', message: 'Stored in showroom archive.' },
};

function UrlToastInner() {
  const searchParams = useSearchParams();

  useEffect(() => {
    const toastParam = searchParams.get('toast');
    const toastSuccess = searchParams.get('toast_success');
    const toastError = searchParams.get('toast_error');
    const isSaved = searchParams.get('saved') === '1';

    let triggered = false;

    if (toastParam && KNOWN_MESSAGES[toastParam]) {
      const { type, title, message } = KNOWN_MESSAGES[toastParam];
      if (type === 'success') toast.success(message, title);
      else toast.info(message, title);
      triggered = true;
    } else if (isSaved) {
      toast.success('Booking details saved.', 'Draft Saved');
      triggered = true;
    } else if (toastSuccess) {
      toast.success(toastSuccess);
      triggered = true;
    } else if (toastError) {
      toast.error(toastError);
      triggered = true;
    }

    if (triggered && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('toast');
      url.searchParams.delete('toast_success');
      url.searchParams.delete('toast_error');
      url.searchParams.delete('saved');
      window.history.replaceState({}, '', url.pathname + (url.search ? url.search : '') + url.hash);
    }
  }, [searchParams]);

  return null;
}

export function UrlToastListener() {
  return (
    <Suspense fallback={null}>
      <UrlToastInner />
    </Suspense>
  );
}
