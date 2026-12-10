import type { Designation, SectionType } from "@prisma/client";
import { grantsCrossSectionRead } from "@/lib/auth/session";

// Sign-in "entrances" shown as buttons on the landing page. Each user maps to
// exactly one, and login is restricted to the matching entrance when chosen.
export type Entrance =
  | "lahore-lab"
  | "ryk-lab"
  | "management"
  | "client"
  | "vendor"
  | "outsource";

// Accounts that read every lab (see CROSS_SECTION_DESIGNATIONS in session.ts) may
// also come in through either lab's entrance, not only their own section's —
// otherwise the COO / OM / admin are refused at the very doors they supervise.
const LAB_ENTRANCES: Entrance[] = ["lahore-lab", "ryk-lab"];

/** Whether `designation` may sign in through `entrance`. */
export function canUseEntrance(
  designation: Designation,
  sectionType: SectionType | null | undefined,
  entrance: string,
): boolean {
  if (entranceOf(designation, sectionType) === entrance) return true;
  return (
    grantsCrossSectionRead(designation) &&
    LAB_ENTRANCES.includes(entrance as Entrance)
  );
}

export function entranceOf(
  designation: Designation,
  sectionType?: SectionType | null,
): Entrance | null {
  if (designation === "CLIENT") return "client";
  if (designation === "VENDOR") return "vendor";
  if (designation === "OUTSOURCE_LAB") return "outsource";
  switch (sectionType) {
    case "LAHORE_LAB":
      return "lahore-lab";
    case "RYK_LAB":
      return "ryk-lab";
    case "MANAGEMENT":
      return "management";
    default:
      return null;
  }
}

// The landing page each designation is sent to once authenticated. Kept in step
// with the same routing in auth.config.ts (authorized callback) and the app layout.
export function homePathFor(designation: Designation): string {
  if (designation === "CLIENT") return "/portal";
  if (designation === "VENDOR") return "/vendor";
  if (designation === "OUTSOURCE_LAB") return "/outsource";
  return "/app";
}

export const ENTRANCE_LABELS: Record<Entrance, string> = {
  "lahore-lab": "Lahore Lab",
  "ryk-lab": "RYK Lab",
  management: "Management",
  client: "Client",
  vendor: "Vendor",
  outsource: "Outsource Lab",
};
