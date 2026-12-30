import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/**
 * Content Security Policy. Everything the app loads is its own: fonts are
 * self-hosted by next/font, QR codes are data: URLs, files come through
 * /api/files, and storage is reached server-side only. Next's inline bootstrap
 * scripts and style attributes need 'unsafe-inline'; dev mode also needs
 * 'unsafe-eval' for fast refresh. Tightening to nonces is a later step.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  // Two years, subdomains included. Only takes effect over HTTPS.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  // argon2 is a native module and must not be bundled by the server compiler.
  serverExternalPackages: ["argon2"],
  // Don't advertise the framework in every response.
  poweredByHeader: false,
  experimental: {
    // Excel imports post the workbook through a server action; the 1 MB default
    // rejects real-world register files.
    serverActions: { bodySizeLimit: "15mb" },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
