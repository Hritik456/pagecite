// k6 stress for POST /api/ask with SSE (P5C), against the FAKE stack only (no OpenAI cost):
//   docker run --rm -i -e KEY=<tenant key> -e BASE=http://host.docker.internal:8000 grafana/k6 run - < load/k6_ask.js
// Two phases: 50 concurrent clients for 60 s, then a spike from 0 to 100 in 15 s, held 30 s.
// Rate limits must be off (the dev stack's default); a separate short run with limits on shows 429s.
import http from "k6/http";
import { check } from "k6";
import { Counter } from "k6/metrics";

const BASE = __ENV.BASE || "http://host.docker.internal:8000";
const status = new Counter("ask_status");

export const options = {
  scenarios: {
    steady: { executor: "constant-vus", vus: 50, duration: "60s" },
    spike: {
      executor: "ramping-vus", startTime: "65s", startVUs: 0,
      stages: [{ duration: "15s", target: 100 }, { duration: "30s", target: 100 }, { duration: "5s", target: 0 }],
    },
  },
  thresholds: { "http_req_failed{scenario:steady}": ["rate<0.01"] },
};

export default function () {
  const res = http.post(`${BASE}/api/ask`, JSON.stringify({ question: "How many days of annual leave do employees get?", stream: true }), {
    headers: { "Content-Type": "application/json", "X-Tenant-Key": __ENV.KEY, Accept: "text/event-stream" },
    timeout: "60s",
  });
  status.add(1, { code: String(res.status) });
  check(res, {
    "200": (r) => r.status === 200,
    "has citations event": (r) => (r.body || "").includes("event: citations"),
  });
}
