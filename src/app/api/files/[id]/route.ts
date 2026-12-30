import type { NextRequest } from "next/server";
import type { Attachment } from "@prisma/client";
import { prisma } from "@/lib/db";
import { loadFile } from "@/lib/storage";
import { getSessionUser } from "@/lib/auth/current-user";
import type { SessionUser } from "@/lib/auth/session";
import {
  canApproveProfile,
  canEvaluateCompetence,
  isPortalUser,
} from "@/lib/auth/perms";

export const runtime = "nodejs";

/**
 * May `user` read this attachment? Being signed in is not enough: these are
 * personnel documents (degrees, transcripts) and lab records, so access follows
 * what the record belongs to.
 *
 * - Portal accounts (client / vendor / outsource lab) never read staff files.
 * - Education documents: the person themselves, cross-section readers
 *   (admin / COO / OM), or someone who approves profiles or evaluates competence
 *   in the same facility.
 * - Material documents: staff who can read that material's facility.
 * - Avatars and anything else: any active staff member — avatars are shown on
 *   staff pages, and the remaining owner types are lab records linked from
 *   pages that already scope their own data.
 */
async function canRead(user: SessionUser, att: Attachment): Promise<boolean> {
  if (user.status !== "ACTIVE" || isPortalUser(user.designation)) return false;
  if (att.uploadedById === user.id) return true;

  switch (att.ownerType) {
    case "EducationEntry": {
      const entry = await prisma.educationEntry.findUnique({
        where: { id: att.ownerId },
        select: { profile: { select: { userId: true, user: { select: { facilityId: true } } } } },
      });
      if (!entry) return false;
      const owner = entry.profile;
      if (owner.userId === user.id || user.canReadCrossSection) return true;
      return (
        owner.user.facilityId === user.facilityId &&
        (canApproveProfile(user.designation) || canEvaluateCompetence(user.designation))
      );
    }
    case "MaterialItem": {
      if (user.canReadCrossSection) return true;
      const item = await prisma.materialItem.findUnique({
        where: { id: att.ownerId },
        select: { facilityId: true },
      });
      return item?.facilityId === user.facilityId;
    }
    default:
      return true;
  }
}

// Auth-gated file serving for attachments (raw-data photos, certificates, etc.).
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { id } = await params;
  const att = await prisma.attachment.findUnique({ where: { id } });
  // Same answer for "missing" and "not yours", so ids can't be probed.
  if (!att || !(await canRead(user, att)))
    return new Response("Not found", { status: 404 });

  const buf = await loadFile(att.storageKey);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": att.contentType,
      // Quote-safe filename; nosniff stops a mislabelled upload being run as HTML.
      "Content-Disposition": `inline; filename="${att.fileName.replace(/["\\\r\n]/g, "_")}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=300",
    },
  });
}
