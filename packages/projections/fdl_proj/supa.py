"""Saves the Weekly Matchup Report's shared layer to Supabase (PostgREST), server side only.

Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (GitHub Actions secrets). Safe to run twice: for each row it reads
the newest saved version and writes a new version only when the content hash changed. Nothing is updated or deleted.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import urllib.parse
import urllib.request

from .report import VERSION, content_hash

# table -> (Supabase table, key columns taken from the row, extra columns copied out of the row)
TABLES = {
    "defense_ranks": ("weekly_defense_ranks", ("season", "week", "defense", "split", "scoring"), ("position", "rank", "rank_last5", "games")),
    "player_usage": ("weekly_player_usage", ("season", "week", "player_id"), ("position", "team")),
    "game_environment": ("weekly_game_environment", ("season", "week", "game_id"), ()),
    "report_notes": ("weekly_report_notes", ("season", "week", "section", "scoring"), ("template", "player_ids", "team_ids")),
}


def to_record(name: str, row: dict) -> dict:
    """The saved shape: key + extra columns, everything in `data`, plus hash and version info."""
    table, keys, extra = TABLES[name]
    rec = {k: row[k] for k in keys + extra}
    rec["data"] = {k: v for k, v in row.items() if k not in ("data_as_of",)}
    rec["content_hash"] = content_hash(row)
    rec["model_version"] = row.get("model_version", VERSION)
    rec["data_as_of"] = row.get("data_as_of")
    return rec


def plan_versions(name: str, records: list[dict], latest: dict[tuple, tuple[int, str]]) -> list[dict]:
    """Only rows whose content changed, each with the next version number. `latest[key] = (version, hash)`."""
    _, keys, _ = TABLES[name]
    out = []
    for r in records:
        k = tuple(str(r[c]) for c in keys)
        prev = latest.get(k)
        if prev and prev[1] == r["content_hash"]:
            continue
        out.append({**r, "version": (prev[0] + 1) if prev else 1})
    return out


class Store:
    def __init__(self, url: str, key: str, rest_url: str | None = None):
        # SUPABASE_REST_URL (optional) points straight at a PostgREST server, used by the local end-to-end test.
        self.base = (rest_url or url.rstrip("/") + "/rest/v1").rstrip("/")
        self.key = key

    @classmethod
    def from_env(cls) -> "Store":
        url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        if not url or not key:
            raise SystemExit("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set to save the report")
        return cls(url, key, os.environ.get("SUPABASE_REST_URL"))

    def _req(self, method: str, path: str, body=None, prefer: str | None = None):
        headers = {"apikey": self.key, "Authorization": f"Bearer {self.key}", "Content-Type": "application/json"}
        if prefer:
            headers["Prefer"] = prefer
        data = json.dumps(body, default=str).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=headers)
        with urllib.request.urlopen(req, timeout=60) as r:
            txt = r.read().decode()
            return json.loads(txt) if txt else None

    def latest(self, name: str, season: int, week: int) -> dict[tuple, tuple[int, str]]:
        table, keys, _ = TABLES[name]
        out, offset = {}, 0
        cols = ",".join(keys + ("version", "content_hash"))
        while True:
            q = urllib.parse.urlencode({"select": cols, "season": f"eq.{season}", "week": f"eq.{week}",
                                        "offset": offset, "limit": 1000})
            rows = self._req("GET", f"/{table}_latest?{q}") or []
            for r in rows:
                out[tuple(str(r[c]) for c in keys)] = (r["version"], r["content_hash"])
            if len(rows) < 1000:
                return out
            offset += 1000

    def save(self, name: str, rows: list[dict], season: int, week: int) -> int:
        table = TABLES[name][0]
        todo = plan_versions(name, [to_record(name, r) for r in rows], self.latest(name, season, week))
        for i in range(0, len(todo), 500):
            self._req("POST", f"/{table}", todo[i:i + 500], prefer="return=minimal")
        return len(todo)

    def start_run(self, job: str, season: int, weeks: list[int], model_version: str) -> int | None:
        r = self._req("POST", "/weekly_report_runs", {"job": job, "season": season, "weeks": weeks, "status": "running",
                                                      "model_version": model_version}, prefer="return=representation")
        return r[0]["id"] if r else None

    def finish_run(self, run_id: int | None, status: str, summary: dict) -> None:
        if run_id is None:
            return
        self._req("PATCH", f"/weekly_report_runs?id=eq.{run_id}",
                  {"status": status, "summary": summary, "finished_at": dt.datetime.now(dt.timezone.utc).isoformat()}, prefer="return=minimal")
