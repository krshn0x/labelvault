import { SubmissionStatus } from "./generated";

export function visibleAnswer(answer: string | undefined, status: SubmissionStatus,
  role: { trainer: boolean; owner: boolean; canReview: boolean }) {
  if (!answer) return null;
  if (role.trainer || role.canReview || (role.owner && status === SubmissionStatus.Settled)) {
    return { text: answer, level: "full" as const };
  }
  if (role.owner && status === SubmissionStatus.Accepted) {
    const characters = Array.from(answer);
    const count = Math.min(180, Math.floor(characters.length / 3));
    return { text: count > 0 ? characters.slice(0, count).join("") + "…" : "…", level: "preview" as const };
  }
  return null;
}
