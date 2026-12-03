interface AccessClaims {
  iss?: string;
  aud?: string[];
  exp?: number;
  nbf?: number;
  email?: string;
  sub?: string;
}

function decode(part: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

function readJson(part: string) {
  return JSON.parse(new TextDecoder().decode(decode(part)));
}

let cachedKeys: { issuer: string; until: number; keys: (JsonWebKey & { kid: string })[] } | undefined;

export async function verifyAccess(token: string, issuer: string, audience: string) {
  const [header, payload, signature, extra] = token.split(".");
  if (!header || !payload || !signature || extra !== undefined) return null;
  const { alg, kid } = readJson(header);
  const claims: AccessClaims = readJson(payload);
  const now = Date.now() / 1000;
  if (alg !== "RS256" || typeof kid !== "string" || claims.iss !== issuer ||
      !Array.isArray(claims.aud) || !claims.aud.includes(audience) ||
      typeof claims.exp !== "number" || claims.exp <= now || (claims.nbf ?? 0) > now ||
      !claims.sub || typeof claims.email !== "string" || !/^[a-z0-9.]+@gmail\.com$/i.test(claims.email)) {
    return null;
  }

  if (cachedKeys?.issuer !== issuer || cachedKeys.until <= now) {
    const response = await fetch(`${issuer}/cdn-cgi/access/certs`);
    if (!response.ok) throw new Error("Signing keys unavailable");
    const { keys } = await response.json();
    cachedKeys = { issuer, keys, until: now + 60 };
  }
  const jwk = cachedKeys.keys.find((key) => key.kid === kid);
  if (!jwk) return null;
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
  const verified = await crypto.subtle.verify(algorithm, key, decode(signature), new TextEncoder().encode(`${header}.${payload}`));
  return verified ? { email: claims.email.toLowerCase(), expiresAt: claims.exp * 1000 } : null;
}
