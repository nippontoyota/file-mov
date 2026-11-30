import "server-only";
import { createClient } from "@supabase/supabase-js";

// Only Auth account management. All application commands use userClient().
export function invitationClient() {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("Invitation service unavailable");
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL)!;
  const schema = (process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || process.env.SUPABASE_SCHEMA || "public") as "public";
  return createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY,
    {
      db: { schema },
      auth: { persistSession: false, autoRefreshToken: false },
    });
}
