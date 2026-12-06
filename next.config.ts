import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfkit and exceljs use Node fs/path APIs that break when webpack bundles
  // them; load them from node_modules at runtime instead.
  serverExternalPackages: ["pdfkit", "exceljs"],
  // Chunk 9: enables forbidden() so the Historical import page can return
  // a real 403 for non-Chief-Admin roles (spec §18/§20 role boundary).
  experimental: { authInterrupts: true },
};

export default nextConfig;
