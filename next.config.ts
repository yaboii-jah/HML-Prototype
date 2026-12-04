import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

const nextConfig: NextConfig = {
  devIndicators: false,
  experimental: {
    agentUpgrade: "security",
  },
  async redirects() {
    return [
      { source: "/stock-transfers/source/:id", destination: "/requests/:id/procurement?step=stock", permanent: false },
      { source: "/requests/:id/quotes/:quoteId", destination: "/requests/:id/procurement?step=review&quote=:quoteId", permanent: false },
      { source: "/requests/:id/quotes", destination: "/requests/:id/procurement?step=review", permanent: false },
      { source: "/requests/:id/purchasing", destination: "/requests/:id/procurement?step=compare", permanent: false },
    ];
  },
  outputFileTracingIncludes: {
    "/api/**/*": ["./src/server/document-assets/**/*"],
    "/.well-known/workflow/v1/flow": ["./src/server/document-assets/**/*"],
  },
};

export default withWorkflow(nextConfig);
