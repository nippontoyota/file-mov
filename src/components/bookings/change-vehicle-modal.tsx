'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { requestVehicleChange } from '@/modules/bookings/actions';
import { SearchSelect } from '@/components/search-select';
import {
  toyotaModels,
  modelSuffixes,
  modelColours,
  modelInteriors,
  defaultSuffixChoices,
  defaultColourChoices,
  defaultInteriorChoices,
} from '@/modules/bookings/options';
import { toast } from '@/components/toast';

interface ChangeVehicleModalProps {
  bookingId: string;
  currentModel?: string;
  currentSuffix?: string;
  currentColour?: string;
  currentInterior?: string;
  hasPendingRequest?: boolean;
  triggerLabel?: string;
  compactTrigger?: boolean;
}

export function ChangeVehicleModal({
  bookingId,
  currentModel = '',
  currentSuffix = '',
  currentColour = '',
  currentInterior = '',
  hasPendingRequest = false,
  triggerLabel = 'Change Vehicle',
  compactTrigger = false,
}: ChangeVehicleModalProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [newModel, setNewModel] = useState(currentModel);
  const [newSuffix, setNewSuffix] = useState(currentSuffix);
  const [newColour, setNewColour] = useState(currentColour);
  const [newInterior, setNewInterior] = useState(currentInterior);
  const [reason, setReason] = useState('');
  const [letterFileName, setLetterFileName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [isPending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isPending) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isPending]);

  const isChanged =
    newModel.trim().toLowerCase() !== currentModel.trim().toLowerCase() ||
    newSuffix.trim().toLowerCase() !== currentSuffix.trim().toLowerCase() ||
    newColour.trim().toLowerCase() !== currentColour.trim().toLowerCase() ||
    newInterior.trim().toLowerCase() !== currentInterior.trim().toLowerCase();

  const canSubmit =
    !isPending &&
    Boolean(newModel.trim()) &&
    Boolean(newSuffix.trim()) &&
    Boolean(newColour.trim()) &&
    Boolean(letterFileName) &&
    isChanged;

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMsg('');
    const file = fileRef.current?.files?.[0];
    if (!file || file.size <= 0) {
      setErrorMsg('Upload the customer-signed letter authorizing vehicle change (PDF or JPEG).');
      return;
    }
    if (!isChanged) {
      setErrorMsg('Choose a different model, suffix, or colour from the current vehicle.');
      return;
    }

    const fd = new FormData();
    fd.set('operation', operationId);
    fd.set('booking', bookingId);
    fd.set('new_model', newModel.trim());
    fd.set('new_suffix', newSuffix.trim());
    fd.set('new_colour', newColour.trim());
    fd.set('new_interior', newInterior.trim());
    fd.set('reason', reason.trim());
    fd.set('proof_file', file);

    startTransition(async () => {
      const res = await requestVehicleChange({}, fd);
      if (res.error) {
        setErrorMsg(res.error);
        toast.error(res.error);
        return;
      }
      toast.success(res.success || 'Vehicle change request sent to Team Leader.');
      setOperationId(crypto.randomUUID());
      setReason('');
      setLetterFileName('');
      if (fileRef.current) fileRef.current.value = '';
      setOpen(false);
      router.refresh();
    });
  }

  const suffixOptions = (modelSuffixes[newModel] || defaultSuffixChoices).map((v) => ({ value: v, label: v }));
  const colourOptions = (modelColours[newModel] || defaultColourChoices).map((v) => ({ value: v, label: v }));
  const interiorOptions = (modelInteriors[newModel] || defaultInteriorChoices).map((v) => ({ value: v, label: v }));

  return (
    <>
      <button
        type="button"
        disabled={hasPendingRequest}
        onClick={() => {
          setErrorMsg('');
          setNewModel(currentModel);
          setNewSuffix(currentSuffix);
          setNewColour(currentColour);
          setNewInterior(currentInterior);
          setOpen(true);
        }}
        title={hasPendingRequest ? 'A vehicle change request is already awaiting TL approval' : 'Request customer vehicle change with proof letter'}
        style={{
          height: compactTrigger ? '26px' : '32px',
          minHeight: compactTrigger ? '26px' : '32px',
          padding: compactTrigger ? '0 9px' : '0 12px',
          borderRadius: '6px',
          border: hasPendingRequest ? '1px solid #fde68a' : '1px solid #da152b',
          background: hasPendingRequest ? '#fffbeb' : '#fff5f5',
          color: hasPendingRequest ? '#b45309' : '#b91c1c',
          fontSize: compactTrigger ? '11px' : '12px',
          fontWeight: 650,
          cursor: hasPendingRequest ? 'not-allowed' : 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          whiteSpace: 'nowrap',
        }}
      >
        <svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
        </svg>
        <span>{hasPendingRequest ? 'Change Pending TL' : triggerLabel}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="change-vehicle-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isPending) setOpen(false);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '540px',
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '10px',
              boxShadow: '0 22px 54px rgba(15, 23, 42, 0.22)',
              overflow: 'hidden',
            }}
          >
            <div style={{ padding: '18px 20px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
              <div>
                <h3 id="change-vehicle-title" style={{ margin: 0, fontSize: '16px', fontWeight: 750, color: '#0f172a' }}>
                  Request Vehicle Change
                </h3>
                <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: '#64748b' }}>
                  Upload the customer&apos;s signed request letter. Team Leader must approve before the new vehicle applies.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setOpen(false)}
                style={{ border: 0, background: 'transparent', fontSize: '20px', color: '#64748b', cursor: 'pointer', padding: '0 4px', minHeight: 0 }}
              >
                ×
              </button>
            </div>

            <form onSubmit={handleSubmit} style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ padding: '9px 12px', borderRadius: '7px', background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: '12.5px', color: '#334155' }}>
                Current Vehicle:{' '}
                <strong style={{ color: '#0f172a' }}>
                  {[currentModel, currentSuffix, currentColour].filter(Boolean).join(' · ') || 'Not set'}
                </strong>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ fontSize: '12px', fontWeight: 650, color: '#334155', display: 'block' }}>
                    New Model <span style={{ color: '#dc2626' }}>*</span>
                  </label>
                  <SearchSelect
                    name="new_model"
                    label="New Model"
                    value={newModel}
                    onChange={(v) => {
                      setNewModel(v);
                      setNewSuffix('');
                      setNewColour('');
                    }}
                    allowCustom
                    required
                    options={toyotaModels.map((m) => ({ value: m, label: m }))}
                  />
                </div>

                <div>
                  <label style={{ fontSize: '12px', fontWeight: 650, color: '#334155', display: 'block' }}>
                    New Suffix / Variant <span style={{ color: '#dc2626' }}>*</span>
                  </label>
                  <SearchSelect
                    name="new_suffix"
                    label="New Suffix"
                    value={newSuffix}
                    onChange={setNewSuffix}
                    allowCustom
                    required
                    options={suffixOptions}
                  />
                </div>

                <div>
                  <label style={{ fontSize: '12px', fontWeight: 650, color: '#334155', display: 'block' }}>
                    New Colour <span style={{ color: '#dc2626' }}>*</span>
                  </label>
                  <SearchSelect
                    name="new_colour"
                    label="New Colour"
                    value={newColour}
                    onChange={setNewColour}
                    allowCustom
                    required
                    options={colourOptions}
                  />
                </div>

                <div>
                  <label style={{ fontSize: '12px', fontWeight: 650, color: '#334155', display: 'block' }}>
                    Interior Colour (Optional)
                  </label>
                  <SearchSelect
                    name="new_interior"
                    label="Interior Colour"
                    value={newInterior}
                    onChange={setNewInterior}
                    allowCustom
                    options={interiorOptions}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="vc-reason" style={{ fontSize: '12px', fontWeight: 650, color: '#334155', display: 'block', marginBottom: '4px' }}>
                  Customer Request Note (Optional)
                </label>
                <input
                  id="vc-reason"
                  type="text"
                  maxLength={300}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Customer upgraded from Glanza to HyCross per signed letter"
                  style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                />
              </div>

              <div>
                <label style={{ fontSize: '12px', fontWeight: 650, color: '#334155', display: 'block', marginBottom: '5px' }}>
                  Customer Proof Letter (PDF / JPEG) <span style={{ color: '#dc2626' }}>*</span>
                </label>
                <input
                  ref={fileRef}
                  type="file"
                  aria-label="Upload Customer Vehicle Change Letter"
                  accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg"
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0];
                    setLetterFileName(f && f.size > 0 ? f.name : '');
                  }}
                  style={{ display: 'none' }}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  style={{
                    width: '100%',
                    height: '44px',
                    padding: '0 12px',
                    borderRadius: '7px',
                    border: letterFileName ? '1px solid #86efac' : '1px dashed #da152b',
                    background: letterFileName ? '#f0fdf4' : '#fff5f5',
                    color: letterFileName ? '#15803d' : '#b91c1c',
                    fontSize: '13px',
                    fontWeight: 650,
                    cursor: 'pointer',
                    textAlign: 'left',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {letterFileName || '+ Upload Signed Customer Letter (PDF / JPEG) *'}
                </button>
              </div>

              {errorMsg && (
                <p role="alert" style={{ margin: 0, padding: '8px 10px', borderRadius: '6px', background: '#fff1f2', border: '1px solid #fecdd3', color: '#9f1239', fontSize: '12.5px', fontWeight: 600 }}>
                  {errorMsg}
                </p>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', paddingTop: '10px', borderTop: '1px solid #e2e8f0' }}>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setOpen(false)}
                  style={{ padding: '9px 16px', borderRadius: '7px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155', fontWeight: 600, fontSize: '13px', cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!canSubmit}
                  style={{
                    padding: '9px 18px',
                    borderRadius: '7px',
                    border: canSubmit ? '1px solid #0f172a' : '1px solid #cbd5e1',
                    background: canSubmit ? '#0f172a' : '#f1f5f9',
                    color: canSubmit ? '#ffffff' : '#94a3b8',
                    fontWeight: 650,
                    fontSize: '13px',
                    cursor: canSubmit ? 'pointer' : 'not-allowed',
                  }}
                >
                  {isPending ? 'Submitting...' : 'Submit Change Request to TL →'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
