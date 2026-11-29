import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, askStream, documentUrl, type Citation } from "../api";
import { readSse } from "../sse";

export const ABSTAIN = "Not found in the documents.";

export type AskError = { status?: number; code?: string; message: string; requestId?: string };

export type AskState = {
  question: string;
  answer: string;
  citations: Citation[] | null;
  abstained: boolean;
  error: AskError | null;
  busy: boolean;
  done: boolean;
};

const EMPTY: AskState = {
  question: "",
  answer: "",
  citations: null,
  abstained: false,
  error: null,
  busy: false,
  done: false,
};

function toError(err: unknown): AskError {
  if (err instanceof ApiError) {
    return { status: err.status, code: err.code, message: err.message, requestId: err.requestId };
  }
  // fetch() rejects with a TypeError when the server cannot be reached.
  if (err instanceof TypeError) {
    return { message: "The server could not be reached. Check your connection and try again." };
  }
  return { message: err instanceof Error ? err.message : String(err) };
}

/** One question at a time over SSE. The stream is aborted on unmount, and a new question cannot start
 * while one is streaming, so tokens from two answers never mix. */
export function useAsk(tenantKey: string) {
  const [state, setState] = useState<AskState>(EMPTY);
  const busy = useRef(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const ask = useCallback(
    async (raw: string) => {
      const question = raw.trim();
      if (!question || busy.current || !tenantKey) return;
      busy.current = true;
      const ctrl = new AbortController();
      controller.current = ctrl;
      setState({ ...EMPTY, question, busy: true });
      try {
        const res = await askStream(tenantKey, question, ctrl.signal);
        const requestId = res.headers.get("X-Request-ID") ?? undefined;
        for await (const { event, data } of readSse(res)) {
          if (event === "token") {
            const text = (data as { text: string }).text;
            setState((s) => ({ ...s, answer: s.answer + text }));
          } else if (event === "citations") {
            const d = data as { citations: Citation[]; abstained: boolean };
            setState((s) => ({ ...s, citations: d.citations, abstained: d.abstained }));
          } else if (event === "error") {
            const d = data as { code?: string; message: string; request_id?: string };
            setState((s) => ({
              ...s,
              error: { code: d.code, message: d.message, requestId: d.request_id ?? requestId },
            }));
          }
        }
      } catch (err) {
        if (!ctrl.signal.aborted) setState((s) => ({ ...s, error: toError(err) }));
      } finally {
        busy.current = false;
        if (!ctrl.signal.aborted) setState((s) => ({ ...s, busy: false, done: true }));
      }
    },
    [tenantKey],
  );

  /** Open the cited PDF at its page in a new tab (opened synchronously, so popup blockers allow it). */
  const open = useCallback(
    async (c: Citation) => {
      const tab = window.open("about:blank", "_blank");
      try {
        const { url } = await documentUrl(tenantKey, c.document_id);
        if (tab) {
          tab.opener = null;
          tab.location.href = `${url}#page=${c.page}`;
        }
      } catch (err) {
        tab?.close();
        setState((s) => ({ ...s, error: toError(err) }));
      }
    },
    [tenantKey],
  );

  const abstained = state.abstained || state.answer.trim() === ABSTAIN;
  return { ...state, abstained, ask, open };
}

export type Asked = ReturnType<typeof useAsk>;

/** A short heading for an error. The API's own message is always shown under it. */
export function errorTitle(e: AskError): string {
  if (e.code === "DEMO_LIMIT_REACHED") return "The demo has used up today's questions";
  if (e.status === 429) return "Too many questions in a short time";
  if (e.status === 403) return "This key can't do that";
  if (e.status === 422) return "That question is too long";
  if (e.status === 502 || e.status === 503 || e.status === 504) return "The service is busy";
  if (e.status === undefined && e.code === undefined) return "No connection";
  return "The question couldn't be answered";
}

/** The status line read out by screen readers: one announcement per state, not one per token. */
export function statusText(a: Pick<AskState, "busy" | "done" | "error" | "citations"> & { abstained: boolean }): string {
  if (a.busy) return "Answering…";
  if (a.error) return "";
  if (!a.done) return "";
  if (a.abstained) return "Not found in the documents.";
  const n = a.citations?.length ?? 0;
  return `Answer ready, ${n} source${n === 1 ? "" : "s"}.`;
}

export function pages(c: { page: number; page_to: number }): string {
  return c.page === c.page_to ? `Page ${c.page}` : `Pages ${c.page}–${c.page_to}`;
}
