import { config } from "dotenv";
config({ path: ".env.local" });
config();
for (const k of ["DATABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"]) {
  if (!process.env[k]) throw new Error(`${k} must be set (see .env.example) to run the scenario tests against a local database.`);
}
const host = new URL(process.env.DATABASE_URL!).hostname;
if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
  throw new Error("Scenario tests create and delete data. They only run against a local database.");
}
