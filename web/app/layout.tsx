import type { Metadata } from "next";
import "./globals.css";
import { ThemeProvider } from "@/components/labelvault/theme-provider";
import { PhantomSession } from "@/components/labelvault/phantom-session";
import { Toaster } from "@/components/ui/sonner";

export const metadata: Metadata = {
  title: "LabelVault — Human data labeling for AI on Solana",
  description:
    "Turn text into reviewed AI training data. Fund rewards in Solana escrow, collect independent votes on each answer, and export settled labels as JSONL.",
  icons: { icon: "/favicon.svg" },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
          <PhantomSession>{children}</PhantomSession>
          <Toaster position="bottom-right" />
        </ThemeProvider>
      </body>
    </html>
  );
}
