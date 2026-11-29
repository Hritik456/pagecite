import type { StageName, StageView } from "../api";

export const STAGES: StageName[] = ["parse", "chunk", "embed", "index"];

/** Status as a shape and a fill, always with text too (never colour alone). */
const LOOK: Record<StageView["status"], { box: string; label: string }> = {
  PENDING: { box: "border-2 border-dashed border-off-line bg-white", label: "waiting" },
  RUNNING: { box: "border-2 border-ultra bg-sky", label: "running" },
  RETRY_WAIT: { box: "border-2 border-ink bg-straw", label: "retrying" },
  SUCCEEDED: { box: "border-2 border-ink bg-sage", label: "done" },
  FAILED: { box: "border-2 border-signal bg-signal", label: "failed" },
  CANCELLED: { box: "border-2 border-off-line bg-mist", label: "cancelled" },
};

/** finishedAt - startedAt, both from the server: never the browser's clock (no skew). */
export function duration(s: Pick<StageView, "startedAt" | "finishedAt">): string | null {
  if (!s.startedAt || !s.finishedAt) return null;
  const ms = Date.parse(s.finishedAt) - Date.parse(s.startedAt);
  if (!Number.isFinite(ms) || ms < 0) return null;
  return ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`;
}

function detail(s: StageView | undefined): string {
  if (!s) return "waiting";
  if (s.status === "SUCCEEDED") return duration(s) ?? "done";
  if (s.status === "RETRY_WAIT") return `retry ${s.attempts}`;
  return LOOK[s.status].label;
}

/** parse → chunk → embed → index for the current version: a 4-segment track with timings. */
export function StageTrack({ stages }: { stages: StageView[] }) {
  const byName = new Map(stages.map((s) => [s.stage, s]));
  return (
    <ol className="grid grid-cols-4 gap-1.5">
      {STAGES.map((name) => {
        const s = byName.get(name);
        const status = s?.status ?? "PENDING";
        const title = s
          ? `${name}: ${LOOK[status].label}${s.attempts > 1 ? `, attempt ${s.attempts}` : ""}${s.lastError ? `. ${s.lastError}` : ""}`
          : `${name}: not started`;
        return (
          <li key={name} title={title} className="min-w-0">
            <span aria-hidden="true" className={`block h-2.5 ${LOOK[status].box}`} />
            <span className="mt-1 block truncate text-xs">
              <span className="font-semibold">{name}</span>{" "}
              <span className="tabular-nums text-muted">{detail(s)}</span>
            </span>
            <span className="sr-only">{s?.lastError ? `. ${s.lastError}` : ""}</span>
          </li>
        );
      })}
    </ol>
  );
}
