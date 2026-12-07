/**
 * Development-only seed accounts. These exist only in a local database created with `npm run db:seed`.
 * The shared password below is for local testing; never reuse it for a real account.
 */
export const SEED_PASSWORD = "Workspace-Dev-2026";

export const SEED_ACCOUNTS = [
  { key: "admin", email: "admin@proddock.test", fullName: "ProdDock Admin", title: "Super admin (sample account)", role: "super_admin" },
  { key: "ops", email: "meera@proddock.test", fullName: "Meera Iyer", title: "Research & outreach (sample account)", role: "operations" },
  { key: "ops2", email: "tom@proddock.test", fullName: "Tom Hale", title: "Researcher (sample account)", role: "operations" },
  { key: "reviewer", email: "client@example-tours.test", fullName: "Jordan", title: "Example Tours (sample account)", role: "client" },
  { key: "viewer", email: "viewer@example-tours.test", fullName: "Sam Ortiz", title: "Example Tours, read-only (sample account)", role: "client" },
] as const satisfies readonly { key: string; email: string; fullName: string; title: string; role: "super_admin" | "operations" | "client" }[];
