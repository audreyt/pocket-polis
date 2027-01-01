const DEFAULT_PREFIX = "https://polis.tw/";

/** Use only the deployment's public base URL, never the request's origin. */
export function reportQrUrlPrefix(value: string | undefined): string {
  const url = URL.parse(value?.trim() || DEFAULT_PREFIX);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username || url.password || /[?#]/.test(url.href)) {
    return DEFAULT_PREFIX;
  }

  const host = url.hostname.replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost") ||
      host.startsWith("127.") || host === "0.0.0.0" || host === "[::1]" || host === "[::]") {
    return DEFAULT_PREFIX;
  }

  const prefix = `${url.origin}${url.pathname.replace(/\/+$/, "")}/`;
  // The v10-M encoder fits 213 URL bytes; c/ or r/ plus the ID adds 12.
  return prefix.length <= 201 ? prefix : DEFAULT_PREFIX;
}
