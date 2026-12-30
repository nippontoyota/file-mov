import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
const CUTOFF_FILE = '20261203000400_defer_registration_before_tl.sql';
const ENUM_FILES = new Set([
  '20261216000100_add_finance_role.sql',
  '20261222001700_add_pdi_role.sql',
]);

function rewriteSqlToFileMov(sql) {
  return sql
    .replace(/\b(grant|revoke)\s+create\s+on\s+schema\s+public,\s*private\b/gi, '$1 create on schema file_mov, file_mov_private')
    .replace(/\b(grant|revoke)\s+create\s+on\s+schema\s+public\b/gi, '$1 create on schema file_mov')
    .replace(/\b(grant|revoke)\s+create\s+on\s+schema\s+private\b/gi, '$1 create on schema file_mov_private')
    .replace(/\b(in|usage\s+on)\s+schema\s+public\b/gi, '$1 schema file_mov')
    .replace(/\b(in|usage\s+on)\s+schema\s+private\b/gi, '$1 schema file_mov_private')
    .replace(/\bpublic\./g, 'file_mov.')
    .replace(/\bprivate\./g, 'file_mov_private.');
}

const files = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter(f => f.endsWith('.sql') && f >= CUTOFF_FILE)
  .sort();

const enumParts = [
  '-- ==========================================',
  '-- NIPPON TOYOTA FILE MOVEMENT - DELTA UPGRADE STEP 1 (ENUM VALUES)',
  '-- Run THIS file first in Supabase SQL Editor and wait for Success.',
  '-- Safe / idempotent: uses ADD VALUE IF NOT EXISTS on file_mov.staff_role.',
  '-- ==========================================',
  '',
];

const schemaParts = [
  '-- ==========================================',
  '-- NIPPON TOYOTA FILE MOVEMENT - DELTA UPGRADE STEP 2 (SCHEMA & RPCs)',
  '-- Covers all migrations after 20261203000400 through latest.',
  '-- Prerequisite: Run file_mov_upgrade_step1_enums.sql FIRST.',
  '-- Target schemas: file_mov, file_mov_private',
  '-- ==========================================',
  '',
];

for (const file of files) {
  const raw = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8').trim();
  const rewritten = rewriteSqlToFileMov(raw);
  const block = `-- ===== Migration: supabase/migrations/${file} =====\n${rewritten}\n\n`;
  if (ENUM_FILES.has(file)) {
    enumParts.push(block);
  } else {
    schemaParts.push(block);
  }
}

schemaParts.push('notify pgrst, \'reload schema\';\n');

const step1Path = path.join(ROOT, 'supabase', 'file_mov_upgrade_step1_enums.sql');
const step2Path = path.join(ROOT, 'supabase', 'file_mov_upgrade_step2_schema.sql');

fs.writeFileSync(step1Path, enumParts.join('\n'), 'utf8');
fs.writeFileSync(step2Path, schemaParts.join('\n'), 'utf8');

console.log(`Generated ${path.relative(ROOT, step1Path)} (${ENUM_FILES.size} enum migrations)`);
console.log(`Generated ${path.relative(ROOT, step2Path)} (${files.length - ENUM_FILES.size} schema/RPC migrations)`);
