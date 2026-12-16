import type { Survey } from "@/contract/schemas";

/**
 * What still needs the installer before Submit, in screen order:
 * fields with an open flag, untouched low-confidence or empty fields,
 * then open flags not tied to a field (e.g. a missing photo).
 * The back end should compute the same rule for `openItems` on the list.
 */
export function openItems(survey: Pick<Survey, "template" | "fields" | "flags">) {
  const open = survey.flags.filter((f) => !f.resolved);
  const flagged = new Set(open.flatMap((f) => (f.fieldKey ? [f.fieldKey] : [])));
  const fields = survey.template.fields
    .map((d) => survey.fields.find((f) => f.key === d.key))
    .filter((f): f is NonNullable<typeof f> => !!f)
    .filter((f) => flagged.has(f.key) || (f.status === "ai" && (f.confidence === "low" || f.value === null)))
    .map((f) => f.key);
  // Conflicts (memo vs photo) first: they are the ones only the installer can settle
  const conflicts = new Set(open.filter((f) => f.kind === "conflict" && f.fieldKey).map((f) => f.fieldKey!));
  fields.sort((a, b) => Number(conflicts.has(b)) - Number(conflicts.has(a)));
  const looseFlags = open.filter((f) => !f.fieldKey).map((f) => f.id);
  return { fields, looseFlags, conflicts, count: fields.length + looseFlags.length };
}
