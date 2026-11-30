const IDEMPOTENT_METHODS = new Set(["get", "head", "options"]);

export function getRateLimitRetry(error) {
  const { config, response } = error || {};
  if (
    !config ||
    config._rateLimitRetry ||
    response?.status !== 429 ||
    !IDEMPOTENT_METHODS.has(String(config.method || "get").toLowerCase())
  ) {
    return null;
  }
  const headers = response.headers || {};
  const seconds = Number(
    headers["retry-after"] ?? headers["x-ratelimit-reset"] ?? 1,
  );
  const base = Number.isFinite(seconds) ? Math.max(1, seconds) : 1;
  return Math.min(base * 1000, 15000) + Math.floor(Math.random() * 250);
}
