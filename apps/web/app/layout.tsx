import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import Pwa from "./pwa";
import "./globals.css";

export const metadata: Metadata = {
  title: "Wayfare",
  description: "Local-first trip planner: itinerary, budget, weather and a trip health score in one place.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Wayfare", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#0f766e",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Pwa />
        {children}
      </body>
    </html>
  );
}
