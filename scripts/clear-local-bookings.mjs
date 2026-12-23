// Safely clears all local booking files and chained records (documents, storage blobs, payments, submissions,
// BO preps, insurance, accounts, accessories, delivery, finance ledger, stock block events, CTDMS orders)
// while preserving branches, teams, staff, memberships, and user accounts.
// Refuses any non-local DATABASE_URL.
import { Pool } from "pg";
import { createClient } from "@supabase/supabase-js";
import { mkdirSync, chmodSync } from "node:fs";
import { execFileSync } from "node:child_process";

const dbUrl = new URL(process.env.DATABASE_URL || "");
if (!["127.0.0.1", "localhost"].includes(dbUrl.hostname)) {
  throw new Error("Refusing to run: clear-local-bookings only targets local Postgres (127.0.0.1 / localhost).");
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceKey) {
  throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
}

const pool = new Pool({ connectionString: dbUrl.href });
const svc = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const sql = await pool.connect();

try {
  // Optional pg_dump backup if PG_DUMP_PATH or pg_dump is available on system PATH
  const pgDumpBin = process.env.PG_DUMP_PATH || "pg_dump";
  try {
    mkdirSync(".local/backups", { recursive: true, mode: 0o700 });
    const backupFile = `.local/backups/before-clear-bookings-${Date.now()}.dump`;
    execFileSync(pgDumpBin, ["--format=custom", `--file=${backupFile}`], {
      env: {
        ...process.env,
        PGHOST: dbUrl.hostname,
        PGPORT: dbUrl.port || "54322",
        PGUSER: decodeURIComponent(dbUrl.username || "postgres"),
        PGPASSWORD: decodeURIComponent(dbUrl.password || "postgres"),
        PGDATABASE: dbUrl.pathname.slice(1) || "postgres",
      },
      stdio: ["ignore", "ignore", "ignore"],
    });
    chmodSync(backupFile, 0o600);
    console.log(`Safety backup saved: ${backupFile}`);
  } catch {
    console.log("Skipped pg_dump snapshot (pg_dump not on PATH); continuing with transactional cleanup.");
  }

  // 1. Delete all uploaded objects in 'booking-documents' bucket via Storage API
  const { rows: docRows } = await sql.query("select id::text as name from public.booking_documents");
  const { rows: objRows } = await sql.query("select name from storage.objects where bucket_id = 'booking-documents'");
  const allBlobNames = Array.from(
    new Set([...(docRows || []).map((r) => r.name), ...(objRows || []).map((r) => r.name)].filter(Boolean)),
  );
  for (let i = 0; i < allBlobNames.length; i += 100) {
    const chunk = allBlobNames.slice(i, i + 100);
    const { error: rmErr } = await svc.storage.from("booking-documents").remove(chunk);
    if (rmErr) {
      throw new Error(`Failed removing storage objects: ${rmErr.message}`);
    }
  }

  // 2. Transactional cleanup of all booking files & chained tables (retaining staff/branches/teams/memberships/auth)
  await sql.query("begin");
  await sql.query(`
    delete from public.delivery_records;
    delete from public.accessories_records;
    delete from public.accounts_records;
    delete from public.insurance_policies;
    delete from public.bo_preparations;
    delete from public.finance_ledger_entries;
    delete from public.month_end_closings;
    delete from public.vehicle_change_requests;
    delete from public.stock_block_events;
    delete from public.ctdms_orders;
    delete from public.booking_payments;
    delete from public.booking_documents;
    delete from public.sales_submissions;
    delete from public.booking_versions;
    delete from public.bookings;
    delete from public.customers;
    delete from private.command_results;
    delete from public.audit_events
      where action not like 'staff.%'
        and action not like 'membership.%'
        and action not like 'team.%'
        and action not like 'branch.%';
  `);
  await sql.query("commit");

  const { rows: [verify] } = await sql.query(`
    select
      (select count(*)::int from public.bookings) as bookings,
      (select count(*)::int from public.booking_documents) as docs,
      (select count(*)::int from public.booking_payments) as payments,
      (select count(*)::int from public.sales_submissions) as submissions,
      (select count(*)::int from public.bo_preparations) as preps,
      (select count(*)::int from public.insurance_policies) as policies,
      (select count(*)::int from storage.objects where bucket_id = 'booking-documents') as blobs,
      (select count(*)::int from public.staff) as staff_kept,
      (select count(*)::int from public.branches) as branches_kept
  `);
  console.log("Cleared all local bookings & chained records cleanly:", JSON.stringify(verify));
} catch (err) {
  await sql.query("rollback").catch(() => {});
  throw err;
} finally {
  sql.release();
  await pool.end();
}
