"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useSearchParams } from "next/navigation";
import { signOut } from "@/modules/identity/actions";
import { Icon } from "./icon";
import { MobileNavigation } from "./mobile-navigation";
import { SectionNavigation } from "./section-navigation";
import {
  CollapsibleSidebar,
  SidebarBrand,
  SidebarNavContent,
  type SidebarNavItem,
  type SidebarNavSection,
} from "./collapsible-sidebar";
import { roles } from "./roles";
import styles from "./workspace.module.css";

export type StaffRole =
  | "Admin"
  | "SO"
  | "TL"
  | "SM"
  | "BO"
  | "Insurance"
  | "Accounts"
  | "Cashier"
  | "Accessories"
  | "Security";

export type WorkspacePage =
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

export interface ServerIdentity {
  displayName: string;
  roles: StaffRole[];
  isDemo: boolean;
}

const DEMO_IDENTITIES: Record<string, { displayName: string; role: StaffRole; asKey: string }> = {
  so: { displayName: "Demo Sales Officer", role: "SO", asKey: "so" },
  tl: { displayName: "Demo Team Leader", role: "TL", asKey: "tl" },
  sm: { displayName: "Demo Sales Manager", role: "SM", asKey: "sm" },
  bo: { displayName: "Demo Back Office", role: "BO", asKey: "bo" },
  ins: { displayName: "Demo Insurance", role: "Insurance", asKey: "ins" },
  insurance: { displayName: "Demo Insurance", role: "Insurance", asKey: "ins" },
  acc: { displayName: "Demo Accounts", role: "Accounts", asKey: "acc" },
  accounts: { displayName: "Demo Accounts", role: "Accounts", asKey: "acc" },
  cashier: { displayName: "Demo Cashier", role: "Cashier", asKey: "cashier" },
  accs: { displayName: "Demo Accessories", role: "Accessories", asKey: "accessories" },
  accessories: { displayName: "Demo Accessories", role: "Accessories", asKey: "accessories" },
  sec: { displayName: "Demo Security", role: "Security", asKey: "security" },
  security: { displayName: "Demo Security", role: "Security", asKey: "security" },
  admin: { displayName: "Demo Administrator", role: "Admin", asKey: "admin" },
};

function detectPage(pathname: string): WorkspacePage {
  if (pathname.startsWith("/cashier")) return "cashier";
  if (pathname.startsWith("/back-office")) return "back-office";
  if (pathname.startsWith("/sales-manager")) return "sales-manager";
  if (pathname.startsWith("/insurance")) return "insurance";
  if (pathname.startsWith("/accounts")) return "accounts";
  if (pathname.startsWith("/accessories")) return "accessories";
  if (pathname.startsWith("/security")) return "security";
  if (pathname.startsWith("/staff")) return "staff";
  return "bookings";
}

function detectPathRole(pathname: string): string | null {
  if (pathname.startsWith("/cashier")) return "cashier";
  if (pathname.startsWith("/back-office")) return "bo";
  if (pathname.startsWith("/sales-manager")) return "sm";
  if (pathname.startsWith("/insurance")) return "ins";
  if (pathname.startsWith("/accounts")) return "acc";
  if (pathname.startsWith("/accessories")) return "accessories";
  if (pathname.startsWith("/security")) return "security";
  if (pathname.startsWith("/staff")) return "admin";
  return null;
}

