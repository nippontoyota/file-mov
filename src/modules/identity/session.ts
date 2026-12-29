import "server-only";
import { cache } from "react";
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
  pdi: "pdi@test.com",
  ins: "ins@test.com",
  insurance: "ins@test.com",
  acc: "acc@test.com",
  accounts: "acc@test.com",
  fin: "fin@test.com",
  finance: "fin@test.com",
  cashier: "cashier@test.com",
  ax: "accessories@test.com",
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
  expiresAt?: number;
  memberships: Array<{
    id: string;
    branch_id: string;
    team_id: string | null;
    role: "Admin" | "SO" | "TL" | "SM" | "BO" | "PDI" | "Insurance" | "Accounts" | "Finance" | "Cashier" | "Accessories" | "Security";
    revision: number;
    branches: { name: string } | null;
    teams: { name: string } | null;
  }>;
}

const roleClientCache = new Map<string, CachedSession>();
const roleLoginInFlight = new Map<string, Promise<CachedSession>>();

export async function getClientForRole(roleKey: string): Promise<CachedSession> {
  const normalized = roleKey.toLowerCase().trim();
  const email = ROLE_EMAILS[normalized] || (normalized.includes("@") ? normalized : `${normalized}@test.com`);

  const cached = roleClientCache.get(email);
  if (cached && (!cached.expiresAt || Date.now() < cached.expiresAt - 60_000)) {
    return cached;
  }

  const existingPromise = roleLoginInFlight.get(email);
  if (existingPromise) {
    return existingPromise;
  }

  const loginPromise = (async () => {
    const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL)!;
    const key = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY)!;
    const schema = (process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || process.env.SUPABASE_SCHEMA || "public") as "public";
    const client = createClient<Database>(
      url,
      key,
      {
        db: { schema },
        auth: { persistSession: false, autoRefreshToken: false },
      }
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
      expiresAt: data.session?.expires_at ? data.session.expires_at * 1000 : undefined,
      memberships: scope.data as CachedSession["memberships"],
    };

    roleClientCache.set(email, sessionObj);
    return sessionObj;
  })().finally(() => {
    roleLoginInFlight.delete(email);
  });

  roleLoginInFlight.set(email, loginPromise);
  return loginPromise;
}

export async function getActiveRole(): Promise<string> {
  const headerList = await headers();
  const fromHeader = headerList.get("x-as-role");
  if (fromHeader) return fromHeader.toLowerCase().trim();
  const currentPath = headerList.get("x-current-path");
  if (currentPath) {
    if (currentPath.startsWith("/team-leader")) return "tl";
    if (currentPath.startsWith("/cashier")) return "cashier";
    if (currentPath.startsWith("/back-office")) return "bo";
    if (currentPath.startsWith("/sales-manager")) return "sm";
    if (currentPath.startsWith("/insurance")) return "ins";
    if (currentPath.startsWith("/accounts")) return "acc";
    if (currentPath.startsWith("/finance")) return "fin";
    if (currentPath.startsWith("/accessories")) return "accessories";
    if (currentPath.startsWith("/security")) return "security";
    if (currentPath.startsWith("/staff")) return "admin";
  }
  const referer = headerList.get("referer");
  if (referer) {
    try {
      const url = new URL(referer);
      const asParam = url.searchParams.get("as") || url.searchParams.get("role");
      if (asParam) return asParam.toLowerCase().trim();
    } catch {}
  }
  return "so";
}

const loadCookieSession = cache(async (): Promise<CachedSession | null> => {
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
  return null;
});

export async function requireStaff(roleOverride?: string): Promise<CachedSession> {
  if (!isConfigured()) redirect("/login");

  let detectedRole = roleOverride;

  if (!detectedRole) {
    const headerList = await headers();
    detectedRole = headerList.get("x-as-role") || undefined;

    if (!detectedRole) {
      const currentPath = headerList.get("x-current-path");
      if (currentPath) {
        if (currentPath.startsWith("/team-leader")) detectedRole = "tl";
        else if (currentPath.startsWith("/cashier")) detectedRole = "cashier";
        else if (currentPath.startsWith("/back-office")) detectedRole = "bo";
        else if (currentPath.startsWith("/sales-manager")) detectedRole = "sm";
        else if (currentPath.startsWith("/insurance")) detectedRole = "ins";
        else if (currentPath.startsWith("/accounts")) detectedRole = "acc";
        else if (currentPath.startsWith("/finance")) detectedRole = "fin";
        else if (currentPath.startsWith("/accessories")) detectedRole = "accessories";
        else if (currentPath.startsWith("/security")) detectedRole = "security";
        else if (currentPath.startsWith("/staff")) detectedRole = "admin";
      }
    }

    if (!detectedRole) {
      const referer = headerList.get("referer");
      if (referer) {
        try {
          const url = new URL(referer);
          detectedRole = url.searchParams.get("as") || url.searchParams.get("role") || undefined;
          if (!detectedRole) {
            const p = url.pathname;
            if (p.startsWith("/team-leader")) detectedRole = "tl";
            else if (p.startsWith("/cashier")) detectedRole = "cashier";
            else if (p.startsWith("/back-office")) detectedRole = "bo";
            else if (p.startsWith("/sales-manager")) detectedRole = "sm";
            else if (p.startsWith("/insurance")) detectedRole = "ins";
            else if (p.startsWith("/accounts")) detectedRole = "acc";
            else if (p.startsWith("/finance")) detectedRole = "fin";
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

  // Check traditional session cookie (deduplicated per request via React cache)
  const cookieSession = await loadCookieSession();
  if (cookieSession) {
    return cookieSession;
  }

  // Default to SO so pages never redirect with session errors
  return getClientForRole("so");
}

export async function requireAdmin(): Promise<CachedSession> {
  const session = await requireStaff("admin");
  if (!session.memberships.some(m => m.role === "Admin")) redirect("/workspace");
  return session;
}
