import type { Metadata } from "next";
import "@fontsource/geist/400.css";
import "@fontsource/geist/500.css";
import "@fontsource/geist/600.css";
import "@fontsource/geist/700.css";
import "./globals.css";
export const metadata: Metadata = {
  title: "Snooker's Club Shadnagar",
  description: "Tables, customers and club accounts in one place.",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Snooker club" },
  icons: { icon: "/icon.svg" },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