export function PersistentWorkspaceShell({
  initialIdentity,
  fontClassName,
  children,
}: {
  initialIdentity: ServerIdentity;
  fontClassName: string;
  children: ReactNode;
}) {
  const pathname = usePathname() || "/bookings";
  const searchParams = useSearchParams();
  const page = detectPage(pathname);

  const asParam = (searchParams.get("as") || searchParams.get("role") || "").toLowerCase().trim();
  const pathRole = detectPathRole(pathname);
  const effectiveDemoKey = (asParam && DEMO_IDENTITIES[asParam])
    ? asParam
    : pathRole
    ? pathRole
    : null;

  let displayName = initialIdentity.displayName;
  let activeRoles = initialIdentity.roles;
  let activeAsKey: string | null = null;

  if (effectiveDemoKey && DEMO_IDENTITIES[effectiveDemoKey]) {
    const demo = DEMO_IDENTITIES[effectiveDemoKey];
    const matchesInitial = initialIdentity.roles.includes(demo.role);
    displayName = matchesInitial ? initialIdentity.displayName : demo.displayName;
    activeRoles = [demo.role];
    activeAsKey = demo.asKey;
  } else if (initialIdentity.isDemo) {
    const matchesInitial = initialIdentity.roles.includes(DEMO_IDENTITIES.so.role);
    displayName = matchesInitial ? initialIdentity.displayName : DEMO_IDENTITIES.so.displayName;
    activeRoles = [DEMO_IDENTITIES.so.role];
    activeAsKey = "so";
  }

  const canCreateBooking = activeRoles.includes("SO");
  const isCashier = activeRoles.includes("Cashier") || activeRoles.includes("Admin");
  const isBO = activeRoles.includes("BO") || activeRoles.includes("Admin");
  const isSM = activeRoles.includes("SM") || activeRoles.includes("Admin");
  const isInsurance = activeRoles.includes("Insurance") || activeRoles.includes("Admin");
  const isAccounts = activeRoles.includes("Accounts") || activeRoles.includes("Admin");
  const isAccessories = activeRoles.includes("Accessories") || activeRoles.includes("Admin");
  const isSecurity = activeRoles.includes("Security") || activeRoles.includes("Admin");
  const isAdmin = activeRoles.includes("Admin");
  const hasDesks = isBO || isInsurance || isAccounts || isAccessories || isSecurity || isSM;

  const bookingLabel = activeRoles.includes("BO") ? "Back Office files" :
    activeRoles.includes("Insurance") ? "Insurance files" :
    activeRoles.includes("Accounts") ? "Accounts files" :
    activeRoles.includes("Accessories") ? "Accessories files" :
    activeRoles.includes("Security") ? "Gate pass files" :
    activeRoles.includes("SM") ? "Branch bookings" :
    activeRoles.includes("TL") ? "Team bookings" : "My bookings";

  const assignedRoles = [...new Set(activeRoles)];
  const rolesLabel = assignedRoles.map(role => roles[role]?.name || role).join(" · ");
  const primaryRoleMeta = roles[assignedRoles[0]];
  const initials = primaryRoleMeta?.code || displayName.split(" ").slice(0, 2).map(word => word[0]).join("").toUpperCase();
  const avatarColor = primaryRoleMeta?.color;

  const isFrontlineRole =
    activeRoles.every(role => ["SO", "TL", "Cashier"].includes(role)) &&
    page !== "sales-manager" &&
    page !== "back-office";
  const hasSidebar =
    !isFrontlineRole &&
    page !== "cashier" &&
    (isAdmin || hasDesks || page === "sales-manager" || page === "back-office");

  if (!hasSidebar) {
    return (
      <div className={`${styles.topbarShell} ${fontClassName}`}>
        <header className={styles.topbarHeader}>
          <div className={styles.topbarInner}>
            <SidebarBrand brandHref={activeAsKey ? `/bookings?as=${activeAsKey}` : "/bookings"} />

            <div className={styles.topbarRight}>
              <div className={styles.topbarIdentity}>
                <span
                  className={styles.avatar}
                  style={avatarColor ? { backgroundColor: avatarColor } : undefined}
                >
                  {initials}
                </span>
                <div className={styles.topbarIdentityText}>
                  <strong>{displayName}</strong>
                  <small>{rolesLabel}</small>
                </div>
              </div>
              <form action={signOut}>
                <button className={styles.topbarSignOut} title="Sign out" aria-label="Sign out">
                  <Icon name="logout" />
                  <span>Sign out</span>
                </button>
              </form>
            </div>
          </div>
        </header>

        <main className={styles.topbarMain}>
          <div className={styles.topbarPageContent}>{children}</div>
          <SectionNavigation />
        </main>
      </div>
    );
  }

  const brandHref = (page === "sales-manager" || (isSM && !isBO && !isAdmin))
    ? "/sales-manager?as=sm"
    : (page === "back-office" || (isBO && !isSM && !isAdmin))
    ? "/back-office?as=bo"
    : activeAsKey
    ? `/bookings?as=${activeAsKey}`
    : "/bookings";

  const sections: SidebarNavSection[] = [];

  if (isSM && (page === "sales-manager" || (!isBO && !isAdmin))) {
    sections.push({
      title: "Sales Management",
      items: [
        { href: "/sales-manager?as=sm", label: "Desk", icon: "car", active: page === "sales-manager" },
        { href: "/bookings?as=sm", label: "Files", icon: "folder", active: page === "bookings" },
      ],
    });
  } else if (isBO && (page === "back-office" || (!isSM && !isAdmin))) {
    sections.push({
      title: "Back Office",
      items: [
        { href: "/back-office?as=bo", label: "Desk", icon: "tools", active: page === "back-office" },
        { href: "/bookings?as=bo", label: "Files", icon: "folder", active: page === "bookings" },
      ],
    });
  } else {
    const bookingsHref = activeAsKey ? `/bookings?as=${activeAsKey}` : "/bookings";
    const fileItems: SidebarNavItem[] = [
      { href: bookingsHref, label: bookingLabel, icon: "folder", active: page === "bookings" },
    ];
    if (canCreateBooking) {
      fileItems.push({ href: "/bookings/new", label: "New booking", icon: "document" });
    }
    sections.push({ title: "Customer Files", items: fileItems });

    if (hasDesks) {
      const deskItems: SidebarNavItem[] = [];
      if (isSM) deskItems.push({ href: "/sales-manager?as=sm", label: "SM desk", icon: "car", active: page === "sales-manager" });
      if (isCashier) deskItems.push({ href: "/cashier", label: "Cashier desk", icon: "wallet", active: (page as string) === "cashier" });
      if (isBO) deskItems.push({ href: "/back-office", label: "Back Office desk", icon: "tools", active: page === "back-office" });
      if (isInsurance) deskItems.push({ href: "/insurance", label: "Insurance desk", icon: "shield", active: page === "insurance" });
      if (isAccounts) deskItems.push({ href: "/accounts", label: "Accounts desk", icon: "card", active: page === "accounts" });
      if (isAccessories) deskItems.push({ href: "/accessories", label: "Accessories desk", icon: "tools", active: page === "accessories" });
      if (isSecurity) deskItems.push({ href: "/security", label: "Security desk", icon: "shield", active: page === "security" });
      sections.push({ title: "Departmental Desks", items: deskItems });
    }

    if (isAdmin) {
      sections.push({
        title: "Administration",
        items: [
          { href: "/staff", label: "Staff access", icon: "users", active: page === "staff" },
        ],
      });
    }
  }

  const sidebarProps = {
    brandHref,
    sections,
    displayName,
    initials,
    avatarColor,
    rolesLabel,
  };

  return (
    <div className={`${styles.shell} ${fontClassName}`}>
      <CollapsibleSidebar {...sidebarProps} />
      <div className={styles.main}>
        <div className={styles.mobileBar}>
          <MobileNavigation>
            <SidebarNavContent {...sidebarProps} pillLayoutId="mobileSidebarActivePill" />
          </MobileNavigation>
          <Link href={brandHref} className={styles.mobileBrandWrap} aria-label="FilesDigi home">
            <Image src="/toyota-black.png" alt="Toyota" width={28} height={24} className={styles.mobileBrandLogo} />
            <span className={styles.mobileBrand}>Nippon Toyota</span>
          </Link>
        </div>
        <div className={styles.pageContent}>{children}</div>
        <SectionNavigation />
      </div>
    </div>
  );
}
