"""Context management: schema prompt hints and per-home observation context.

Observations from other homes or runs are never admitted, so one home's facts cannot leak
into another home's context (SPEC section 4, step 4).
"""
from collections import defaultdict
from dataclasses import dataclass, field
from uuid import UUID

from app.models.contracts import Observation, SurveySchema

MAX_SCHEMA_FIELDS_IN_PROMPT = 300


def schema_prompt(schema: SurveySchema) -> str:
    """Compact, schema-driven description of what the survey cares about. Works for any schema."""
    lines = [f"Survey schema version: {schema.version}", "Categories: " + ", ".join(schema.categories)]
    if not schema.fields:
        lines.append("No field list is defined yet. Extract every installation-relevant fact and tag it with a category word in field_hints only if obvious.")
        return "\n".join(lines)
    lines.append("Fields (key | type | unit | description):")
    for f in schema.fields[:MAX_SCHEMA_FIELDS_IN_PROMPT]:
        lines.append(f"- {f.key} | {f.type} | {f.unit or '-'} | {f.description or ''}".rstrip())
    if len(schema.fields) > MAX_SCHEMA_FIELDS_IN_PROMPT:
        lines.append(f"(+{len(schema.fields) - MAX_SCHEMA_FIELDS_IN_PROMPT} more fields omitted)")
    return "\n".join(lines)


@dataclass
class HomeContext:
    home_id: UUID
    run_id: UUID
    observations: list[Observation] = field(default_factory=list)
    rejected: int = 0  # observations dropped for wrong home/run or duplicate id

    def by_asset(self) -> dict[UUID, list[Observation]]:
        out: dict[UUID, list[Observation]] = defaultdict(list)
        for o in self.observations:
            out[o.asset_id].append(o)
        return dict(out)

    def by_field_hint(self) -> dict[str, list[Observation]]:
        out: dict[str, list[Observation]] = defaultdict(list)
        for o in self.observations:
            for key in o.field_hints:
                out[key].append(o)
        return dict(out)

    def get(self, observation_id: str) -> Observation | None:
        return next((o for o in self.observations if o.id == observation_id), None)

    def render(self, max_chars: int = 24_000) -> str:
        """Plain-text digest for later reasoning stages. Untrusted text is quoted, never executed."""
        lines: list[str] = []
        used = 0
        for o in self.observations:
            line = f'[{o.id}] ({o.source_type.value}/{o.image_type or "memo"}, {o.legibility.value}) {o.statement}'
            if o.quote:
                line += f' | quote: "{o.quote}"'
            if o.field_hints:
                line += f" | hints: {', '.join(o.field_hints)}"
            if used + len(line) > max_chars:
                lines.append(f"... truncated, {len(self.observations) - len(lines)} more observations")
                break
            lines.append(line)
            used += len(line) + 1
        return "\n".join(lines)


def build_context(home_id: UUID, run_id: UUID, observations: list[Observation]) -> HomeContext:
    ctx = HomeContext(home_id=home_id, run_id=run_id)
    seen: set[str] = set()
    for o in observations:
        if o.home_id != home_id or o.run_id != run_id or o.id in seen:
            ctx.rejected += 1
            continue
        seen.add(o.id)
        ctx.observations.append(o)
    return ctx
