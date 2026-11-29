import { useEffect, useState, type DragEvent } from "react";
import { Answer, QuestionForm } from "../answer/Answer";
import { useAsk } from "../answer/useAsk";
import {
  ApiError,
  cancelBatch,
  completeDocument,
  createBatch,
  getBatch,
  mimeFor,
  putToStorage,
  replayDocument,
  REPLAYABLE,
  TERMINAL_BATCH_STATUSES,
  TERMINAL_DOCUMENT_STATUSES,
  type BatchResponse,
  type DocumentView,
  type FileSpec,
} from "../api";
import { sha256Hex } from "../sha256";
import { Link } from "../route";
import { SiteFooter, SiteHeader } from "../ui/Site";
import { PRIMARY, SECONDARY, SECONDARY_SM } from "../ui/tabs";
import DeadLetters from "./DeadLetters";
import { StageTrack } from "./Stages";

const KEY_STORAGE = "pagecite.tenantKey";
const PARALLEL_UPLOADS = 3;
const POLL_MS = 2000;
const ACCEPT = /\.(pdf|docx)$/i;

type Phase = "hashing" | "queued" | "uploading" | "completing" | "done" | "error";
type Row = { name: string; size: number; phase: Phase; documentId?: number; error?: string };
type Tab = "upload" | "ask" | "dlq";
const TABS: { id: Tab; label: string }[] = [
  { id: "upload", label: "Upload" },
  { id: "ask", label: "Ask" },
  { id: "dlq", label: "Dead letters" },
];

