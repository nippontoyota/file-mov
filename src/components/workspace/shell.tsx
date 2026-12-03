import type { ReactNode } from "react";
import type { requireStaff } from "@/modules/identity/session";

type Session = Awaited<ReturnType<typeof requireStaff>>;

// Outer sidebar/topbar chrome now lives persistently in app/(workspace)/layout.tsx
// so switching sidebar routes never tears down or reloads the navigation shell.
export function WorkspaceShell({
  children,
}: Pick<Session, "profile" | "memberships"> & {
  page:
    | "workspace"
    | "staff"
    | "bookings"
    | "cashier"
    | "back-office"
    | "insurance"
    | "accounts"
    | "accessories"
    | "security"
    | "sales-manager";
  children: ReactNode;
}) {
  return <>{children}</>;
}
