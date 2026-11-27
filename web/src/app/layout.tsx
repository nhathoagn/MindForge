import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Mindforge Personal",
  description: "Design knowledge base with a gated task workflow",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <nav>
            <div className="brand">Mindforge</div>
            <Link href="/">Overview</Link>
            <Link href="/documents">Documents</Link>
            <Link href="/tasks">Tasks</Link>
            <Link href="/screens">Screens</Link>
            <Link href="/map">System Map</Link>
            <Link href="/findings">Findings</Link>
            <Link href="/conflicts">Conflicts</Link>
            <Link href="/search">Search</Link>
          </nav>
          <main>{children}</main>
        </div>
      </body>
    </html>
  );
}