/** The console: a workspace key, uploads with live per-stage progress, Ask, and dead letters. */
export default function Console() {
  const [tenantKey, setTenantKey] = useState(() => localStorage.getItem(KEY_STORAGE) ?? "");
  const [tab, setTab] = useState<Tab>("upload");

  const saveKey = (value: string) => {
    setTenantKey(value);
    localStorage.setItem(KEY_STORAGE, value);
  };

  return (
    <div className="mx-auto max-w-[84rem] px-5 sm:px-8 lg:px-12">
      <SiteHeader>
        <Link href="/" className="underline-offset-4 hover:underline">
          Public page
        </Link>
      </SiteHeader>
      <main className="pt-4 sm:pt-8">
        <h1 className="text-[1.75rem] font-[780] leading-tight font-stretch-[125%] sm:text-[2.5rem]">Console</h1>
        <p className="mt-2 max-w-[60ch] text-muted">
          Upload PDF or DOCX files to your workspace, watch each stage process them, then ask questions. Every answer
          cites the document and page it comes from.
        </p>

        <label className="mt-6 block max-w-xl">
          <span className="text-sm font-bold">Tenant key (X-Tenant-Key)</span>
          <input
            type="password"
            value={tenantKey}
            onChange={(e) => saveKey(e.target.value)}
            placeholder="pc_..."
            autoComplete="off"
            className="mt-1 w-full border-2 border-ink px-3 py-2.5 text-base"
          />
        </label>

        <nav aria-label="Console" className="mt-8 flex gap-1.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-pressed={tab === t.id}
              className={`-mb-[2px] rounded-t-[3px] border-2 px-4 py-2 text-[0.9375rem] font-bold ${
                tab === t.id ? "border-ink border-b-white bg-white" : "border-mist bg-mist text-muted hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        {/* All panels stay mounted (hidden, not unmounted) so switching tabs keeps their state. */}
        <div className="border-2 border-ink p-4 sm:p-7">
          <div className={tab === "upload" ? "" : "hidden"}>
            <Uploads tenantKey={tenantKey} />
          </div>
          <div className={tab === "ask" ? "" : "hidden"}>
            <ConsoleAsk tenantKey={tenantKey} />
          </div>
          <div className={tab === "dlq" ? "" : "hidden"}>
            <DeadLetters tenantKey={tenantKey} active={tab === "dlq"} />
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function ConsoleAsk({ tenantKey }: { tenantKey: string }) {
  const asked = useAsk(tenantKey);
  const [question, setQuestion] = useState("");
  return (
    <div>
      <QuestionForm
        asked={asked}
        question={question}
        setQuestion={setQuestion}
        maxLength={1000}
        placeholder="Ask a question about your documents"
        id="console-question"
      />
      {!tenantKey && <p className="mt-2 text-sm text-muted">Enter your tenant key above first.</p>}
      {asked.question && (
        <div className="mt-6">
          <Answer asked={asked} />
        </div>
      )}
    </div>
  );
}

function Uploads({ tenantKey }: { tenantKey: string }) {
  const [files, setFiles] = useState<File[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [batch, setBatch] = useState<BatchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  const patchRow = (i: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((row, j) => (j === i ? { ...row, ...patch } : row)));

  async function upload() {
    setBusy(true);
    setError(null);
    setBatch(null);
    setRows(files.map((f) => ({ name: f.name, size: f.size, phase: "hashing" })));
    try {
      const specs: FileSpec[] = await Promise.all(
        files.map(async (f) => ({ name: f.name, size: f.size, sha256: await sha256Hex(f), mime: mimeFor(f) })),
      );

      // Quotas are checked here: if the batch is rejected, no file is uploaded.
      const created = await createBatch(tenantKey, specs);
      setRows((prev) => prev.map((row, i) => ({ ...row, phase: "queued", documentId: created.uploads[i].documentId })));

      await runPool(created.uploads.length, PARALLEL_UPLOADS, async (i) => {
        const up = created.uploads[i];
        try {
          patchRow(i, { phase: "uploading" });
          await putToStorage(up, files[i]);
          patchRow(i, { phase: "completing" });
          await completeDocument(tenantKey, up.documentId);
          patchRow(i, { phase: "done" });
        } catch (e) {
          patchRow(i, { phase: "error", error: describe(e) });
        }
      });

      setBatch(await getBatch(tenantKey, created.batchId));
    } catch (e) {
      setError(describe(e));
      setRows([]);
    } finally {
      setBusy(false);
    }
  }

  async function withBatch(action: (id: number) => Promise<unknown>) {
    if (!batch) return;
    try {
      await action(batch.batch.id);
      setBatch(await getBatch(tenantKey, batch.batch.id)); // a replay re-opens the batch: live polling resumes
    } catch (e) {
      setError(describe(e));
    }
  }

  // Live progress: poll every 2 s until the batch settles. By the time `batch` is set the uploads have
  // finished, so a document still CREATED is one whose upload failed: it will not move either.
  const batchId = batch?.batch.id;
  const settled =
    !batch ||
    TERMINAL_BATCH_STATUSES.has(batch.batch.status) ||
    batch.documents.every((d) => TERMINAL_DOCUMENT_STATUSES.has(d.status) || d.status === "CREATED");
  useEffect(() => {
    if (batchId === undefined || settled) return;
    const timer = setInterval(async () => {
      try {
        setBatch(await getBatch(tenantKey, batchId));
      } catch (e) {
        setError(describe(e));
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [batchId, settled, tenantKey]);

  const docById = new Map(batch?.documents.map((d) => [d.id, d]));

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const dropped = Array.from(e.dataTransfer.files).filter((f) => ACCEPT.test(f.name));
    if (dropped.length) setFiles(dropped);
  };

  return (
    <div className="space-y-6">
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        data-dragging={dragging}
        className="block cursor-pointer border-2 border-dashed border-ink px-5 py-8 text-center has-[:focus-visible]:outline-[2.5px] has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ultra data-[dragging=true]:border-solid data-[dragging=true]:border-ultra data-[dragging=true]:bg-sky"
      >
        <span className="block font-bold">Drop PDF or DOCX files here, or choose files</span>
        <span className="mt-1 block text-sm text-muted">
          Files go straight to storage; parsing happens in the background.
        </span>
        <input
          type="file"
          multiple
          accept=".pdf,.docx,application/pdf"
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          className="sr-only"
        />
      </label>

      {files.length > 0 && (
        <ul className="space-y-1 text-sm">
          {files.map((f, i) => (
            <li key={i} className="flex justify-between gap-4">
              <span className="wrap-anywhere">{f.name}</span>
              <span className="shrink-0 tabular-nums text-muted">{formatBytes(f.size)}</span>
            </li>
          ))}
        </ul>
      )}

      <button type="button" onClick={upload} disabled={busy || !tenantKey || files.length === 0} className={PRIMARY}>
        {busy ? "Uploading…" : `Upload ${files.length || ""} file${files.length === 1 ? "" : "s"}`}
      </button>

      {error && (
        <div role="alert" className="border-l-4 border-signal py-2 pl-4 text-[0.9375rem]">
          {error}
        </div>
      )}

      {rows.length > 0 && (
        <section aria-labelledby="batch-title" className="border-t-2 border-ink pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="batch-title" className="text-[1.0625rem] font-bold">
              {batch ? `Batch ${batch.batch.id}: ${batch.batch.status.toLowerCase()}` : "Batch"}
              {batch && (
                <span className="ml-2 text-sm font-normal text-muted">
                  {batch.batch.succeeded} of {batch.batch.total} indexed
                  {batch.batch.failed > 0 && `, ${batch.batch.failed} failed`}
                </span>
              )}
            </h2>
            {batch &&
              (settled ? (
                <button type="button" onClick={() => withBatch(async () => undefined)} className={`${SECONDARY} text-sm`}>
                  Refresh
                </button>
              ) : (
                <span className="flex items-center gap-3 text-sm">
                  <span className="flex items-center gap-2 text-muted">
                    <span aria-hidden="true" className="size-2.5 border-2 border-ultra bg-sky" /> Live, every 2 s
                  </span>
                  <button type="button" onClick={() => withBatch((id) => cancelBatch(tenantKey, id))} className={`${SECONDARY} text-sm`}>
                    Cancel batch
                  </button>
                </span>
              ))}
          </div>

          <ul className="mt-4 divide-y-2 divide-mist">
            {rows.map((row, i) => {
              const doc = row.documentId !== undefined ? docById.get(row.documentId) : undefined;
              return (
                <li
                  key={i}
                  className="grid gap-x-6 gap-y-2 py-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,2fr)_minmax(9rem,auto)] md:items-center"
                >
                  <div className="min-w-0">
                    <p className="wrap-anywhere font-semibold leading-snug">{row.name}</p>
                    <p className="text-sm text-muted">
                      <span className="tabular-nums">{formatBytes(row.size)}</span>, upload {row.phase}
                    </p>
                    {row.error && <p className="text-sm text-signal">{row.error}</p>}
                  </div>
                  <div>{doc ? <StageTrack stages={doc.stages ?? []} /> : <span className="text-sm text-muted">Not started</span>}</div>
                  <DocStatus doc={doc} onReplay={(id) => withBatch(() => replayDocument(tenantKey, id))} />
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function DocStatus({ doc, onReplay }: { doc?: DocumentView; onReplay: (id: number) => void }) {
  if (!doc) return <span className="text-sm text-muted">Waiting</span>;
  return (
    <div className="flex items-center gap-2 md:justify-end">
      <span className="text-sm font-bold">{doc.status}</span>
      {doc.processingVersion > 1 && <span className="text-xs text-muted">v{doc.processingVersion}</span>}
      {REPLAYABLE.has(doc.status) && (
        <button type="button" onClick={() => onReplay(doc.id)} className={SECONDARY_SM}>
          Replay
        </button>
      )}
    </div>
  );
}

/** Run task(0..n-1) with at most `limit` running at once. */
async function runPool(n: number, limit: number, task: (i: number) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < n) await task(next++);
  };
  await Promise.all(Array.from({ length: Math.min(limit, n) }, worker));
}

function describe(e: unknown): string {
  if (e instanceof ApiError) return `${e.message} (${e.code})`;
  return e instanceof Error ? e.message : String(e);
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
