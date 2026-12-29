import { isAddress } from "@solana/kit";
import { z } from "zod";
import type { Dataset } from "./wallet-roles";
export const walletAddress = z.string().refine(isAddress);
const campaign = walletAddress;
const index = z.number().int().min(0).max(199);
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !v.includes("\0"));
export const actions = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }),
  z.object({
    action: z.literal("publish"),
    campaign,
    name: text(90),
    prompts: z.array(text(2000)).min(1).max(200),
  }),
  z.object({ action: z.literal("load"), campaign, index: index.optional() }),
  z.object({ action: z.literal("share"), campaign, target: walletAddress, revoke: z.boolean() }),
  z.object({
    action: z.literal("entry"),
    campaign,
    index,
    kind: z.enum(["answer", "review", "veto"]),
    text: text(8000),
  }),
]);
export type Action = z.infer<typeof actions>;
export type Remote = {
  dataset: Dataset;
  index: number;
  previews: string[];
  notes: string[];
  reviewers: string[];
};
