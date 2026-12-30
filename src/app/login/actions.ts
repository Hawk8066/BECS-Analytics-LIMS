"use server";

import { AuthError } from "next-auth";
import { signIn } from "@/auth";

export async function authenticate(
  _prev: string | undefined,
  formData: FormData,
): Promise<string | undefined> {
  const as = formData.get("as");
  // Where to land after sign-in. Only same-origin absolute paths are allowed
  // (guards against open redirects); anything else falls back to /app.
  const cb = formData.get("callbackUrl");
  const redirectTo =
    typeof cb === "string" && cb.startsWith("/") && !cb.startsWith("//")
      ? cb
      : "/app";
  try {
    await signIn("credentials", {
      email: formData.get("email"),
      password: formData.get("password"),
      as: typeof as === "string" ? as : "",
      redirectTo,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      // Lockout and rate limiting say so; everything else stays generic so the
      // form doesn't reveal which emails exist.
      const code = (error as AuthError & { code?: string }).code;
      if (code === "locked")
        return "Too many failed attempts. This account is locked for 15 minutes.";
      if (code === "rate_limited")
        return "Too many sign-in attempts from this network. Try again in 15 minutes.";
      // A wrong entrance also fails auth; hint at it when an entrance was chosen.
      return as
        ? "Invalid credentials, or you're using the wrong sign-in entrance for this account."
        : "Invalid email or password.";
    }
    // Re-throw redirect and other control-flow errors.
    throw error;
  }
  return undefined;
}
