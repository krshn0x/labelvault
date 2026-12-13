import type { Metadata } from "next";
import "./globals.css";
import { ThemeProvider } from "@/components/labelvault/theme-provider";
import { Toaster } from "@/components/ui/sonner";

export const metadata: Metadata = {
  title: "LabelVault — Escrowed Data Labelling on Solana",
  description:
    "Fund data labelling campaigns into Solana escrow, evaluate trainer answers with multi-reviewer consensus, and settle verified payouts on-chain.",
  icons: { icon: "/vault.svg" },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          {children}
          <Toaster position="bottom-right" />
        </ThemeProvider>
      </body>
    </html>
  );
}
