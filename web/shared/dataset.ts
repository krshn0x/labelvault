export const MAX_TASKS = 200;
export const MAX_PROMPT_LENGTH = 2_000;

export type Dataset = { format: "csv" | "jsonl"; text: string };
export type DatasetIssue = { line: number; message: string };

export class DatasetError extends Error {
  constructor(public issues: DatasetIssue[]) {
    super("Fix the dataset errors and try again");
  }
}

function* csvRecords(source: string) {
  let start = 0;
  let line = 1;
  let recordLine = 1;
  let fields: string[] = [];
  let field = "";
  let state: "unquoted" | "quoted" | "closed" = "unquoted";
  for (let offset = 0; offset <= source.length; offset++) {
    const character = source[offset];
    if (state === "quoted") {
      if (character === undefined) throw new DatasetError([{ line: recordLine, message: "Unclosed quoted field" }]);
      if (character === '"') {
        if (source[offset + 1] === '"') {
          field += '"';
          offset++;
        } else state = "closed";
      } else {
        if (character === "\n") line++;
        field += character;
      }
      continue;
    }
    if (character === "\n" || character === undefined) {
      if (source.slice(start, offset).trim()) yield { line: recordLine, fields: [...fields, field] };
      fields = [];
      field = "";
      state = "unquoted";
      start = offset + 1;
      recordLine = ++line;
    } else if (character === ",") {
      fields.push(field);
      field = "";
      state = "unquoted";
    } else if (state === "closed" || (character === '"' && field !== "")) {
      throw new DatasetError([{ line, message: "Unexpected character in a quoted CSV field" }]);
    } else if (character === '"') {
      state = "quoted";
    } else {
      field += character;
    }
  }
}

function* csvPrompts(source: string) {
  const records = csvRecords(source);
  const header = records.next().value;
  const columns = header?.fields.map(field => field.trim()) ?? [];
  const promptIndex = columns.indexOf("prompt");
  if (promptIndex < 0 || promptIndex !== columns.lastIndexOf("prompt")) {
    throw new DatasetError([{ line: header?.line ?? 1, message: "CSV needs exactly one prompt column" }]);
  }
  for (const record of records) {
    yield record.fields.length === columns.length
      ? { line: record.line, prompt: record.fields[promptIndex] }
      : { line: record.line, error: `Expected ${columns.length} columns` };
  }
}

function* jsonlPrompts(source: string) {
  for (const [index, value] of source.split("\n").entries()) {
    if (!value.trim()) continue;
    const line = index + 1;
    try {
      const record: unknown = JSON.parse(value);
      const prompt = record && typeof record === "object" && "prompt" in record ? record.prompt : undefined;
      yield { line, prompt };
    } catch {
      yield { line, error: "Invalid JSON" };
    }
  }
}

export function parseDataset(dataset: Dataset): string[] {
  const source = dataset.text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const rows = dataset.format === "csv" ? csvPrompts(source) : jsonlPrompts(source);
  const prompts: string[] = [];
  const issues: DatasetIssue[] = [];
  let count = 0;
  for (const row of rows) {
    if (++count > MAX_TASKS) {
      issues.push({ line: row.line, message: `A campaign can contain at most ${MAX_TASKS} tasks` });
      break;
    }
    const prompt = "prompt" in row && typeof row.prompt === "string" ? row.prompt.trim() : "";
    if (row.error) issues.push({ line: row.line, message: row.error });
    else if (!prompt) issues.push({ line: row.line, message: "A nonempty prompt is required" });
    else if (prompt.length > MAX_PROMPT_LENGTH) issues.push({ line: row.line, message: `Prompt exceeds ${MAX_PROMPT_LENGTH} characters` });
    else prompts.push(prompt);
  }
  if (!count) issues.push({ line: 1, message: "Add at least one task" });
  if (issues.length) throw new DatasetError(issues);
  return prompts;
}
