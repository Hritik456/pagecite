import { useCallback, useEffect, useState } from "react";
import { ApiError, listDeadLetters, replayDocument, type DeadLetter } from "../api";
import { SECONDARY } from "../ui/tabs";

const KIND_LABEL: Record<DeadLetter["kind"], string> = {
  exhausted: "retries exhausted",
  permanent: "permanent error",
  attempt_limit: "attempt limit",
};

/** Open dead letters (final failures) with a Replay button: reprocess as a new version. */
export default function DeadLetters({ tenantKey, active }: { tenantKey: string; active: boolean }) {
  const [items, setItems] = useState<DeadLetter[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!tenantKey) return;
    try {
      setItems((await listDeadLetters(tenantKey)).deadLetters);
    } catch (e) {
      setMessage(e instanceof ApiError ? `${e.message} (${e.code})` : String(e));
    }
  }, [tenantKey]);

  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  async function replay(item: DeadLetter) {
    setBusy(item.documentId);
    setMessage(null);
    try {
      const res = await replayDocument(tenantKey, item.documentId);
      setMessage(`${item.filename}: replaying as version ${res.document.processingVersion}.`);
      await load();
    } catch (e) {
      setMessage(e instanceof ApiError ? `${e.message} (${e.code})` : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="dlq-title">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 id="dlq-title" className="text-[1.0625rem] font-bold">
            Dead letters
          </h2>
          <p className="text-sm text-muted">Stages that failed for good. Replay reprocesses the document as a new version.</p>
        </div>
        <button type="button" onClick={load} className={`${SECONDARY} text-sm`}>
          Refresh
        </button>
      </div>
      {message && (
        <p role="status" className="mt-4 border-l-4 border-ultra py-1 pl-3 text-sm">
          {message}
        </p>
      )}
      {items.length === 0 ? (
        <p className="mt-6 border-t-2 border-dashed border-off-line pt-5 text-[0.9375rem] text-muted">No open failures.</p>
      ) : (
        <ul className="mt-5 space-y-3">
          {items.map((item) => (
            <li key={item.id} className="grid gap-3 border-2 border-ink p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
              <div className="min-w-0">
                <p className="wrap-anywhere font-bold">{item.filename}</p>
                <p className="text-sm text-muted">
                  Document {item.documentId}, version {item.version}, stage <span className="font-semibold text-ink">{item.stage}</span>
                </p>
                <p className="mt-2 text-sm">
                  <span className="mr-2 inline-block border-2 border-signal px-1.5 text-xs font-bold text-signal">
                    {KIND_LABEL[item.kind]}
                  </span>
                  <span className="wrap-anywhere">{item.error}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => replay(item)}
                disabled={busy !== null}
                className={`${SECONDARY} text-sm`}
              >
                {busy === item.documentId ? "Replaying…" : "Replay"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
