import "./globals.css";

export const metadata = { title: "Commute Planner", description: "Fastest way into work: park and ride or drive, with live traffic." };
export const viewport = { width: "device-width", initialScale: 1, themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f4f3ef" }, { media: "(prefers-color-scheme: dark)", color: "#121417" }] };

export default function RootLayout({ children }) {
  return (
    <html lang="en-GB">
      <body><main>{children}</main></body>
    </html>
  );
}
