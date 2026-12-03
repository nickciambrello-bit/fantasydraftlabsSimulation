"""What every data source plug-in declares, and the registry of plug-ins.

Each source is one small module behind a fixed interface, so a licensed feed
can replace a free one later without touching the projection formulas:

  - StatsSource: weekly player stat lines (what happened)
  - RosterSource: who is on which team, depth charts, ages, draft capital
  - ScheduleSource: games, Vegas lines, head coaches
  - MarketSource: ADP / consensus (the market's view; used for blending and grading)

Every module also declares a SourceInfo with its terms, so the "can we show this
publicly / sell this?" question has one answer per source, in code.
See docs/projections/data-sources-and-going-public.md. Not legal advice.
"""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class SourceInfo:
    key: str
    name: str
    url: str
    provides: tuple[str, ...]
    # Terms, in plain words, as we understand them (check before relying on them).
    terms: str
    terms_url: str
    attribution: str
    # Our reading of the terms. "yes", "no" or "unclear".
    personal_use: str
    public_free_tool: str
    commercial: str
    # Can raw rows from this source appear on a public page? (Derived numbers are a separate question.)
    show_raw_publicly: bool
    swap_with: tuple[str, ...] = field(default_factory=tuple)


REGISTRY: dict[str, SourceInfo] = {}


def register(info: SourceInfo) -> SourceInfo:
    REGISTRY[info.key] = info
    return info


def describe_sources() -> list[dict]:
    """Every registered source and its terms, for docs and for the app's credits line."""
    from . import nflverse, sleeper, fantasypros  # noqa: F401  (registers them)

    return [vars(i) | {"provides": list(i.provides), "swap_with": list(i.swap_with)} for i in REGISTRY.values()]
