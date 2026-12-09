/**
 * Zero-dependency IP-free structured JSON logger for Cloudflare Workers Logs.
 *
 * Every emitted line is a single JSON object `{ ts, level, event, ... }`
 * passed to `console.info` / `console.warn` / `console.error` so Workers Logs
 * indexes fields cleanly while `observability.logs.invocation_logs` remains `false`.
 *
 * Sensitive keys (IPs, tokens, secrets, authorization headers, participant PIDs,
 * salts, raw stacks) are stripped recursively before serialization.
 */

export type LogLevel = "info" | "warn" | "error";

const MAX_DEPTH = 4;
const MAX_ARRAY_ITEMS = 20;
const MAX_OBJECT_KEYS = 30;
const MAX_STRING_LEN = 500;
const MAX_ERROR_NAME_LEN = 120;

const RESERVED_ENVELOPE_KEYS = new Set(["ts", "level", "event"]);

const SENSITIVE_KEY_EXACT = new Set([
  "ip",
  "clientip",
  "remoteip",
  "cfconnectingip",
  "xforwardedfor",
  "xrealip",
  "trueclientip",
  "ipaddress",
  "iphash",
  "token",
  "admintoken",
  "admintokenhash",
  "admissiontoken",
  "turnstiletoken",
  "bearertoken",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "authorization",
  "proxyauthorization",
  "cookie",
  "setcookie",
  "xpolisadmission",
  "xparticipantid",
  "secret",
  "admissionsecret",
  "turnstilesecret",
  "turnstilesecretkey",
  "apikey",
  "password",
  "passwd",
  "privatekey",
  "pid",
  "participantid",
  "dailysalt",
  "salt",
  "stack",
  "headers",
]);

const SENSITIVE_KEY_PATTERN =
  /(?:^ip$|clientip$|remoteip$|connectingip$|forwardedfor$|iphash$|token$|tokenhash$|secret$|secretkey$|password$|apikey$|authorization$|cookie$|^pid$|participantid$)/;

const INLINE_BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const INLINE_PARAM_SECRET_RE =
  /([?&#](?:token|adminToken|admissionToken|turnstileToken|pid|secret)=)[^&\s#]+/gi;

export function isSensitiveLogKey(key: string): boolean {
  const norm = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!norm) return false;
  return SENSITIVE_KEY_EXACT.has(norm) || SENSITIVE_KEY_PATTERN.test(norm);
}

function sanitizeString(value: string, maxLen = MAX_STRING_LEN): string {
  const redacted = value
    .replace(INLINE_BEARER_RE, "Bearer [redacted]")
    .replace(INLINE_PARAM_SECRET_RE, "$1[redacted]");
  if (redacted.length <= maxLen) return redacted;
  return `${redacted.slice(0, maxLen)}…`;
}

export function normalizeError(error: unknown): { errorName: string; errorMessage: string } {
  if (error instanceof Error) {
    return {
      errorName: sanitizeString(error.name || "Error", MAX_ERROR_NAME_LEN),
      errorMessage: sanitizeString(error.message || "", MAX_STRING_LEN),
    };
  }
  if (typeof error === "string") {
    return {
      errorName: "Error",
      errorMessage: sanitizeString(error, MAX_STRING_LEN),
    };
  }
  return {
    errorName: "UnknownError",
    errorMessage: sanitizeString(String(error), MAX_STRING_LEN),
  };
}

function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null) return null;
  const kind = typeof value;
  if (kind === "boolean") return value;
  if (kind === "number") return Number.isFinite(value) ? value : null;
  if (kind === "string") return sanitizeString(value as string);
  if (kind === "bigint") return (value as bigint).toString();
  if (kind === "undefined" || kind === "function" || kind === "symbol") return undefined;

  if (value instanceof Error) {
    return normalizeError(value);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (depth >= MAX_DEPTH) {
    return "[truncated]";
  }

  const obj = value as object;
  if (seen.has(obj)) return "[circular]";
  seen.add(obj);

  try {
    if (Array.isArray(value)) {
      const out: unknown[] = [];
      const limit = Math.min(value.length, MAX_ARRAY_ITEMS);
      for (let i = 0; i < limit; i++) {
        const sanitized = sanitizeValue(value[i], depth + 1, seen);
        out.push(sanitized === undefined ? null : sanitized);
      }
      return out;
    }

    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>);
    let kept = 0;
    for (const [k, v] of entries) {
      if (kept >= MAX_OBJECT_KEYS) break;
      if (isSensitiveLogKey(k)) continue;
      const sanitized = sanitizeValue(v, depth + 1, seen);
      if (sanitized === undefined) continue;
      out[k] = sanitized;
      kept++;
    }
    return out;
  } finally {
    seen.delete(obj);
  }
}

export function sanitizeLogFields(fields?: Record<string, unknown>): Record<string, unknown> {
  if (!fields) return {};
  const seen = new WeakSet<object>();
  seen.add(fields);
  const out: Record<string, unknown> = {};
  let kept = 0;
  for (const [key, value] of Object.entries(fields)) {
    if (kept >= MAX_OBJECT_KEYS) break;
    if (RESERVED_ENVELOPE_KEYS.has(key) || isSensitiveLogKey(key)) continue;
    const sanitized = sanitizeValue(value, 1, seen);
    if (sanitized === undefined) continue;
    out[key] = sanitized;
    kept++;
  }
  return out;
}

export function logEvent(
  level: LogLevel,
  event: string,
  fields?: Record<string, unknown>,
): void {
  try {
    const payload = {
      ts: new Date().toISOString(),
      level,
      event: sanitizeString(event, 120),
      ...sanitizeLogFields(fields),
    };
    const line = JSON.stringify(payload);
    if (level === "error") {
      console.error(line);
    } else if (level === "warn") {
      console.warn(line);
    } else {
      console.info(line);
    }
  } catch {
    // Logging must never throw into request/alarm/queue execution paths.
  }
}
