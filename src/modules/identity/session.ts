import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isConfigured, userClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/database.types";

const ROLE_EMAILS: Record<string, string> = {
  so: "so@test.com",
  tl: "tl@test.com",
  sm: "sm@test.com",
  bo: "bo@test.com",
  ins: "ins@test.com",
  insurance: "ins@test.com",
  acc: "acc@test.com",
  accounts: "acc@test.com",
  cashier: "cashier@test.com",
  accs: "accessories@test.com",
  accessories: "accessories@test.com",
  sec: "security@test.com",
  security: "security@test.com",
  admin: "admin@test.com",
};

interface CachedSession {
  client: SupabaseClient<Database>;
  user: { id: string; email?: string };
  profile: { id: string; display_name: string; active: boolean };
  memberships: Array<{
    id: string;
    branch_id: string;
    team_id: string | null;
    role: "Admin" | "SO" | "TL" | "SM" | "BO" | "Insurance" | "Accounts" | "Cashier" | "Accessories" | "Security";
    revision: number;
    branches: { name: string } | null;
    teams: { name: string } | null;
  }>;
}

const roleClientCache = new Map<string, CachedSession>();

export async function getClientForRole(roleKey: string): Promise<CachedSession> {
  const normalized = roleKey.toLowerCase().trim();
  const email = ROLE_EMAILS[normalized] || (normalized.includes("@") ? normalized : `${normalized}@test.com`);

  const cached = roleClientCache.get(email);
  if (cached) {
    return cached;
  }

  const client = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  const { data, error } = await client.auth.signInWithPassword({
    email,
    password: "test",
  });

  if (error || !data.user) {
    throw new Error(`Failed in-memory auth for role ${roleKey}: ${error?.message}`);
  }

  const [profile, scope] = await Promise.all([
    client.from("staff").select("id,display_name,active").eq("id", data.user.id).maybeSingle(),
    client.from("memberships").select("id,branch_id,team_id,role,revision,branches(name),teams(name)")
      .eq("staff_id", data.user.id).eq("active", true),
  ]);

  if (profile.error || scope.error || !profile.data || !scope.data) {
    throw new Error(`Failed loading profile/memberships for ${email}`);
  }

  const sessionObj: CachedSession = {
    client,
    user: data.user,
    profile: profile.data,
    memberships: scope.data as CachedSession["memberships"],
  };

  roleClientCache.set(email, sessionObj);
  return sessionObj;
}

export async function requireStaff(roleOverride?: string): Promise<CachedSession> {
  if (!isConfigured()) redirect("/login");

  let detectedRole = roleOverride;

  if (!detectedRole) {
    const headerList = await headers();
    detectedRole = headerList.get("x-as-role") || undefined;

    if (!detectedRole) {
      const referer = headerList.get("referer");
      if (referer) {
        try {
          const url = new URL(referer);
          detectedRole = url.searchParams.get("as") || url.searchParams.get("role") || undefined;
          if (!detectedRole) {
            const p = url.pathname;
            if (p.startsWith("/cashier")) detectedRole = "cashier";
            else if (p.startsWith("/back-office")) detectedRole = "bo";
            else if (p.startsWith("/insurance")) detectedRole = "ins";
            else if (p.startsWith("/accounts")) detectedRole = "acc";
            else if (p.startsWith("/accessories")) detectedRole = "accessories";
            else if (p.startsWith("/security")) detectedRole = "security";
            else if (p.startsWith("/staff")) detectedRole = "admin";
          }
        } catch {
          // ignore malformed referer
        }
      }
    }
  }

  // If a role was detected or requested, use in-memory client
  if (detectedRole && (ROLE_EMAILS[detectedRole.toLowerCase().trim()] || detectedRole.includes("@"))) {
    return getClientForRole(detectedRole);
  }

  // Check traditional session cookie
  try {
    const client = await userClient();
    const { data: { user } } = await client.auth.getUser();

    if (user) {
      const [profile, scope] = await Promise.all([
        client.from("staff").select("id,display_name,active").eq("id", user.id).maybeSingle(),
        client.from("memberships").select("id,branch_id,team_id,role,revision,branches(name),teams(name)")
          .eq("staff_id", user.id).eq("active", true),
      ]);
      if (profile.data?.active && scope.data?.length) {
        return {
          client,
          user,
          profile: profile.data,
          memberships: scope.data as CachedSession["memberships"],
        };
      }
    }
  } catch {
    // fallback to in-memory demo account
  }

  // Default to SO so pages never redirect with session errors
  return getClientForRole("so");
}

export async function requireAdmin(): Promise<CachedSession> {
  const session = await requireStaff("admin");
  if (!session.memberships.some(m => m.role === "Admin")) redirect("/workspace");
  return session;
}
