import Link from "next/link";
import { hanken } from "@/lib/fonts";
import type { ReactNode } from "react";
import type { requireStaff } from "@/modules/identity/session";
import { signOut } from "@/modules/identity/actions";
import { Icon } from "./icon";
import { MobileNavigation } from "./mobile-navigation";
import { SectionNavigation } from "./section-navigation";
import { roles } from "./roles";
import styles from "./workspace.module.css";

type Session = Awaited<ReturnType<typeof requireStaff>>;
export function WorkspaceShell({ profile, memberships, page, children }: Pick<Session, "profile" | "memberships"> & { page: "workspace" | "staff" | "bookings" | "cashier" | "back-office" | "insurance" | "accounts" | "accessories" | "security" | "sales-manager"; children: ReactNode }) {
  const canCreateBooking = memberships.some(m => m.role === "SO");
  const isCashier = memberships.some(m => m.role === "Cashier" || m.role === "Admin");
  const isBO = memberships.some(m => m.role === "BO" || m.role === "Admin");
  const isSM = memberships.some(m => m.role === "SM" || m.role === "Admin");
  const isInsurance = memberships.some(m => m.role === "Insurance" || m.role === "Admin");
  const isAccounts = memberships.some(m => m.role === "Accounts" || m.role === "Admin");
  const isAccessories = memberships.some(m => m.role === "Accessories" || m.role === "Admin");
  const isSecurity = memberships.some(m => m.role === "Security" || m.role === "Admin");
  const isAdmin = memberships.some(m => m.role === "Admin");
  const hasDesks = isBO || isInsurance || isAccounts || isAccessories || isSecurity || isSM;

  const bookingLabel = memberships.some(m => m.role === "BO") ? "Back Office files" :
    memberships.some(m => m.role === "Insurance") ? "Insurance files" :
    memberships.some(m => m.role === "Accounts") ? "Accounts files" :
    memberships.some(m => m.role === "Accessories") ? "Accessories files" :
    memberships.some(m => m.role === "Security") ? "Gate pass files" :
    memberships.some(m => m.role === "SM") ? "Branch bookings" :
    memberships.some(m => m.role === "TL") ? "Team bookings" : "My bookings";
  const assignedRoles = [...new Set(memberships.map(m => m.role))];
  const initials = profile.display_name.split(" ").slice(0, 2).map(word => word[0]).join("");

  // SO, TL, and Cashier accounts do not need a dedicated sidebar.
  // Cashier page also does not have a dedicated sidebar.
  const isFrontlineRole = memberships.every(m => ["SO", "TL", "Cashier"].includes(m.role)) && page !== "sales-manager" && page !== "back-office";
  const hasSidebar = !isFrontlineRole && page !== "cashier" && (isAdmin || hasDesks || page === "sales-manager" || page === "back-office");

  if (!hasSidebar) {
    return (
      <div className={`${styles.topbarShell} ${hanken.className}`}>
        <header className={styles.topbarHeader}>
          <div className={styles.topbarInner}>
            <Link href="/bookings" className={styles.brand} aria-label="FilesDigi home">
              <svg viewBox="0 0 54 38" fill="none" aria-hidden="true">
                <g stroke="currentColor" strokeWidth="2">
                  <ellipse cx="27" cy="19" rx="25" ry="16" />
                  <ellipse cx="27" cy="19" rx="9" ry="16" />
                  <ellipse cx="27" cy="12" rx="22" ry="8" />
                </g>
              </svg>
              <span>NIPPON <b>TOYOTA</b><small>FilesDigi</small></span>
            </Link>

            <div className={styles.topbarRight}>
              <div className={styles.topbarIdentity}>
                <span className={styles.avatar}>{initials}</span>
                <div className={styles.topbarIdentityText}>
                  <strong>{profile.display_name}</strong>
                  <small>{assignedRoles.map(role => roles[role]?.name || role).join(" · ")}</small>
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
    : "/bookings";

  const navigation = <>
    <Link href={brandHref} className={styles.brand} aria-label="FilesDigi home">
      <svg viewBox="0 0 54 38" fill="none" aria-hidden="true"><g stroke="currentColor" strokeWidth="2"><ellipse cx="27" cy="19" rx="25" ry="16" /><ellipse cx="27" cy="19" rx="9" ry="16" /><ellipse cx="27" cy="12" rx="22" ry="8" /></g></svg>
      <span>NIPPON <b>TOYOTA</b><small>FilesDigi</small></span>
    </Link>
    <nav aria-label="Workspace" className={styles.navigation}>
      {isSM && (page === "sales-manager" || (!isBO && !isAdmin)) ? (
        <>
          <p className={styles.navLabel}>Sales Management</p>
          <Link href="/sales-manager?as=sm" aria-current={page === "sales-manager" ? "page" : undefined}>
            <Icon name="car" />Desk
          </Link>
          <Link href="/bookings?as=sm" aria-current={page === "bookings" ? "page" : undefined}>
            <Icon name="folder" />Files
          </Link>
        </>
      ) : isBO && (page === "back-office" || (!isSM && !isAdmin)) ? (
        <>
          <p className={styles.navLabel}>Back Office</p>
          <Link href="/back-office?as=bo" aria-current={page === "back-office" ? "page" : undefined}>
            <Icon name="tools" />Desk
          </Link>
          <Link href="/bookings?as=bo" aria-current={page === "bookings" ? "page" : undefined}>
            <Icon name="folder" />Files
          </Link>
        </>
      ) : (
        <>
          <p className={styles.navLabel}>Customer Files</p>
          <Link href="/bookings" aria-current={page === "bookings" ? "page" : undefined}><Icon name="folder" />{bookingLabel}</Link>
          {canCreateBooking && <Link href="/bookings/new"><Icon name="document" />New booking</Link>}

          {hasDesks && (
            <>
              <p className={styles.navLabel}>Departmental Desks</p>
              {isSM && <Link href="/sales-manager?as=sm" aria-current={page === "sales-manager" ? "page" : undefined}><Icon name="car" />SM desk</Link>}
              {isCashier && <Link href="/cashier" aria-current={(page as string) === "cashier" ? "page" : undefined}><Icon name="wallet" />Cashier desk</Link>}
              {isBO && <Link href="/back-office" aria-current={page === "back-office" ? "page" : undefined}><Icon name="tools" />Back Office desk</Link>}
              {isInsurance && <Link href="/insurance" aria-current={page === "insurance" ? "page" : undefined}><Icon name="shield" />Insurance desk</Link>}
              {isAccounts && <Link href="/accounts" aria-current={page === "accounts" ? "page" : undefined}><Icon name="card" />Accounts desk</Link>}
              {isAccessories && <Link href="/accessories" aria-current={page === "accessories" ? "page" : undefined}><Icon name="tools" />Accessories desk</Link>}
              {isSecurity && <Link href="/security" aria-current={page === "security" ? "page" : undefined}><Icon name="shield" />Security desk</Link>}
            </>
          )}

          {isAdmin && (
            <>
              <p className={styles.navLabel}>Administration</p>
              <Link href="/staff" aria-current={page === "staff" ? "page" : undefined}><Icon name="users" />Staff access</Link>
            </>
          )}
        </>
      )}
    </nav>
    <div className={styles.sidebarBottom}>
      <div className={styles.identity}><span className={styles.avatar}>{initials}</span><span><strong>{profile.display_name}</strong><small>{assignedRoles.map(role => roles[role]?.name || role).join(" · ")}</small></span></div>
      <form action={signOut}><button className={styles.signOut}><Icon name="logout" />Sign out</button></form>
    </div>
  </>;
  return <div className={`${styles.shell} ${hanken.className}`}>
    <aside className={styles.sidebar}>{navigation}</aside>
    <div className={styles.main}>
      <div className={styles.mobileBar}>
        <MobileNavigation>{navigation}</MobileNavigation>
        <span className={styles.mobileBrand}>Nippon Toyota</span>
      </div>
      <div className={styles.pageContent}>{children}</div>
      <SectionNavigation />
    </div>
  </div>;
}
