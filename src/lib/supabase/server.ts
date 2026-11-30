import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { Database } from "@/lib/database.types";

export function isConfigured() {
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && key && !key.startsWith("replace-"));
}

export async function userClient() {
  const store = await cookies();
  const key = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)!;
  const schema = (process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || "public") as "public";
  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!, key,
    {
      db: { schema },
      cookies: {
        getAll: () => store.getAll(),
        setAll(values) {
          try { values.forEach(({ name, value, options }) => store.set(name, value, options)); }
          catch { /* Read-only Server Components: proxy refreshes cookies. */ }
        },
      },
    },
  );
}
