"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import Link from "next/link";
import Image from "next/image";
import { signOut } from "@/modules/identity/actions";
import { Icon, type IconName } from "./icon";
import styles from "./workspace.module.css";

export interface SidebarNavItem {
  href: string;
  label: string;
  icon: IconName;
  active?: boolean;
  accentColor?: string;
}

export interface SidebarNavSection {
  title: string;
  items: SidebarNavItem[];
}

export interface SidebarProps {
  brandHref: string;
  sections: SidebarNavSection[];
  displayName: string;
  initials: string;
  avatarColor?: string;
  rolesLabel: string;
}

const STORAGE_KEY = "filesdigi.sidebar.collapsed";
const TOGGLE_EVENT = "filesdigi-sidebar-toggle";

function subscribeSidebar(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(TOGGLE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(TOGGLE_EVENT, callback);
  };
}

function getCollapsedSnapshot(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function getServerSnapshot(): boolean {
  return false;
}

export function SidebarBrand({
  brandHref,
  collapsed = false,
}: {
  brandHref: string;
  collapsed?: boolean;
}) {
  return (
    <Link
      href={brandHref}
      className={styles.brand}
      data-collapsed={collapsed ? "true" : "false"}
      aria-label="FilesDigi home"
      title={collapsed ? "Nippon Toyota" : undefined}
    >
      <span className={styles.brandLogoWrap}>
        <Image
          src="/toyota-black.png"
          alt="Toyota"
          width={32}
          height={26}
          priority
          className={styles.brandLogo}
        />
      </span>
      <span className={styles.brandText}>
        NIPPON <b>TOYOTA</b>
        <small>FilesDigi</small>
      </span>
    </Link>
  );
}

export function SidebarNavContent({
  brandHref,
  sections,
  displayName,
  initials,
  avatarColor,
  rolesLabel,
  collapsed = false,
  onToggleCollapse,
}: SidebarProps & { collapsed?: boolean; onToggleCollapse?: () => void }) {
  const navRef = useRef<HTMLElement | null>(null);
  const serverActiveHref =
    sections.flatMap((section) => section.items).find((item) => item.active)?.href ?? null;
  const [prevServerHref, setPrevServerHref] = useState(serverActiveHref);
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  if (prevServerHref !== serverActiveHref) {
    setPrevServerHref(serverActiveHref);
    setPendingHref(null);
  }

  const effectiveActiveHref = pendingHref ?? serverActiveHref;
  const [pill, setPill] = useState<{
    top: number;
    height: number;
    accent: string;
    ready: boolean;
  }>({
    top: 0,
    height: 40,
    accent: avatarColor || "#2563eb",
    ready: false,
  });

  useLayoutEffect(() => {
    const navEl = navRef.current;
    if (!navEl) return;
    const activeEl = navEl.querySelector<HTMLElement>('[data-nav-active="true"]');
    if (!activeEl) {
      setPill((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      return;
    }
    const accent =
      activeEl.style.getPropertyValue("--item-accent").trim() || avatarColor || "#2563eb";
    setPill({
      top: activeEl.offsetTop,
      height: activeEl.offsetHeight,
      accent,
      ready: true,
    });
  }, [effectiveActiveHref, collapsed, avatarColor, sections]);

  return (
    <>
      <div className={styles.brandRow}>
        <SidebarBrand brandHref={brandHref} collapsed={collapsed} />
        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className={styles.collapseButton}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            <span className={styles.collapseChevron}>
              <Icon name="chevron" />
            </span>
          </button>
        )}
      </div>

      <nav
        ref={navRef}
        aria-label="Workspace"
        className={styles.navigation}
        data-pill-ready={pill.ready ? "true" : "false"}
      >
        <span
          className={styles.navActivePill}
          aria-hidden="true"
          style={
            {
              transform: `translateY(${pill.top}px)`,
              height: `${pill.height}px`,
              opacity: pill.ready ? 1 : 0,
              "--pill-accent": pill.accent,
            } as CSSProperties
          }
        />

        {sections.map((section) => (
          <div key={section.title} className={styles.navSection}>
            <div className={styles.navLabelWrap}>
              <span className={styles.navDivider} aria-hidden="true" />
              <p className={styles.navLabel}>{section.title}</p>
            </div>

            {section.items.map((item) => {
              const accent = item.accentColor || avatarColor || "#2563eb";
              const isSelected = effectiveActiveHref === item.href;
              return (
                <Link
                  key={`${section.title}-${item.href}`}
                  href={item.href}
                  prefetch={true}
                  aria-current={item.active ? "page" : undefined}
                  data-nav-active={isSelected ? "true" : undefined}
                  title={collapsed ? item.label : undefined}
                  className={styles.navLink}
                  style={{ "--item-accent": accent } as CSSProperties}
                  onClick={(e) => {
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                      setPendingHref(item.href);
                    }
                  }}
                >
                  <span className={styles.navIcon}>
                    <Icon name={item.icon} />
                  </span>
                  <span className={styles.navText}>{item.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className={styles.sidebarBottom}>
        <div
          className={styles.identity}
          title={collapsed ? `${displayName} · ${rolesLabel}` : undefined}
        >
          <span
            className={styles.avatar}
            style={avatarColor ? { backgroundColor: avatarColor } : undefined}
          >
            {initials}
          </span>
          <span className={styles.identityText}>
            <strong>{displayName}</strong>
            <small>{rolesLabel}</small>
          </span>
        </div>

        <form action={signOut}>
          <button
            className={styles.signOut}
            type="submit"
            title={collapsed ? "Sign out" : undefined}
            aria-label="Sign out"
          >
            <span className={styles.navIcon}>
              <Icon name="logout" />
            </span>
            <span className={styles.navText}>Sign out</span>
          </button>
        </form>
      </div>
    </>
  );
}

export function CollapsibleSidebar(props: SidebarProps) {
  const collapsed = useSyncExternalStore(
    subscribeSidebar,
    getCollapsedSnapshot,
    getServerSnapshot
  );

  function toggleCollapsed() {
    try {
      const next = !getCollapsedSnapshot();
      window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      window.dispatchEvent(new Event(TOGGLE_EVENT));
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }

  return (
    <aside
      className={styles.sidebar}
      data-collapsed={collapsed ? "true" : "false"}
    >
      <div className={styles.sidebarInner}>
        <SidebarNavContent
          {...props}
          collapsed={collapsed}
          onToggleCollapse={toggleCollapsed}
        />
      </div>
    </aside>
  );
}
