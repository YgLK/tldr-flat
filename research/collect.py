"""Collect OLX flat-rental listings from search pages into research/data/listings/<city>.jsonl.

Usage: python3 -I research/collect.py <pages-per-city> <city> [<city> ...]
Reads only the public search pages (one request per page, a few seconds apart) and keeps the
listings embedded in __PRERENDERED_STATE__. Output is gitignored: descriptions contain personal data.
"""
import json
import pathlib
import random
import re
import sys
import time
import urllib.request

DATA = pathlib.Path(__file__).parent / "data" / "listings"
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
STATE = re.compile(r'window\.__PRERENDERED_STATE__\s*=\s*("(?:\\.|[^"\\])*")')


def fetch_ads(city: str, page: int) -> list[dict]:
    url = f"https://www.olx.pl/nieruchomosci/mieszkania/wynajem/{city}/?page={page}"
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "pl-PL,pl;q=0.9"})
    html = urllib.request.urlopen(req, timeout=30).read().decode("utf-8")
    m = STATE.search(html)
    if not m:
        raise RuntimeError(f"no state on {url}")
    return json.loads(json.loads(m.group(1)))["listing"]["listing"]["ads"]


def main() -> None:
    pages, cities = int(sys.argv[1]), sys.argv[2:]
    DATA.mkdir(parents=True, exist_ok=True)
    for city in cities:
        out = DATA / f"{city}.jsonl"
        seen = {json.loads(line)["id"] for line in out.read_text().split("\n") if line} if out.exists() else set()
        added = 0
        with out.open("a") as f:
            for page in range(1, pages + 1):
                try:
                    ads = fetch_ads(city, page)
                except Exception as e:  # one bad page should not lose the rest
                    print(f"{city} p{page}: {e}", file=sys.stderr)
                    continue
                for ad in ads:
                    if ad["id"] not in seen:
                        seen.add(ad["id"])
                        f.write(json.dumps(ad, ensure_ascii=False) + "\n")
                        added += 1
                time.sleep(random.uniform(3, 6))
        print(f"{city}: +{added} (total {len(seen)})")


if __name__ == "__main__":
    main()
