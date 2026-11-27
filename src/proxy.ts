import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  const asParam = request.nextUrl.searchParams.get("as") || request.nextUrl.searchParams.get("role");
  const pathname = request.nextUrl.pathname;

  let detectedRole = asParam;
  if (!detectedRole) {
    if (pathname.startsWith("/cashier")) detectedRole = "cashier";
    else if (pathname.startsWith("/back-office")) detectedRole = "bo";
    else if (pathname.startsWith("/insurance")) detectedRole = "ins";
    else if (pathname.startsWith("/accounts")) detectedRole = "acc";
    else if (pathname.startsWith("/accessories")) detectedRole = "accessories";
    else if (pathname.startsWith("/security")) detectedRole = "security";
    else if (pathname.startsWith("/staff")) detectedRole = "admin";
  }

  if (detectedRole) {
    requestHeaders.set("x-as-role", detectedRole.toLowerCase().trim());
  }

  let response = NextResponse.next({ request: { headers: requestHeaders } });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (url && key && !key.startsWith("replace-")) {
    const client = createServerClient(url, key, { cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(values) {
        values.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request: { headers: requestHeaders } });
        values.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    } });
    // Refresh and verify identity; protected pages and commands check active DB scope again.
    await client.auth.getUser();
  }
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  return response;
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
