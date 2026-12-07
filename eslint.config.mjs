import next from "eslint-config-next";

const config = [
  ...next,
  { ignores: [".next/**", "node_modules/**", "supabase/**", "next-env.d.ts"] },
];
export default config;
