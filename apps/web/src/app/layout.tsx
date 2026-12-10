import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SupplyGrid",
  description:
    "Intelligent Inventory and Supply Chain Management Platform",
};

export default function RootLayout({
  children,
}: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full font-sans">
        {children}
      </body>
    </html>
  );
}
