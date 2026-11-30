import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireSales, bookingSuggestions } from '@/modules/bookings/session';
import { generateSampleBookingData } from '@/modules/bookings/fields';
import { WorkspaceShell } from '@/components/workspace/shell';
import { DraftEditor } from '@/components/bookings/draft-editor';
import styles from '@/components/bookings/booking.module.css';

export const metadata: Metadata = { title: 'New Booking' };

export default async function NewBooking({ searchParams }: { searchParams: Promise<{ test?: string; as?: string }> }) {
  const params = await searchParams;
  const asParam = params.as || 'so';
  const session = await requireSales(asParam);
  const scopes = session.memberships.filter(m => m.role==='SO');
  const asQuery = asParam ? `?as=${asParam}` : '';
  if (!scopes.length) redirect(`/bookings${asQuery}`);
  const isTest = params.test === '1';
  const initialData = isTest ? generateSampleBookingData() : {};

  return <WorkspaceShell {...session} page="bookings">
    <Link className={styles.back} href={`/bookings${asQuery}`}>← Back to bookings</Link>
    <div className={styles.pageHeader}>
      <div><span className={styles.eyebrow}>Customer file / Sales Officer</span><h1>New booking file</h1></div>
      {!isTest && (
        <div className={styles.actionsGroup}>
          <Link className={styles.secondaryAction} href={`/bookings/new?test=1${asParam ? `&as=${asParam}` : ''}`}>Fill test details</Link>
        </div>
      )}
    </div>
    <DraftEditor key={isTest ? 'test' : 'empty'} data={initialData} suggestions={await bookingSuggestions(session.client)} scopes={scopes.map(m=>({id:m.id,label:`${m.branches?.name} / ${m.teams?.name}`}))} soName={session.profile.display_name} />
  </WorkspaceShell>;
}
