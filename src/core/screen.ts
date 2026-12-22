import type { ModerationScores } from "../ai-moderation-translate";
import type { BendList, BendMaybe } from "./host";
import kernel, { type Evidence, type Span } from "./screen.generated.mjs";

type Answers = Record<string, unknown> | null;

export function readUnitScore(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : null;
}

function thousandths(value: unknown, round: (x: number) => number): BendMaybe<number> {
  const n = readUnitScore(value);
  return n === null ? { $: "None" } : { $: "Some", value: round(n * 1000) };
}

function noul(answer: unknown): BendMaybe<number> {
  const value = answer && typeof answer === "object" && "noul" in answer ? answer.noul : null;
  return thousandths(value, Math.round);
}

function decimal(score: BendMaybe<number>): number | null {
  return score.$ === "Some" ? score.value / 1000 : null;
}

export function readScores(answers: Answers) {
  const civil = noul(answers?.safe_civil);
  const privacy = noul(answers?.no_pii_or_promo);
  const topic = noul(answers?.on_topic);
  const clarity = noul(answers?.clear_votable_claim);
  const duplicate = noul(answers?.semantic_duplicate);
  const lang = answers?.lang;
  const confidence = thousandths(
    lang && typeof lang === "object" && "confidence" in lang ? lang.confidence : null,
    Math.round,
  );
  const scores: ModerationScores = {
    safeCivil: decimal(civil),
    noPiiOrPromo: decimal(privacy),
    onTopic: decimal(topic),
    clearClaim: decimal(clarity),
    semanticDup: decimal(duplicate),
    langConfidence: decimal(confidence),
  };
  return {
    scores,
    collected: kernel.collect(civil, privacy, topic, clarity, duplicate),
    confident: kernel.language(confidence),
  };
}

function readSpan(raw: unknown): Span {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const value = "value" in obj ? obj.value : undefined;
  const text: BendMaybe<boolean> = value === null || typeof value === "string"
    ? { $: "Some", value: Boolean(value?.trim()) }
    : { $: "None" };
  // At .6 and .15 the product is integral; the preceding doubles give
  // 599.9999999999999 and 149.99999999999997. Flooring preserves both comparisons.
  return kernel.span(
    text,
    thousandths("confidence" in obj ? obj.confidence : null, Math.floor),
    thousandths("p_null" in obj ? obj.p_null : null, Math.floor),
  );
}

export function readSpans(answers: Answers): Evidence {
  return kernel.evidence(readSpan(answers?.pii_or_contact_span), readSpan(answers?.promo_or_injection_span));
}

const codes = {
  Passed: "moderation_passed",
  Civility: "moderation_unsafe",
  Contact: "moderation_pii_or_promo",
  Duplicate: "duplicate_statement",
  OffTopic: "moderation_off_topic",
  Unclear: "moderation_unclear_claim",
  Unavailable: "moderation_unavailable",
  Borderline: "moderation_borderline",
  Budget: "moderation_budget_exhausted",
} as const;
const actions = { Approve: "approve", Reject: "reject", Pending: "pending" } as const;

export function outcome(
  auto: boolean,
  evidence: { readonly collected: ReturnType<typeof kernel.collect>; readonly spans: Evidence },
  exhausted: boolean,
) {
  const result = kernel.metered(exhausted, kernel.screen(evidence.collected, evidence.spans));
  return {
    decision: actions[kernel.decision(auto, result).$],
    code: codes[result.$ === "Stopped" ? result.reason.$ : result.$],
  };
}

export function order<T extends string>(plan: BendList<{ readonly $: T }>): T[] {
  const labels: T[] = [];
  for (let node = plan; node.$ === "Con"; node = node.tail) labels.push(node.head.$);
  return labels;
}

export function gatewayModels(primary: string, backup: string, synthesisLang?: string): string[] {
  const gateway = (name: string) => Boolean(name) && !name.startsWith("@cf/");
  const models = { Primary: primary, Backup: backup };
  const plan = kernel.gateways(
    gateway(primary), gateway(backup), primary === backup, primary.startsWith("meta/muse-"), synthesisLang === "am",
  );
  return order(plan).map((key) => models[key]);
}
