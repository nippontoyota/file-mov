"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useSearchParams } from "next/navigation";
import { signOut } from "@/modules/identity/actions";
import { Icon, type IconName } from "./icon";
import { DeliveryAlertPopup } from "./delivery-alert-popup";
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
  | "PDI"
  | "Insurance"
  | "Accounts"
  | "Finance"
  | "Cashier"
  | "Accessories"
  | "Security";

export type WorkspacePage =
  | "workspace"
  | "staff"
  | "bookings"
  | "cashier"
  | "back-office"
  | "pdi"
  | "insurance"
  | "accounts"
  | "finance"
  | "accessories"
  | "security"
  | "sales-manager"
  | "team-leader";

export interface ServerIdentity {
  displayName: string;
  roles: StaffRole[];
  isDemo: boolean;
}

const DEMO_IDENTITIES: Record<string, { displayName: string; role: StaffRole; asKey: string }> = {
  so: { displayName: "Sales Officer", role: "SO", asKey: "so" },
  tl: { displayName: "Team Leader", role: "TL", asKey: "tl" },
  sm: { displayName: "Sales Manager", role: "SM", asKey: "sm" },
  bo: { displayName: "Back Office", role: "BO", asKey: "bo" },
  pdi: { displayName: "PDI Officer", role: "PDI", asKey: "pdi" },
  ins: { displayName: "Insurance", role: "Insurance", asKey: "ins" },
  insurance: { displayName: "Insurance", role: "Insurance", asKey: "ins" },
  acc: { displayName: "Accounts", role: "Accounts", asKey: "acc" },
  accounts: { displayName: "Accounts", role: "Accounts", asKey: "acc" },
  fin: { displayName: "Finance Officer", role: "Finance", asKey: "fin" },
  finance: { displayName: "Finance Officer", role: "Finance", asKey: "fin" },
  cashier: { displayName: "Cashier", role: "Cashier", asKey: "cashier" },
  ax: { displayName: "Accessories", role: "Accessories", asKey: "accessories" },
  accs: { displayName: "Accessories", role: "Accessories", asKey: "accessories" },
  accessories: { displayName: "Accessories", role: "Accessories", asKey: "accessories" },
  sec: { displayName: "Security", role: "Security", asKey: "security" },
  security: { displayName: "Security", role: "Security", asKey: "security" },
  admin: { displayName: "Administrator", role: "Admin", asKey: "admin" },
};

const ROLE_TO_AS_KEY: Record<StaffRole, string> = {
  Admin: "admin",
  SO: "so",
  TL: "tl",
  SM: "sm",
  BO: "bo",
  PDI: "pdi",
  Insurance: "ins",
  Accounts: "acc",
  Finance: "fin",
  Cashier: "cashier",
  Accessories: "accessories",
  Security: "security",
};

function detectPage(pathname: string): WorkspacePage {
  if (pathname.startsWith("/cashier")) return "cashier";
  if (pathname.startsWith("/back-office")) return "back-office";
  if (pathname.startsWith("/pdi")) return "pdi";
  if (pathname.startsWith("/team-leader")) return "team-leader";
  if (pathname.startsWith("/sales-manager")) return "sales-manager";
  if (pathname.startsWith("/insurance")) return "insurance";
  if (pathname.startsWith("/accounts")) return "accounts";
  if (pathname.startsWith("/finance")) return "finance";
  if (pathname.startsWith("/accessories")) return "accessories";
  if (pathname.startsWith("/security")) return "security";
  if (pathname.startsWith("/staff")) return "staff";
  return "bookings";
}

