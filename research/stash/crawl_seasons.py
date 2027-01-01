"""Re-use the start/sit crawler for any season (research only; see docs/backtests/stash-score.md).

  python3 research/stash/crawl_seasons.py 2021 200

The seed only supplies manager ids (JandO's), so one seed league works for every season.
Writes research/start-sit/data/{season}.json.gz (not committed).
"""
import importlib.util, pathlib, sys

spec = importlib.util.spec_from_file_location("crawl", pathlib.Path(__file__).parents[1] / "start-sit" / "crawl.py")
crawl = importlib.util.module_from_spec(spec)
spec.loader.exec_module(crawl)
for y in range(2018, 2030):
    crawl.SEED_LEAGUES.setdefault(y, "1235663542716223488")
if __name__ == "__main__":
    crawl.main()
