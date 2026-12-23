import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { Database } from "@/lib/database.types";

export function isConfigured() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  return Boolean(url && key && !key.startsWith("replace-"));
}

export async function userClient() {
  const store = await cookies();
  let snapshot = store.getAll().map(({ name, value }) => ({ name, value }));
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL)!;
  const key = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY)!;
  const schema = (process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || process.env.SUPABASE_SCHEMA || "public") as "public";
  return createServerClient<Database>(
    url, key,
    {
      db: { schema },
      cookies: {
        getAll: () => snapshot,
        setAll(values) {
          snapshot = snapshot.filter(c => !values.some(v => v.name === c.name));
          for (const { name, value } of values) {
            if (value) snapshot.push({ name, value });
          }
          try { values.forEach(({ name, value, options }) => store.set(name, value, options)); }
          catch { /* Read-only Server Components: proxy refreshes cookies. */ }
        },
      },
    },
  );
}
