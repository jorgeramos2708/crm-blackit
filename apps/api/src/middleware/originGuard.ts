type HeaderValue = string | string[] | undefined;

interface OriginGuardInput {
  origin: HeaderValue;
  host?: HeaderValue;
  forwardedHost?: HeaderValue;
  forwardedProto?: HeaderValue;
  allowedOrigins: string | readonly string[];
}

function firstHeaderValue(value: HeaderValue): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return (raw || "").split(",")[0].trim();
}

/**
 * Permite el origen del propio despliegue aunque CORS_ORIGIN solo incluya
 * frontends externos. Un origen distinto sigue necesitando la allowlist.
 */
export function isAllowedOrigin({
  origin,
  host,
  forwardedHost,
  forwardedProto,
  allowedOrigins,
}: OriginGuardInput): boolean {
  const originValue = Array.isArray(origin)
    ? origin.length === 1
      ? origin[0]
      : ""
    : origin || "";
  if (!originValue) return false;
  const configuredValues =
    typeof allowedOrigins === "string"
      ? allowedOrigins.split(",")
      : allowedOrigins;
  const configured = configuredValues
    .map((value) => value.trim())
    .filter(Boolean);
  if (configured.includes(originValue)) return true;

  try {
    const parsed = new URL(originValue);
    if (!["http:", "https:"].includes(parsed.protocol)) return false;
    const requestHost = (
      firstHeaderValue(forwardedHost) || firstHeaderValue(host)
    ).toLowerCase();
    const requestProtocol = firstHeaderValue(forwardedProto) || "http";
    return Boolean(
      requestHost &&
      parsed.host.toLowerCase() === requestHost &&
      parsed.protocol === `${requestProtocol}:`,
    );
  } catch {
    return false;
  }
}
