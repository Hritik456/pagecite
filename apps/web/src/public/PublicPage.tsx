import PageA from "../directions/a/PageA";
import PageB from "../directions/b/PageB";

/** Checkpoint only: ?direction=b shows direction B (default A). Removed once a direction is chosen. */
export function direction(): "a" | "b" {
  return new URLSearchParams(window.location.search).get("direction") === "b" ? "b" : "a";
}

export default function PublicPage({ demoKey }: { demoKey: string | null }) {
  return direction() === "b" ? <PageB demoKey={demoKey} /> : <PageA demoKey={demoKey} />;
}
