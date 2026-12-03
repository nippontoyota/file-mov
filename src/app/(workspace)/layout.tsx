import { Suspense, type ReactNode } from "react";
import { hanken } from "@/lib/fonts";
import { requireStaff } from "@/modules/identity/session";
import { PersistentWorkspaceShell } from "@/components/workspace/persistent-workspace-shell";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const session = await requireStaff();
  const email = session.user.email || "";
  const isDemo = email.endsWith("@test.com");

  return (
    <Suspense fallback={null}>
      <PersistentWorkspaceShell
        fontClassName={hanken.className}
        initialIdentity={{
          displayName: session.profile.display_name,
          roles: session.memberships.map((m) => m.role),
          isDemo,
        }}
      >
        {children}
      </PersistentWorkspaceShell>
    </Suspense>
  );
}
