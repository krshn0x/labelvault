import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LabelVault",
  description: "Fund, review, and settle data labelling campaigns on Solana devnet.",
  icons: { icon: "/vault.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
