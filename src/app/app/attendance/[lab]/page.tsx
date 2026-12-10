import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { staffOnly } from "@/lib/db/scope";
import { canApproveLeave } from "@/lib/auth/perms";
import { resolveFacility } from "@/lib/facilities";
import { formatDate, formatTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const LOG_DAYS = 14;

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function hm(d?: Date | null): string {
  return d ? formatTime(d) : "—";
}

/**
 * One lab's attendance register, at /app/attendance/<slug>. Each lab keeps its
 * own roll: staff check in on /app/attendance as before, and the people who
 * approve leave for that lab (plus the COO / admin, who read both) see who is
 * in, who is on leave and who has not checked in.
 */
export default async function LabAttendancePage({
  params,
}: {
  params: Promise<{ lab: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.status !== "ACTIVE") redirect("/app/onboarding");
  if (!canApproveLeave(user.designation)) notFound();

  const { lab } = await params;
  const facility = await resolveFacility(lab, user);
  if (!facility) notFound();

  const today = startOfToday();
  const since = new Date(today);
  since.setDate(since.getDate() - (LOG_DAYS - 1));

  const [staff, todays, onLeave, log] = await Promise.all([
    prisma.user.findMany({
      where: { ...staffOnly, facilityId: facility.id, status: "ACTIVE" },
      select: { id: true, email: true, designation: true, profile: { select: { fullName: true } } },
      orderBy: { email: "asc" },
    }),
    prisma.attendance.findMany({
      where: { facilityId: facility.id, date: today },
    }),
    prisma.leaveApplication.findMany({
      where: {
        facilityId: facility.id,
        status: "APPROVED",
        fromDate: { lte: today },
        toDate: { gte: today },
      },
      select: { userId: true },
    }),
    prisma.attendance.findMany({
      where: { facilityId: facility.id, date: { gte: since } },
      include: { user: { select: { email: true, profile: { select: { fullName: true } } } } },
      orderBy: [{ date: "desc" }, { checkIn: "asc" }],
    }),
  ]);

  const byUser = new Map(todays.map((a) => [a.userId, a]));
  const leaveIds = new Set(onLeave.map((l) => l.userId));
  const name = (u: { email: string; profile: { fullName: string } | null }) =>
    u.profile?.fullName ?? u.email;

  const present = staff.filter((s) => byUser.get(s.id)?.checkIn).length;

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">
          Attendance — {facility.route.name}
        </h1>
        <p className="text-sm text-muted-foreground">
          {formatDate(today)} · {present} of {staff.length} checked in ·{" "}
          {leaveIds.size} on approved leave
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Today</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Designation</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>In</TableHead>
                <TableHead>Out</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {staff.map((s) => {
                const a = byUser.get(s.id);
                const status = leaveIds.has(s.id)
                  ? "On leave"
                  : a?.checkIn
                    ? a.checkOut
                      ? "Completed"
                      : "In"
                    : "Not checked in";
                return (
                  <TableRow key={s.id}>
                    <TableCell>{name(s)}</TableCell>
                    <TableCell>{s.designation}</TableCell>
                    <TableCell>
                      <Badge variant={status === "Not checked in" ? "outline" : "default"}>
                        {status}
                      </Badge>
                    </TableCell>
                    <TableCell>{hm(a?.checkIn)}</TableCell>
                    <TableCell>{hm(a?.checkOut)}</TableCell>
                  </TableRow>
                );
              })}
              {staff.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-muted-foreground">
                    No active staff at this lab.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Last {LOG_DAYS} days</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>In</TableHead>
                <TableHead>Out</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {log.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>{formatDate(a.date)}</TableCell>
                  <TableCell>{name(a.user)}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{a.status}</Badge>
                  </TableCell>
                  <TableCell>{hm(a.checkIn)}</TableCell>
                  <TableCell>{hm(a.checkOut)}</TableCell>
                </TableRow>
              ))}
              {log.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-muted-foreground">
                    No attendance recorded in this period.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
