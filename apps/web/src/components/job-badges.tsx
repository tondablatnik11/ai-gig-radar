import {
  ANALYSIS_STATUS_LABELS,
  JOB_STATUS_LABELS,
  type AnalysisStatus,
  type JobStatus,
} from "@gig-radar/core/schemas";
import { Badge } from "@/components/ui/badge";

const STATUS_VARIANT: Record<JobStatus, "default" | "secondary" | "outline" | "destructive"> = {
  new: "default",
  contacted: "secondary",
  negotiating: "secondary",
  won: "default",
  lost: "destructive",
  archived: "outline",
};

export function JobStatusBadge({ status }: { status: string }) {
  const known = status in JOB_STATUS_LABELS ? (status as JobStatus) : null;
  return (
    <Badge variant={known ? STATUS_VARIANT[known] : "outline"}>
      {known ? JOB_STATUS_LABELS[known] : status}
    </Badge>
  );
}

export function AnalysisBadge({ status, score }: { status: string; score: number | null }) {
  if (score !== null) return <Badge variant="secondary">{score} / 100</Badge>;
  const label =
    status in ANALYSIS_STATUS_LABELS ? ANALYSIS_STATUS_LABELS[status as AnalysisStatus] : status;
  return <Badge variant="outline">{label}</Badge>;
}
