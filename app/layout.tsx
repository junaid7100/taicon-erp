import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TAICON ERP — Control Center",
  description: "Multi-company ERP for TAICON, BTIC and Island (local rebuild).",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
