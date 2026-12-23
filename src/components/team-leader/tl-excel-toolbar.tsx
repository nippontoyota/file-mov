'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { importTLExcelAction } from '@/modules/team-leader/actions';
import { toast } from '@/components/toast';

interface TlExcelToolbarProps {
  feedPath: string;
  asParam: string;
}

export function TlExcelToolbar({ feedPath, asParam }: TlExcelToolbarProps) {
  const router = useRouter();
  const [importOpen, setImportOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [fileName, setFileName] = useState('');
  const [isPending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const liveCsvUrl = `${origin}${feedPath}`;

  function handleImportSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file || file.size <= 0) {
      toast.error('Choose an .xlsx or .csv file first.');
      return;
    }
    const fd = new FormData();
    fd.set('spreadsheet', file);
    fd.set('as', asParam || 'tl');

    startTransition(async () => {
      const res = await importTLExcelAction(fd);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(res.message || 'Excel updates imported.');
      setFileName('');
      if (fileRef.current) fileRef.current.value = '';
      setImportOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <a
          href={`/api/exports/tl-pipeline?format=xlsx${asParam ? `&as=${encodeURIComponent(asParam)}` : ''}`}
          style={{
            height: '36px',
            padding: '0 14px',
            borderRadius: '7px',
            border: '1px solid #cbd5e1',
            background: '#ffffff',
            color: '#0f172a',
            fontSize: '12.5px',
            fontWeight: 650,
            textDecoration: 'none',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          Export Excel (.xlsx)
        </a>

        <button
          type="button"
          onClick={() => setImportOpen(true)}
          style={{
            height: '36px',
            padding: '0 14px',
            borderRadius: '7px',
            border: '1px solid #cbd5e1',
            background: '#ffffff',
            color: '#0f172a',
            fontSize: '12.5px',
            fontWeight: 650,
            cursor: 'pointer',
          }}
        >
          Import Excel (.xlsx / .csv)
        </button>

        <button
          type="button"
          onClick={() => setLinkOpen(true)}
          style={{
            height: '36px',
            padding: '0 14px',
            borderRadius: '7px',
            border: '1px solid #15803d',
            background: '#ecfdf5',
            color: '#15803d',
            fontSize: '12.5px',
            fontWeight: 650,
            cursor: 'pointer',
          }}
        >
          Excel Live Auto-Link
        </button>
      </div>

      {importOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isPending) setImportOpen(false);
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
          <form
            onSubmit={handleImportSubmit}
            style={{
              width: '100%',
              maxWidth: '460px',
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '10px',
              padding: '20px',
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.2)',
            }}
          >
            <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 750, color: '#0f172a' }}>
              Import Excel Updates
            </h3>
            <p style={{ margin: '0 0 14px', fontSize: '12.5px', color: '#64748b', lineHeight: 1.5 }}>
              Upload a modified <code>.xlsx</code> export or <code>.csv</code> matched by <strong>Order ID</strong> to batch-update{' '}
              <strong>TL Confirmed Delivery Date</strong>, <strong>Special Request</strong>, and{' '}
              <strong>2nd Choice Model / Suffix / Colour</strong>.
            </p>

            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              onChange={(e) => {
                const f = e.currentTarget.files?.[0];
                setFileName(f && f.size > 0 ? f.name : '');
              }}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              style={{
                width: '100%',
                height: '44px',
                borderRadius: '7px',
                border: fileName ? '1px solid #86efac' : '1px dashed #94a3b8',
                background: fileName ? '#f0fdf4' : '#f8fafc',
                color: fileName ? '#15803d' : '#334155',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
                marginBottom: '16px',
              }}
            >
              {fileName || '+ Choose .xlsx or .csv file'}
            </button>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                disabled={isPending}
                onClick={() => setImportOpen(false)}
                style={{ padding: '8px 14px', borderRadius: '7px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155', fontWeight: 600, cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending || !fileName}
                style={{
                  padding: '8px 16px',
                  borderRadius: '7px',
                  border: '1px solid #0f172a',
                  background: fileName ? '#0f172a' : '#94a3b8',
                  color: '#ffffff',
                  fontWeight: 650,
                  cursor: fileName ? 'pointer' : 'not-allowed',
                }}
              >
                {isPending ? 'Importing...' : 'Apply Excel Updates'}
              </button>
            </div>
          </form>
        </div>
      )}

      {linkOpen && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLinkOpen(false);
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
              maxWidth: '520px',
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '10px',
              padding: '20px',
              boxShadow: '0 20px 50px rgba(15, 23, 42, 0.2)',
            }}
          >
            <h3 style={{ margin: '0 0 6px', fontSize: '16px', fontWeight: 750, color: '#0f172a' }}>
              Real-Time Excel Auto-Link (Power Query Web Feed)
            </h3>
            <p style={{ margin: '0 0 12px', fontSize: '12.5px', color: '#64748b', lineHeight: 1.5 }}>
              Paste this live signed URL into Microsoft Excel (<strong>Data → From Web</strong>) so spreadsheets stay synced with live TL metrics, delivery dates, special requests, and Stock-Block Ready orders on every refresh.
            </p>

            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '14px' }}>
              <input
                readOnly
                value={liveCsvUrl}
                aria-label="Live Excel Auto-Link URL"
                style={{
                  flex: 1,
                  height: '38px',
                  padding: '0 10px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  fontSize: '12px',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  background: '#f8fafc',
                }}
              />
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(liveCsvUrl);
                    toast.success('Live Excel URL copied');
                  } catch {
                    toast.error('Copy manually from the box');
                  }
                }}
                style={{
                  height: '38px',
                  padding: '0 14px',
                  borderRadius: '6px',
                  border: '1px solid #15803d',
                  background: '#15803d',
                  color: '#ffffff',
                  fontSize: '12.5px',
                  fontWeight: 650,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                Copy URL
              </button>
            </div>

            <div style={{ fontSize: '12px', color: '#475569', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '7px', padding: '10px 12px', marginBottom: '14px', lineHeight: 1.5 }}>
              1. Open Excel → <strong>Data</strong> → <strong>Get Data → From Other Sources → From Web</strong>.<br />
              2. Paste the URL above and click <strong>Load</strong>.<br />
              3. Enable <strong>Properties → Refresh every 5 minutes</strong> (or click <strong>Refresh All</strong>).
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => setLinkOpen(false)}
                style={{ padding: '8px 16px', borderRadius: '7px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#0f172a', fontWeight: 650, cursor: 'pointer' }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
