import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfkit and exceljs use Node fs/path APIs that break when webpack bundles
  // them; load them from node_modules at runtime instead.
  serverExternalPackages: ["pdfkit", "exceljs"],
};

export default nextConfig;
