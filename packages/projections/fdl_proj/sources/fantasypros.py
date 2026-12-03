"""FantasyPros: expert consensus rankings, projections and ADP. Placeholder only.

Not used today. FantasyPros data needs an API key from FantasyPros, and showing
it in a public or paid product needs a license agreement with them. If we ever
license it, implement `adp()` (same shape as sleeper.adp) and, optionally,
`consensus_projections()`; the blend step takes any MarketSource.
"""
from __future__ import annotations

from .base import SourceInfo, register

INFO = register(SourceInfo(
    key="fantasypros",
    name="FantasyPros API (not connected)",
    url="https://www.fantasypros.com/api-data/",
    provides=("expert consensus rankings", "consensus projections", "ADP across sites"),
    terms=("API key by request. Pricing page (Dec 2026): free key = non-production use; Premium ($8.99/mo, or included with HOF) = personal, non-commercial apps; "
           "Commercial = custom license with redistribution rights. Their API terms also forbid redistribution and using it to compete with FantasyPros."),
    terms_url="https://api.fantasypros.com/public/v2/terms-of-use",
    attribution="Rankings: FantasyPros",
    personal_use="yes (Premium key)",
    public_free_tool="no",
    commercial="no",
    show_raw_publicly=False,
))


def adp(season: int) -> dict[str, dict[str, float]]:
    raise NotImplementedError("FantasyPros is not connected. See docs/projections/data-sources-and-going-public.md")
