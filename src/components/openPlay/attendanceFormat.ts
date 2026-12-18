import type { SessionParticipantStatus } from "../../domain/types";

export const ATTENDANCE_LABEL: Record<SessionParticipantStatus, string> = {
  rostered: "Rostered",
  present: "Present",
  late: "Late",
  "sitting-out": "Sitting out",
  departed: "Departed",
  removed: "Removed",
};
