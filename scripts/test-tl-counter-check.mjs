import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { Pool } from 'pg';

const client = () =>
  createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let checks = 0;
const check = (cond, label) => {
  assert.ok(cond, label);
  checks++;
};
const ok = (r) => {
  assert.ifError(r.error);
  return r.data;
};

async function loginDemo(email) {
  const c = client();
  ok(await c.auth.signInWithPassword({ email, password: 'test' }));
  return c;
}

const BRANCH_KALAMASSERY = 'b1000000-0000-0000-0000-000000000001';
const createdBookingIds = [];

try {
  const tl = await loginDemo('tl@test.com');
  const so = await loginDemo('so@test.com');
  const sm = await loginDemo('sm@test.com');

  const soUser = await so.auth.getUser();
  const { rows: teamRows } = await pool.query(
    'select id from public.teams where branch_id = $1 limit 1',
    [BRANCH_KALAMASSERY],
  );
  const teamId = teamRows[0]?.id;
  check(Boolean(teamId), 'Active Kalamassery team resolved');

  const tag = randomUUID().slice(0, 6).toUpperCase();

  async function seedTlReviewBooking(orderId) {
    const payload = {
      customer_code: `CUST-${tag}`,
      booking_number: orderId,
      customer_name: 'Kummenchery Hardwares',
      contact_person: 'KK Ali',
      communication_address: 'Wrong Street, Kalamassery',
      pin: '682034',
      model: 'HyCross',
      suffix_1: 'ZX(7S)',
      colour_1: 'Attitude Black',
      registration_same: 'yes',
      registration_name: 'Kummenchery Hardwares',
      registration_address: 'Wrong Street, Kalamassery',
      registration_pin: '682034',
      registration_model: 'HyCross',
      registration_suffix: 'ZX(7S)',
      registration_colour: 'Attitude Black',
    };

    const { rows } = await pool.query(
      `insert into public.bookings(branch_id, team_id, so_id, so_name, state, revision, customer_id, data)
       values($1, $2, $3, 'Demo Sales Officer', 'tl_review', 1, $4, $5::jsonb)
       returning id`,
      [BRANCH_KALAMASSERY, teamId, soUser.data.user.id, payload.customer_code, JSON.stringify(payload)],
    );
    const bookingId = rows[0].id;
    createdBookingIds.push(bookingId);

    await pool.query(
      `insert into public.booking_versions(booking_id, revision, form_version, data, actor_id, actor_name)
       values($1, 1, 1, $2::jsonb, $3, 'Demo Sales Officer')`,
      [bookingId, JSON.stringify(payload), soUser.data.user.id],
    );

    await pool.query(
      `insert into public.sales_submissions(booking_id, file_revision, sent_by, received_at, received_by)
       values($1, 1, $2, now(), $2)`,
      [bookingId, soUser.data.user.id],
    );

    const snapshot = {
      name: payload.registration_name,
      address: payload.registration_address,
      pin: payload.registration_pin,
    };
    const fakeHash = createHash('sha256').update(`fake-${tag}`).digest('hex');

    for (const kind of ['aadhaar', 'pan']) {
      await pool.query(
        `insert into public.booking_documents(booking_id, kind, version, owner_snapshot, filename, mime_type, byte_size, sha256, status, uploaded_by, finalized_at)
         values($1, $2, 1, $3::jsonb, $4, 'application/pdf', 1200, $5, 'ready', $6, now())`,
        [bookingId, kind, JSON.stringify(snapshot), `${kind}.pdf`, fakeHash, soUser.data.user.id],
      );
    }

    return { bookingId, payload };
  }

  const f1 = await seedTlReviewBooking(`TL-A-${tag}`);
  const f2 = await seedTlReviewBooking(`TL-B-${tag}`);

  // 1. Unauthorized callers blocked from TL Counter-Check RPC & document replacement
  const soEditAttempt = await so.rpc('save_tl_counter_check', {
    p_operation: randomUUID(),
    p_booking: f1.bookingId,
    p_revision: 1,
    p_data: { ...f1.payload, pin: '682035' },
    p_address_status: 'corrected',
  });
  check(Boolean(soEditAttempt.error && soEditAttempt.error.message.includes('forbidden')), 'SO rejected from save_tl_counter_check');

  const smEditAttempt = await sm.rpc('save_tl_counter_check', {
    p_operation: randomUUID(),
    p_booking: f1.bookingId,
    p_revision: 1,
    p_data: { ...f1.payload, pin: '682035' },
    p_address_status: 'corrected',
  });
  check(Boolean(smEditAttempt.error && smEditAttempt.error.message.includes('forbidden')), 'SM rejected from save_tl_counter_check');

  const soReserveInTlReview = await so.rpc('reserve_booking_document', {
    p_operation: randomUUID(),
    p_booking: f1.bookingId,
    p_revision: 1,
    p_kind: 'aadhaar',
    p_filename: 'so-attempt.pdf',
    p_mime: 'application/pdf',
    p_size: 1024,
    p_sha256: createHash('sha256').update('so-attempt').digest('hex'),
  });
  check(Boolean(soReserveInTlReview.error && soReserveInTlReview.error.message.includes('forbidden')), 'SO blocked from uploading KYC during tl_review');

  // 2. TL can reserve replacement KYC scan directly in tl_review
  const tlReservedDocId = ok(
    await tl.rpc('reserve_booking_document', {
      p_operation: randomUUID(),
      p_booking: f1.bookingId,
      p_revision: 1,
      p_kind: 'aadhaar',
      p_filename: 'tl-corrected-aadhaar.pdf',
      p_mime: 'application/pdf',
      p_size: 2048,
      p_sha256: createHash('sha256').update('tl-corrected-aadhaar').digest('hex'),
    }),
  );
  check(Boolean(tlReservedDocId), 'TL allowed to reserve replacement KYC document during tl_review');

  // 2B. approve_booking_tl rigidly rejects if TL basic checks have not been saved yet
  const uncheckedApproveAttempt = await tl.rpc('approve_booking_tl', {
    p_operation: randomUUID(),
    p_booking: f1.bookingId,
    p_revision: 1,
  });
  check(
    Boolean(uncheckedApproveAttempt.error && uncheckedApproveAttempt.error.message.includes('tl_checks_required')),
    'approve_booking_tl rejects forwarding before TL basic checks are verified',
  );

  // 3. TL corrects address + flags Address as 'wrong' initially -> blocks approve_booking_tl
  const correctedPayload = {
    ...f1.payload,
    communication_address: '25/479, Kummenchery Building, Pathadipalam',
    pin: '682033',
    registration_address: '25/479, Kummenchery Building, Pathadipalam',
    registration_pin: '682033',
  };

  ok(
    await tl.rpc('save_tl_counter_check', {
      p_operation: randomUUID(),
      p_booking: f1.bookingId,
      p_revision: 1,
      p_data: correctedPayload,
      p_address_status: 'wrong',
      p_address_notes: 'Address did not match Aadhaar initially',
      p_aadhaar_status: 'right',
      p_pan_status: 'right',
    }),
  );

  const wrongGateAttempt = await tl.rpc('approve_booking_tl', {
    p_operation: randomUUID(),
    p_booking: f1.bookingId,
    p_revision: 2,
  });
  check(
    Boolean(wrongGateAttempt.error && wrongGateAttempt.error.message.includes('wrong_items_must_be_corrected_or_returned')),
    'approve_booking_tl blocks forwarding when TL flagged address/doc Wrong',
  );

  // 4. TL sets Address status to 'corrected', saves, verifies valid Aadhaar/PAN snapshots updated seamlessly
  ok(
    await tl.rpc('save_tl_counter_check', {
      p_operation: randomUUID(),
      p_booking: f1.bookingId,
      p_revision: 2,
      p_data: correctedPayload,
      p_address_status: 'corrected',
      p_address_notes: 'Fixed address & PIN 682033 per Aadhaar card',
      p_aadhaar_status: 'right',
      p_pan_status: 'right',
      p_correction_summary: 'Address fixed to match Aadhaar',
    }),
  );

  const { rows: docCheckRows } = await pool.query(
    `select kind, owner_snapshot from public.booking_documents where booking_id = $1 and status = 'ready'`,
    [f1.bookingId],
  );
  check(
    docCheckRows.length === 2 &&
      docCheckRows.every((d) => d.owner_snapshot.pin === '682033' && d.owner_snapshot.address === '25/479, Kummenchery Building, Pathadipalam'),
    'Existing valid Aadhaar/PAN owner_snapshot kept synchronized after TL address correction',
  );

  // 5. TL approves and forwards f1 to sm_review
  ok(
    await tl.rpc('approve_booking_tl', {
      p_operation: randomUUID(),
      p_booking: f1.bookingId,
      p_revision: 3,
    }),
  );

  const { rows: f1After } = await pool.query(
    `select b.state, s.tl_approved_at, s.tl_address_status, s.tl_aadhaar_status, s.tl_pan_status
     from public.bookings b join public.sales_submissions s on s.booking_id = b.id where b.id = $1`,
    [f1.bookingId],
  );
  check(f1After[0].state === 'sm_review' && Boolean(f1After[0].tl_approved_at), 'TL verified file advanced from tl_review to sm_review');
  check(f1After[0].tl_address_status === 'corrected' && f1After[0].tl_aadhaar_status === 'right', 'TL counter-check verdicts persisted');

  // 6. f2 returned to SO by TL -> reverts to draft
  ok(
    await tl.rpc('return_booking_tl', {
      p_operation: randomUUID(),
      p_booking: f2.bookingId,
      p_revision: 1,
      p_reason: '[Address / Customer Details Wrong] PIN code mismatch with Aadhaar',
    }),
  );
  const { rows: f2After } = await pool.query('select state from public.bookings where id = $1', [f2.bookingId]);
  check(f2After[0].state === 'draft', 'TL return reverts file from tl_review back to draft');

  console.log(`PASSED: ${checks} Team Leader counter-check & correction tests passed.`);
} finally {
  if (createdBookingIds.length > 0) {
    await pool.query('delete from public.booking_documents where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.sales_submissions where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.booking_versions where booking_id = any($1::uuid[])', [createdBookingIds]);
    await pool.query('delete from public.bookings where id = any($1::uuid[])', [createdBookingIds]);
  }
  await pool.end();
}
