/**
 * Central permission matrix. Deny by default: anything not listed is refused.
 * The server enforces this on every route; the client only uses it to hide buttons.
 */
export const ROLES = ["owner", "partner", "staff", "accountant", "advisor"] as const;
export type Role = (typeof ROLES)[number];

export const RESOURCES = ["tasks", "users", "invites", "audit", "health", "backups", "settings", "sessions", "parties", "interactions", "templates", "screenings", "compliance", "research", "catalog", "rates", "expenses", "ledger", "cash", "partners", "documents"] as const;
export type Resource = (typeof RESOURCES)[number];

export const ACTIONS = ["read", "create", "update", "delete"] as const;
export type Action = (typeof ACTIONS)[number];

type Matrix = Record<Role, Partial<Record<Resource, readonly Action[]>>>;

const ALL: readonly Action[] = ACTIONS;

export const MATRIX: Matrix = {
  owner: {
    tasks: ALL,
    users: ALL,
    invites: ALL,
    audit: ["read"],
    health: ["read"],
    backups: ["read", "create"],
    settings: ["read", "update"],
    sessions: ["read", "delete"],
    parties: ALL,
    interactions: ALL,
    templates: ["read", "update"],
    screenings: ["read", "create", "update"],
    compliance: ALL,
    research: ALL,
    catalog: ALL,
    rates: ALL,
    expenses: ALL,
    ledger: ALL,
    cash: ALL,
    partners: ALL,
    documents: ALL,
  },
  partner: {
    tasks: ALL,
    users: ["read"],
    health: ["read"],
    backups: ["read", "create"],
    settings: ["read"],
    sessions: ["read", "delete"],
    parties: ALL,
    interactions: ALL,
    templates: ["read", "update"],
    screenings: ["read", "create", "update"],
    compliance: ["read", "create", "update"],
    research: ALL,
    catalog: ALL,
    rates: ALL,
    expenses: ALL,
    ledger: ["read", "create"],
    cash: ["read", "create", "update"],
    partners: ["read", "create", "update"],
    documents: ["read", "create"],
  },
  staff: {
    tasks: ["read", "create", "update"],
    users: ["read"],
    sessions: ["read", "delete"],
    parties: ["read", "create", "update"],
    interactions: ["read", "create", "update"],
    templates: ["read"],
    screenings: ["read"],
    catalog: ["read", "create", "update"],
    rates: ["read", "create"],
    expenses: ["read", "create", "update"],
    cash: ["read"],
    documents: ["read", "create"],
  },
  accountant: {
    users: ["read"],
    sessions: ["read", "delete"],
    parties: ["read"],
    screenings: ["read"],
    catalog: ["read"],
    rates: ["read"],
    expenses: ["read"],
    ledger: ["read"],
    cash: ["read"],
    partners: ["read"],
    documents: ["read"],
  },
  // Advisors see only records explicitly shared with them (from Milestone 1). Nothing by default.
  advisor: {
    sessions: ["read", "delete"],
  },
};

export function can(role: Role | undefined | null, resource: Resource, action: Action): boolean {
  if (!role) return false;
  return MATRIX[role]?.[resource]?.includes(action) ?? false;
}

/** Owner only actions from the spec (overrides, period lock, user admin, demo data delete). */
export function isOwner(role: Role | undefined | null): boolean {
  return role === "owner";
}
