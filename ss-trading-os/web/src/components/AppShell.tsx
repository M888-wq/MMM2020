import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "wouter";
import { useApp } from "../state/app.js";
import { can, type Role } from "../../../shared/permissions.js";
import { Icon, type IconName } from "./Icon.js";
import { SyncIndicator } from "./SyncIndicator.js";
import { CommandPalette } from "./CommandPalette.js";

export type NavGroup = "today" | "money" | "deals" | "system";
interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  group: NavGroup;
}
export const NAV_GROUPS: NavGroup[] = ["today", "money", "deals", "system"];

/** Every page in the menu, filtered by role. The phone bottom bar shows the first four plus "More". */
export function navItems(t: TFunction, role: Role | undefined): NavItem[] {
  const items: (NavItem & { show?: boolean })[] = [
    { group: "today", href: "/", label: t("nav.home"), icon: "home" },
    { group: "today", href: "/parties", label: t("nav.parties"), icon: "parties", show: can(role, "parties", "read") },
    { group: "today", href: "/visits", label: t("nav.visits"), icon: "visits", show: can(role, "interactions", "create") },
    { group: "today", href: "/tasks", label: t("nav.tasks"), icon: "tasks", show: can(role, "tasks", "read") },
    { group: "money", href: "/money", label: t("nav.money"), icon: "money", show: can(role, "expenses", "read") },
    { group: "money", href: "/prices", label: t("nav.prices"), icon: "prices", show: can(role, "catalog", "read") },
    { group: "money", href: "/rates", label: t("nav.rates"), icon: "rates", show: can(role, "rates", "read") },
    { group: "money", href: "/books", label: t("nav.books"), icon: "books", show: can(role, "ledger", "read") },
    { group: "money", href: "/partners", label: t("nav.partners"), icon: "partners", show: can(role, "partners", "read") },
    { group: "deals", href: "/pipeline/sales", label: t("nav.pipeline"), icon: "pipeline", show: can(role, "parties", "read") },
    { group: "deals", href: "/compliance", label: t("nav.compliance"), icon: "compliance", show: can(role, "screenings", "read") },
    { group: "deals", href: "/research", label: t("nav.research"), icon: "research", show: can(role, "research", "read") },
    { group: "deals", href: "/templates", label: t("nav.templates"), icon: "templates", show: can(role, "templates", "read") },
    { group: "system", href: "/health", label: t("nav.health"), icon: "health", show: can(role, "health", "read") },
    { group: "system", href: "/settings", label: t("nav.settings"), icon: "settings" },
    { group: "system", href: "/design", label: t("nav.design"), icon: "design" },
  ];
  return items.filter((i) => i.show !== false);
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [location] = useLocation();
  const { me, instance } = useApp();
  const items = navItems(t, me?.role);
  const mobile = [...items.slice(0, 4), { href: "/more", label: t("nav.more"), icon: "more" as const }];
  const current = (href: string) => {
    if (href === "/") return location === "/" ? "page" : undefined;
    const base = href.split("/").slice(0, 2).join("/");
    return location.startsWith(base) ? "page" : undefined;
  };

  return (
    <>
      <a className="skip-link" href="#main">
        {t("app.skipToContent")}
      </a>
      {instance && instance !== "live" && <div className="dev-banner">{t("app.instanceDev")}</div>}
      <div className="shell">
        <nav className="sidebar" aria-label={t("nav.menu")}>
          <Link href="/" className="brand sidebar-brand">
            <span className="brand-mark" aria-hidden>
              SS
            </span>
            <span>SS Trading</span>
          </Link>
          {NAV_GROUPS.map((g) => {
            const inGroup = items.filter((i) => i.group === g);
            if (inGroup.length === 0) return null;
            return (
              <div key={g} className={`nav-group nav-group-${g}`} role="group" aria-labelledby={`nav-g-${g}`}>
                <span className="nav-group-label" id={`nav-g-${g}`}>
                  {t(`nav.groups.${g}`)}
                </span>
                {inGroup.map((i) => (
                  <Link key={i.href} href={i.href} aria-current={current(i.href)} className="nav-link">
                    <span className="nav-tile" aria-hidden>
                      <Icon name={i.icon} />
                    </span>
                    <span className="nav-label">{i.label}</span>
                  </Link>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="panel-main">
          <header className="topbar">
            <Link href="/" className="brand" aria-label={t("app.name")}>
              <span className="brand-mark" aria-hidden>
                SS
              </span>
            </Link>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.dispatchEvent(new Event("sstos:palette"))} aria-label={t("palette.open")}>
              <Icon name="search" />
              <span className="muted kbd-hint" aria-hidden>
                {t("palette.open")}
              </span>
            </button>
            <span className="spacer" />
            <SyncIndicator />
          </header>
          <main id="main" className="main" tabIndex={-1}>
            {children}
          </main>
        </div>
      </div>
      <nav className="bottombar" aria-label={t("nav.menu")}>
        {mobile.map((i) => (
          <Link key={i.href} href={i.href} aria-current={current(i.href)}>
            <Icon name={i.icon} />
            <span>{i.label}</span>
          </Link>
        ))}
      </nav>
      <CommandPalette />
    </>
  );
}
