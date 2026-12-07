import { z } from "zod";

/** The password policy, matching the Supabase Auth settings (12+ characters, lower, upper, digit). */
export const passwordRule = z
  .string()
  .min(12, "Use at least 12 characters.")
  .regex(/[a-z]/, "Include a lower-case letter.")
  .regex(/[A-Z]/, "Include an upper-case letter.")
  .regex(/[0-9]/, "Include a number.");
