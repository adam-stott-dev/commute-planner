import "./globals.css";

export const metadata = { title: "Commute Planner", description: "Fastest way into work: park and ride or drive, with live traffic." };
export const viewport = { width: "device-width", initialScale: 1, themeColor: "#0f1720" };

export default function RootLayout({ children }) {
  return (
    <html lang="en-GB">
      <body><main>{children}</main></body>
    </html>
  );
}
