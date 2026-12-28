// The words of the sheet, as types.
export const DOMAIN_NAMES = ["1. Preliminary Questions", "2. Administration", "3. Quality Gates", "4. Quality Profiles",
  "5. Projects", "6. Reporting (Leaders)", "7. AI Usage", "8. Advanced Security"] as const;
export type Domain = (typeof DOMAIN_NAMES)[number];

export const ANSWERS = ["Yes", "Partial", "No", "N/A"] as const;
export type Choice = (typeof ANSWERS)[number];
/** null = no answer. */
export type Answer = Choice | null;

/** A question number of the sheet, "3.5". */
export type Ref = `${number}.${number}`;
/** What a check found: the answer and the evidence for it. */
export type Finding = [Answer, string];
export type Findings = Record<Ref, Finding>;

export type Status = "scored" | "na" | "unanswered";
export type Source = "auto" | "heuristic" | "provided" | "override" | "not visible";
export type Rating = "Strong" | "Developing" | "Weak";

/** One block of answers.toml. Hand-written files may carry anything, so the answer is checked when it is read. */
export type Override = { answer?: unknown; notes?: unknown; text?: unknown; source?: unknown };
export type Overrides = Record<string, Override>;

export const isRef = (text: string): text is Ref => /^\d+\.\d+$/.test(text);