function detectPathRole(pathname: string): string | null {
  if (pathname.startsWith("/cashier")) return "cashier";
  if (pathname.startsWith("/back-office")) return "bo";
  if (pathname.startsWith("/pdi")) return "pdi";
  if (pathname.startsWith("/team-leader")) return "tl";
  if (pathname.startsWith("/sales-manager")) return "sm";
  if (pathname.startsWith("/insurance")) return "ins";
  if (pathname.startsWith("/accounts")) return "acc";
  if (pathname.startsWith("/finance")) return "fin";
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
    const primaryRole = initialIdentity.roles[0] || "SO";
    const fallbackAsKey = ROLE_TO_AS_KEY[primaryRole] || "so";
    const demo = DEMO_IDENTITIES[fallbackAsKey] || DEMO_IDENTITIES.so;
    displayName = initialIdentity.displayName || demo.displayName;
    activeRoles = initialIdentity.roles.length ? initialIdentity.roles : [demo.role];
    activeAsKey = fallbackAsKey;
  }

  const canCreateBooking = activeRoles.includes("SO");
  const isCashier = activeRoles.includes("Cashier") || activeRoles.includes("Admin");
  const isBO = activeRoles.includes("BO") || activeRoles.includes("Admin");
  const isPDI = activeRoles.includes("PDI") || activeRoles.includes("Admin");
  const isTL = activeRoles.includes("TL") || activeRoles.includes("Admin");
  const isSM = activeRoles.includes("SM") || activeRoles.includes("Admin");
  const isInsurance = activeRoles.includes("Insurance") || activeRoles.includes("Admin");
  const isAccounts = activeRoles.includes("Accounts") || activeRoles.includes("Admin");
  const isFinance = activeRoles.includes("Finance") || activeRoles.includes("Admin");
  const isAccessories = activeRoles.includes("Accessories") || activeRoles.includes("Admin");
  const isSecurity = activeRoles.includes("Security") || activeRoles.includes("Admin");
  const isAdmin = activeRoles.includes("Admin");
  const hasDesks = isBO || isPDI || isInsurance || isAccounts || isFinance || isAccessories || isSecurity || isSM || isTL;

  const bookingLabel = activeRoles.includes("BO") ? "Back Office files" :
    activeRoles.includes("PDI") ? "PDI vehicles" :
    activeRoles.includes("Insurance") ? "Insurance files" :
    activeRoles.includes("Accounts") ? "Accounts files" :
    activeRoles.includes("Finance") ? "All branch files" :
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
    activeRoles.every(role => ["SO", "TL", "Cashier", "SM", "PDI", "Insurance", "BO", "Accounts", "Finance", "Accessories"].includes(role));
  const hasSidebar =
    !isFrontlineRole &&
    page !== "cashier" &&
    page !== "team-leader" &&
    page !== "sales-manager" &&
    page !== "pdi" &&
    page !== "insurance" &&
    page !== "back-office" &&
    page !== "accounts" &&
    page !== "finance" &&
    page !== "accessories" &&
    (isAdmin || hasDesks);

  if (!hasSidebar) {
    return (
      <div className={`${styles.topbarShell} ${fontClassName}`}>
        <header className={styles.topbarHeader}>
          <div className={styles.topbarInner}>
            <SidebarBrand
              brandHref={
                page === "cashier"
                  ? "/cashier?as=cashier"
                  : page === "team-leader"
                  ? "/team-leader?as=tl"
                  : page === "sales-manager"
                  ? "/sales-manager?as=sm"
                  : page === "pdi"
                  ? "/pdi?as=pdi"
                  : page === "insurance"
                  ? "/insurance?as=ins"
                  : page === "back-office"
                  ? "/back-office?as=bo"
                  : page === "accounts"
                  ? "/accounts?as=acc"
                  : page === "finance"
                  ? "/finance?as=fin"
                  : page === "accessories"
                  ? "/accessories?as=accessories"
                  : activeAsKey
                  ? `/bookings?as=${activeAsKey}`
                  : "/bookings"
              }
            />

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
          <DeliveryAlertPopup />
          <SectionNavigation />
        </main>
      </div>
    );
  }

  const brandHref = (page as string) === "team-leader"
    ? "/team-leader?as=tl"
    : (page as string) === "finance"
    ? `/finance${activeAsKey ? `?as=${activeAsKey}` : ""}`
    : page === "security"
    ? `/security${activeAsKey ? `?as=${activeAsKey}` : ""}`
    : isSM && !isBO && !isAdmin
    ? "/sales-manager?as=sm"
    : isTL && !isSM && !isBO && !isAdmin
    ? "/team-leader?as=tl"
    : isBO && !isSM && !isAdmin
    ? "/back-office?as=bo"
    : isPDI && !isAdmin
    ? "/pdi?as=pdi"
    : isInsurance && !isAdmin
    ? "/insurance?as=ins"
    : isAccounts && !isAdmin
    ? "/accounts?as=acc"
    : isFinance && !isAdmin
    ? "/finance?as=fin"
    : isAccessories && !isAdmin
    ? "/accessories?as=accessories"
    : isSecurity && !isAdmin
    ? "/security?as=security"
    : activeAsKey
    ? `/bookings?as=${activeAsKey}`
    : "/bookings";

  const sections: SidebarNavSection[] = [];

  const deskSidebars: Array<{
    enabled: boolean;
    rolePage: WorkspacePage;
    title: string;
    deskHref: string;
    filesHref: string;
    deskIcon: IconName;
    accentColor: string;
  }> = [
    { enabled: isTL, rolePage: "team-leader", title: "Team Leader", deskHref: "/team-leader?as=tl", filesHref: "/bookings?as=tl", deskIcon: "approval", accentColor: roles.TL.color },
    { enabled: isSM, rolePage: "sales-manager", title: "Sales Management", deskHref: "/sales-manager?as=sm", filesHref: "/bookings?as=sm", deskIcon: "car", accentColor: roles.SM.color },
    { enabled: isBO, rolePage: "back-office", title: "Back Office", deskHref: "/back-office?as=bo", filesHref: "/bookings?as=bo", deskIcon: "tools", accentColor: roles.BO.color },
    { enabled: isPDI, rolePage: "pdi", title: "PDI Inspection", deskHref: "/pdi?as=pdi", filesHref: "/pdi?as=pdi", deskIcon: "car", accentColor: roles.PDI.color },
    { enabled: isInsurance, rolePage: "insurance", title: "Insurance", deskHref: "/insurance?as=ins", filesHref: "/bookings?as=ins", deskIcon: "shield", accentColor: roles.Insurance.color },
    { enabled: isAccounts, rolePage: "accounts", title: "Accounts", deskHref: "/accounts?as=acc", filesHref: "/bookings?as=acc", deskIcon: "card", accentColor: roles.Accounts.color },
    { enabled: isFinance, rolePage: "finance", title: "Finance Control", deskHref: "/finance?as=fin", filesHref: "/bookings?as=fin", deskIcon: "wallet", accentColor: roles.Finance.color },
    { enabled: isAccessories, rolePage: "accessories", title: "Accessories", deskHref: "/accessories?as=accessories", filesHref: "/bookings?as=accessories", deskIcon: "tools", accentColor: roles.Accessories.color },
    { enabled: isSecurity, rolePage: "security", title: "Security", deskHref: "/security?as=security", filesHref: "/bookings?as=security", deskIcon: "shield", accentColor: roles.Security.color },
  ];

  const singleDesk = !isAdmin
    ? deskSidebars.find(d => d.enabled && page === d.rolePage) || deskSidebars.find(d => d.enabled)
    : undefined;

  if (singleDesk) {
    const items: SidebarNavItem[] = [
      { href: singleDesk.deskHref, label: "Desk", icon: singleDesk.deskIcon, active: page === singleDesk.rolePage, accentColor: singleDesk.accentColor },
    ];
    if (singleDesk.filesHref !== singleDesk.deskHref) {
      items.push({ href: singleDesk.filesHref, label: "Files", icon: "folder", active: page === "bookings", accentColor: "#D97706" });
    }
    sections.push({
      title: singleDesk.title,
      items,
    });
  } else {
    const bookingsHref = activeAsKey ? `/bookings?as=${activeAsKey}` : "/bookings";
    const fileItems: SidebarNavItem[] = [
      { href: bookingsHref, label: bookingLabel, icon: "folder", active: page === "bookings", accentColor: "#D97706" },
    ];
    if (canCreateBooking) {
      fileItems.push({ href: "/bookings/new", label: "New booking", icon: "document", accentColor: "#C81E2B" });
    }
    sections.push({ title: "Customer Files", items: fileItems });

    if (hasDesks) {
      const deskItems: SidebarNavItem[] = [];
      if (isTL) deskItems.push({ href: "/team-leader?as=tl", label: "TL desk", icon: "approval", active: (page as string) === "team-leader", accentColor: roles.TL.color });
      if (isSM) deskItems.push({ href: "/sales-manager?as=sm", label: "SM desk", icon: "car", active: (page as string) === "sales-manager", accentColor: roles.SM.color });
      if (isCashier) deskItems.push({ href: "/cashier", label: "Cashier desk", icon: "wallet", active: (page as string) === "cashier", accentColor: roles.Cashier.color });
      if (isBO) deskItems.push({ href: "/back-office?as=bo", label: "Back Office desk", icon: "tools", active: (page as string) === "back-office", accentColor: roles.BO.color });
      if (isPDI) deskItems.push({ href: "/pdi?as=pdi", label: "PDI desk", icon: "car", active: (page as string) === "pdi", accentColor: roles.PDI.color });
      if (isInsurance) deskItems.push({ href: "/insurance?as=ins", label: "Insurance desk", icon: "shield", active: (page as string) === "insurance", accentColor: roles.Insurance.color });
      if (isAccounts) deskItems.push({ href: "/accounts?as=acc", label: "Accounts desk", icon: "card", active: (page as string) === "accounts", accentColor: roles.Accounts.color });
      if (isFinance) deskItems.push({ href: "/finance?as=fin", label: "Finance desk", icon: "wallet", active: (page as string) === "finance", accentColor: roles.Finance.color });
      if (isAccessories) deskItems.push({ href: "/accessories?as=accessories", label: "Accessories desk", icon: "tools", active: (page as string) === "accessories", accentColor: roles.Accessories.color });
      if (isSecurity) deskItems.push({ href: "/security?as=security", label: "Security desk", icon: "shield", active: page === "security", accentColor: roles.Security.color });
      sections.push({ title: "Departmental Desks", items: deskItems });
    }

    if (isAdmin) {
      sections.push({
        title: "Administration",
        items: [
          { href: "/staff", label: "Staff access", icon: "users", active: page === "staff", accentColor: "#334155" },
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
    <div className={`${styles.shell} ${fontClassName}`} data-print-passthrough="true">
      <CollapsibleSidebar {...sidebarProps} />
      <div className={styles.main} data-print-passthrough="true">
        <div className={styles.mobileBar} data-no-print="true">
          <MobileNavigation>
            <SidebarNavContent {...sidebarProps} />
          </MobileNavigation>
          <Link href={brandHref} className={styles.mobileBrandWrap} aria-label="FilesDigi home">
            <Image src="/toyota-black.png" alt="Toyota" width={28} height={24} className={styles.mobileBrandLogo} />
            <span className={styles.mobileBrand}>Nippon Toyota</span>
          </Link>
        </div>
        <div className={styles.pageContent} data-print-passthrough="true">{children}</div>
        <DeliveryAlertPopup />
        <SectionNavigation />
      </div>
    </div>
  );
}
