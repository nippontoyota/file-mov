"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import Image from "next/image";
import { motion, AnimatePresence, MotionConfig } from "framer-motion";
import { signOut } from "@/modules/identity/actions";
import { Icon, type IconName } from "./icon";
import styles from "./workspace.module.css";

export interface SidebarNavItem {
  href: string;
  label: string;
  icon: IconName;
  active?: boolean;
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

const SPRING = {
  type: "spring" as const,
  stiffness: 380,
  damping: 34,
  mass: 0.8,
};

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
      aria-label="FilesDigi home"
      title={collapsed ? "Nippon Toyota · FilesDigi" : undefined}
    >
      <span className={styles.brandLogoWrap}>
        <Image
          src="/toyota-black.png"
          alt="Toyota"
          width={38}
          height={32}
          priority
          className={styles.brandLogo}
        />
      </span>
      <motion.span
        className={styles.brandText}
        initial={false}
        animate={{
          opacity: collapsed ? 0 : 1,
          width: collapsed ? 0 : "auto",
          x: collapsed ? -6 : 0,
        }}
        transition={SPRING}
      >
        NIPPON <b>TOYOTA</b>
        <small>FilesDigi</small>
      </motion.span>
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
  pillLayoutId = "sidebarActivePill",
}: SidebarProps & { collapsed?: boolean; pillLayoutId?: string }) {
  return (
    <>
      <SidebarBrand brandHref={brandHref} collapsed={collapsed} />

      <nav aria-label="Workspace" className={styles.navigation}>
        {sections.map((section) => (
          <div key={section.title} className={styles.navSection}>
            <div className={styles.navLabelWrap}>
              <AnimatePresence mode="wait" initial={false}>
                {collapsed ? (
                  <motion.span
                    key="divider"
                    className={styles.navDivider}
                    aria-hidden="true"
                    initial={{ opacity: 0, scaleX: 0.4 }}
                    animate={{ opacity: 1, scaleX: 1 }}
                    exit={{ opacity: 0, scaleX: 0.4 }}
                    transition={{ duration: 0.15 }}
                  />
                ) : (
                  <motion.p
                    key="label"
                    className={styles.navLabel}
                    initial={{ opacity: 0, x: -4 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -4 }}
                    transition={{ duration: 0.15 }}
                  >
                    {section.title}
                  </motion.p>
                )}
              </AnimatePresence>
            </div>

            {section.items.map((item) => (
              <Link
                key={`${section.title}-${item.href}`}
                href={item.href}
                aria-current={item.active ? "page" : undefined}
                title={collapsed ? item.label : undefined}
                className={styles.navLink}
              >
                {item.active && (
                  <motion.span
                    layoutId={pillLayoutId}
                    className={styles.activePill}
                    transition={SPRING}
                  />
                )}
                <span className={styles.navIcon}>
                  <Icon name={item.icon} />
                </span>
                <motion.span
                  className={styles.navText}
                  initial={false}
                  animate={{
                    opacity: collapsed ? 0 : 1,
                    width: collapsed ? 0 : "auto",
                    x: collapsed ? -4 : 0,
                  }}
                  transition={SPRING}
                >
                  {item.label}
                </motion.span>
              </Link>
            ))}
          </div>
        ))}
      </nav>

      <div className={styles.sidebarBottom}>
        <div
          className={styles.identity}
          title={collapsed ? `${displayName} (${rolesLabel})` : undefined}
        >
          <span
            className={styles.avatar}
            style={avatarColor ? { backgroundColor: avatarColor } : undefined}
          >
            {initials}
          </span>
          <motion.span
            className={styles.identityText}
            initial={false}
            animate={{
              opacity: collapsed ? 0 : 1,
              width: collapsed ? 0 : "auto",
              x: collapsed ? -4 : 0,
            }}
            transition={SPRING}
          >
            <strong>{displayName}</strong>
            <small>{rolesLabel}</small>
          </motion.span>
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
            <motion.span
              className={styles.navText}
              initial={false}
              animate={{
                opacity: collapsed ? 0 : 1,
                width: collapsed ? 0 : "auto",
                x: collapsed ? -4 : 0,
              }}
              transition={SPRING}
            >
              Sign out
            </motion.span>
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
    <MotionConfig reducedMotion="user">
      <motion.aside
        className={styles.sidebar}
        initial={false}
        animate={{ width: collapsed ? 72 : 260 }}
        transition={SPRING}
      >
        <motion.button
          type="button"
          onClick={toggleCollapsed}
          className={styles.collapseButton}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          whileHover={{ scale: 1.06 }}
          whileTap={{ scale: 0.94 }}
        >
          <motion.span
            initial={false}
            animate={{ rotate: collapsed ? 0 : 180 }}
            transition={SPRING}
            style={{ display: "grid", placeItems: "center" }}
          >
            <Icon name="chevron" />
          </motion.span>
        </motion.button>

        <div className={styles.sidebarInner}>
          <SidebarNavContent {...props} collapsed={collapsed} />
        </div>
      </motion.aside>
    </MotionConfig>
  );
}
