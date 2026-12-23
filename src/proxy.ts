import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  const pathname = request.nextUrl.pathname;
  let detectedRole =
    request.nextUrl.searchParams.get("as") ||
    request.nextUrl.searchParams.get("role") ||
    request.headers.get("x-as-role");

  // 1. If not in query params of the current request, infer from desk pathname FIRST
  if (!detectedRole) {
    if (pathname.startsWith("/team-leader")) detectedRole = "tl";
    else if (pathname.startsWith("/cashier")) detectedRole = "cashier";
    else if (pathname.startsWith("/back-office")) detectedRole = "bo";
    else if (pathname.startsWith("/sales-manager")) detectedRole = "sm";
    else if (pathname.startsWith("/insurance")) detectedRole = "ins";
    else if (pathname.startsWith("/accounts")) detectedRole = "acc";
    else if (pathname.startsWith("/finance")) detectedRole = "fin";
    else if (pathname.startsWith("/accessories")) detectedRole = "accessories";
    else if (pathname.startsWith("/security")) detectedRole = "security";
    else if (pathname.startsWith("/staff")) detectedRole = "admin";
  }

  // 2. If still not specified, check referer header (crucial for Server Actions & API calls)
  if (!detectedRole) {
    const referer = request.headers.get("referer");
    if (referer) {
      try {
        const refUrl = new URL(referer);
        detectedRole = refUrl.searchParams.get("as") || refUrl.searchParams.get("role");
        if (!detectedRole) {
          const p = refUrl.pathname;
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

  if (detectedRole) {
    requestHeaders.set("x-as-role", detectedRole.toLowerCase().trim());
  }
  requestHeaders.set("x-current-path", pathname);

  let response = NextResponse.next({ request: { headers: requestHeaders } });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  const schema = (process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || process.env.SUPABASE_SCHEMA || "public") as "public";
  const hasAuthCookie = request.cookies.getAll().some(cookie => cookie.name.startsWith("sb-"));
  const hasExplicitRoleSwitch = Boolean(request.nextUrl.searchParams.get("as") || request.nextUrl.searchParams.get("role"));
  if (url && key && !key.startsWith("replace-") && hasAuthCookie && !hasExplicitRoleSwitch) {
    const client = createServerClient(url, key, {
      db: { schema },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(values) {
          values.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request: { headers: requestHeaders } });
          values.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    });
    // Refresh and verify identity; protected pages and commands check active DB scope again.
    await client.auth.getUser();
  }
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico|woff2?)$).*)"] };
