"""Downloads FantasyPros' archived end-of-preseason ADP by host (ESPN, Yahoo, Sleeper, ...), 2019-2026.

  python research/benchmark/fetch_fp_adp.py OUT.csv

Half-PPR page carries Yahoo ADP; PPR page carries ESPN ADP (per FantasyPros). One row per player,
season and host. Raw numbers are for local research only: never commit the output.
Needs www.fantasypros.com reachable.
"""
import json, re, sys, time, urllib.request
import pandas as pd

PAGES = {"half": "https://www.fantasypros.com/nfl/adp/half-point-ppr-overall.php?year={y}",
         "ppr": "https://www.fantasypros.com/nfl/adp/ppr-overall.php?year={y}"}


def get(u):
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0 fdl-research"}), timeout=60) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(3 * (i + 1))
    raise err


def table(html):
    i = html.find('"table":{"fields"')
    dec = json.JSONDecoder()
    t, _ = dec.raw_decode(html, i + len('"table":'))
    return t


def main():
    out = []
    for y in range(2019, 2027):
        for page, url in PAGES.items():
            t = table(get(url.format(y=y)))
            src = {f["key"]: f["label"] for f in t["fields"] if f["key"].startswith("src_")}
            for r in t["rows"]:
                pos = re.sub(r"\d+$", "", r.get("pos") or "")
                for k, host in src.items():
                    v = r.get(k)
                    if v in (None, "", "-"):
                        continue
                    out.append({"season": y, "page": page, "host": host, "fp_id": r["id"], "name": r["player"]["name"],
                                "pos": pos, "adp": float(v)})
            print(y, page, list(src.values()), len(t["rows"]), file=sys.stderr, flush=True)
            time.sleep(1)
    pd.DataFrame(out).to_csv(sys.argv[1], index=False)


if __name__ == "__main__":
    main()
