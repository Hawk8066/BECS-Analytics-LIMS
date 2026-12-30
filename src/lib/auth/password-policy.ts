/**
 * Rules for a password a user chooses for themselves.
 *
 * Kept deliberately simple (length beats complexity): at least 10 characters,
 * at least one letter and one digit, not the email, and not one of the most
 * common passwords. The change-password action separately refuses reusing the
 * current password, which is what retires a temporary or shared one.
 */
export const MIN_PASSWORD_LENGTH = 10;

const COMMON_PASSWORDS = [
  "password",
  "password1",
  "password12",
  "password123",
  "1234567890",
  "qwerty1234",
  "qwertyuiop",
  "abcdef1234",
  "iloveyou12",
  "welcome123",
];

export function validateNewPassword(
  password: string,
  ctx: { email: string },
): string | null {
  if (password.length < MIN_PASSWORD_LENGTH)
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > 200) return "That password is too long.";
  const lower = password.toLowerCase();
  const local = ctx.email.split("@")[0].toLowerCase();
  if (lower === ctx.email.toLowerCase() || lower === local)
    return "Don't use your email address as your password.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password))
    return "Include at least one letter and one number.";
  if (COMMON_PASSWORDS.includes(lower))
    return "That password is too common. Choose a different one.";
  return null;
}
