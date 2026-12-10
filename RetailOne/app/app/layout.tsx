import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "RetailOne — Find what your store has",
  description: "Ask about products, prices, availability, and where to find them.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        {children}
      </body>
    </html>
  );
}
