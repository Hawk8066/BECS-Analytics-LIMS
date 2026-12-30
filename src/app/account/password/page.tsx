import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/current-user";
import { homePathFor } from "@/lib/auth/entrance";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { signOutAction } from "@/app/app/actions";
import { BecsLogo } from "@/components/becs-logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { ChangePasswordForm } from "./change-password-form";

// Every account type (staff and the external portals) changes its password here.
// Outside /app on purpose, so the forced-change redirect can't loop.
export default async function ChangePasswordPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const forced = user.mustChangePassword;

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <BecsLogo size={44} className="mb-1" />
          <CardDescription>
            {forced
              ? "Your password was set by someone else. Choose your own before you continue."
              : "Change your password."}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <p className="text-xs text-muted-foreground">
            Signed in as <span className="font-medium text-foreground">{user.email}</span>. Use
            at least {MIN_PASSWORD_LENGTH} characters, with a letter and a number.
          </p>
          <ChangePasswordForm />
          <div className="flex items-center justify-between text-sm">
            {forced ? (
              <span />
            ) : (
              <Link
                href={homePathFor(user.designation)}
                className="text-muted-foreground hover:text-foreground hover:underline"
              >
                ← Back
              </Link>
            )}
            <form action={signOutAction}>
              <Button variant="outline" size="sm" type="submit">
                Sign out
              </Button>
            </form>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
