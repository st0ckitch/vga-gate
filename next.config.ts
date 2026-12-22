import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const production = process.env.NODE_ENV === "production";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // the development badge is a second role="status" on the page and confuses the browser tests
  devIndicators: false,
  serverExternalPackages: ["pg", "exceljs", "pg-boss", "@react-pdf/renderer"],
  experimental: { serverActions: { bodySizeLimit: "25mb" } },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          // lot data stays inside: ask search engines to keep out even if a page were ever reachable
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          ...(production
            ? [
                { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
                // our own scripts and styles only, no framing, forms post only to us. Images may be data: (the QR code)
                { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'self'; object-src 'none'" },
              ]
            : []),
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
