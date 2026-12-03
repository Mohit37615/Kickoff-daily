# Builds all the football data files for Kickoff Daily.
#
#   football-data.org  -> tables, whole-season matches and team pages (league-XX.json)
#   API-Football       -> today's matches for many competitions (scores.json) and lineups
#
# Run on your Mac:   export FOOTBALLDATA_KEY=...   export APIFOOTBALL_KEY=...   python3 fetch_football.py
# Keys are read from the environment. They are never written to any file.

import json
import os
import re
import ssl
import time
import unicodedata
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher

FD_KEY = os.environ.get("FOOTBALLDATA_KEY", "")
AF_KEY = os.environ.get("APIFOOTBALL_KEY", "")

FD_BASE = "https://api.football-data.org/v4"
AF_BASE = "https://v3.football.api-sports.io"

# ----- WHAT TO FETCH (edit these lists to add or remove things) -----

# football-data.org competitions: code -> API-Football league id (used to match lineups)
FD_COMPETITIONS = {
    "PL": 39,    # Premier League
    "PD": 140,   # La Liga
    "SA": 135,   # Serie A
    "BL1": 78,   # Bundesliga
    "FL1": 61,   # Ligue 1
    "CL": 2,     # Champions League
    "ELC": 40,   # Championship
    "PPL": 94,   # Primeira Liga
    "DED": 88,   # Eredivisie
    "BSA": 71,   # Brazil Serie A
}

# Extra competitions shown on the Scores page (today's matches only)
EXTRA_SCORE_LEAGUES = {
    3: "Europa League", 848: "Conference League", 45: "FA Cup", 48: "EFL Cup",
    143: "Copa del Rey", 137: "Coppa Italia", 81: "DFB Pokal", 66: "Coupe de France",
    253: "MLS", 307: "Saudi Pro League", 323: "ISL", 262: "Liga MX", 128: "Argentina",
    203: "Super Lig", 179: "Scottish Premiership", 144: "Belgian Pro League",
    5: "Nations League", 10: "Friendlies", 1: "World Cup",
}

DAILY_BUDGET_RESERVE = 10        # keep this many API-Football calls unused each day
MAX_LINEUP_CALLS_PER_RUN = 10    # lineups asked for in one run
AF_SECONDS_BETWEEN_CALLS = 6.5   # API-Football free plan: about 10 calls a minute
KEEP_LINEUPS_DAYS_MAIN = 90      # how long we keep lineups of the main leagues
KEEP_LINEUPS_DAYS_OTHER = 3      # and of the other competitions

DATA = "data"
NOW = datetime.now(timezone.utc)

try:
    import certifi
    CONTEXT = ssl.create_default_context(cafile=certifi.where())
except ImportError:
    CONTEXT = ssl.create_default_context()

LOG = []


def say(text):
    print(text)
    LOG.append(text)


# ================= SMALL HELPERS =================
def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))


def to_timestamp(text):
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0


def simple_name(name):
    """Makes team names comparable: no accents, no 'FC', lowercase."""
    text = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode()
    text = re.sub(r"[^a-z0-9 ]", " ", text.lower())
    junk = {"fc", "cf", "afc", "ac", "as", "ssc", "sc", "club", "de", "the", "calcio", "bk", "fk", "cd", "ud", "sv", "vfb", "vfl", "rc", "ogc", "1"}
    words = [w for w in text.split() if w not in junk]
    return " ".join(words)


def name_match(a, b):
    a, b = simple_name(a), simple_name(b)
    if not a or not b:
        return 0
    if a == b or a in b or b in a:
        return 1
    return SequenceMatcher(None, a, b).ratio()


# ================= football-data.org =================
def fd_get(path):
    request = urllib.request.Request(FD_BASE + path, headers={"X-Auth-Token": FD_KEY})
    for attempt in range(2):
        try:
            with urllib.request.urlopen(request, timeout=30, context=CONTEXT) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            if error.code == 429 and attempt == 0:
                say("  football-data.org says slow down, waiting 60 seconds...")
                time.sleep(60)
                continue
            body = error.read().decode("utf-8", "ignore")[:150]
            raise RuntimeError("HTTP %s %s" % (error.code, body))


def team_short(team):
    return team.get("shortName") or team.get("name") or "?"


def build_league(code):
    """Reads one competition and returns the data for its page."""
    standings = fd_get("/competitions/%s/standings" % code)
    time.sleep(6.5)                       # the free plan allows 10 requests a minute
    matches = fd_get("/competitions/%s/matches" % code)
    time.sleep(6.5)

    table = []
    groups = [s for s in standings.get("standings", []) if s.get("type") == "TOTAL"]
    if groups:
        for row in groups[0].get("table", []):
            team = row.get("team", {})
            table.append({
                "rank": row.get("position"), "teamId": team.get("id"), "team": team_short(team),
                "logo": team.get("crest", ""), "p": row.get("playedGames", 0), "w": row.get("won", 0),
                "d": row.get("draw", 0), "l": row.get("lost", 0), "gf": row.get("goalsFor", 0),
                "ga": row.get("goalsAgainst", 0), "gd": row.get("goalDifference", 0), "pts": row.get("points", 0),
            })

    out = []
    for m in matches.get("matches", []):
        home, away = m.get("homeTeam", {}), m.get("awayTeam", {})
        if not home.get("id") or not away.get("id"):
            continue                       # knockout match where teams are not known yet
        full = (m.get("score") or {}).get("fullTime") or {}
        out.append({
            "id": m["id"], "date": m.get("utcDate"), "status": m.get("status"), "matchday": m.get("matchday"),
            "stage": m.get("stage"), "homeId": home["id"], "awayId": away["id"],
            "home": team_short(home), "away": team_short(away), "homeLogo": home.get("crest", ""),
            "awayLogo": away.get("crest", ""), "hs": full.get("home"), "as": full.get("away"),
        })

    competition = matches.get("competition") or standings.get("competition") or {}
    return {
        "code": code, "name": competition.get("name", code), "emblem": competition.get("emblem", ""),
        "updated": NOW.strftime("%Y-%m-%d %H:%M UTC"), "table": table, "matches": out,
    }


# ================= API-Football =================
class Budget:
    def __init__(self):
        self.left = 0
        self.known = False

    def start(self):
        try:
            status = af_raw("/status").get("response", {})
            requests = status.get("requests", {})
            self.left = int(requests.get("limit_day", 100)) - int(requests.get("current", 0)) - DAILY_BUDGET_RESERVE
            self.known = True
        except Exception as error:
            say("  could not read the API-Football quota: %s" % error)
            self.left = 40
        say("  API-Football calls we may use this run: %d" % max(self.left, 0))


BUDGET = Budget()


LAST_AF_CALL = [0.0]


class RateLimited(Exception):
    pass


def af_raw(path):
    """One request. The free plan allows about 10 a minute, so we space them out."""
    wait = AF_SECONDS_BETWEEN_CALLS - (time.time() - LAST_AF_CALL[0])
    if wait > 0:
        time.sleep(wait)
    for attempt in range(2):
        LAST_AF_CALL[0] = time.time()
        request = urllib.request.Request(AF_BASE + path, headers={"x-apisports-key": AF_KEY})
        try:
            with urllib.request.urlopen(request, timeout=30, context=CONTEXT) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            if error.code == 429:
                if attempt == 0:
                    say("  API-Football says slow down, waiting 65 seconds...")
                    time.sleep(65)
                    continue
                raise RateLimited()
            raise


def af_get(path):
    """One counted call. Returns None when the budget is used up or the call fails."""
    if BUDGET.left <= 0:
        return None
    BUDGET.left -= 1
    try:
        data = af_raw(path)
    except RateLimited:
        say("  API-Football is still limiting us, stopping for this run")
        BUDGET.left = 0
        return None
    except Exception as error:
        say("  API-Football call failed: %s" % error)
        return None
    if data.get("errors"):
        say("  API-Football said: %s" % data["errors"])
    return data


def lineup_side(entry):
    return {
        "formation": entry.get("formation") or "",
        "startXI": [{"no": p["player"].get("number"), "name": p["player"].get("name"), "pos": p["player"].get("pos")}
                    for p in entry.get("startXI", [])],
        "subs": [{"no": p["player"].get("number"), "name": p["player"].get("name")}
                 for p in entry.get("substitutes", [])],
    }


def fixture_summary(g):
    f, league, teams, goals = g["fixture"], g["league"], g["teams"], g.get("goals", {})
    return {
        "id": f["id"], "leagueId": league["id"], "league": league["name"], "leagueLogo": league.get("logo", ""),
        "home": teams["home"]["name"], "away": teams["away"]["name"],
        "homeLogo": teams["home"].get("logo", ""), "awayLogo": teams["away"].get("logo", ""),
        "homeApiId": teams["home"]["id"], "awayApiId": teams["away"]["id"],
        "hs": goals.get("home"), "as": goals.get("away"), "status": f["status"]["short"],
        "minute": f["status"].get("elapsed"), "kickoff": f.get("date"),
        "venue": (f.get("venue") or {}).get("name"), "referee": f.get("referee"),
    }


def wanted_competitions():
    ids = set(FD_COMPETITIONS.values()) | set(EXTRA_SCORE_LEAGUES.keys())
    return ids


def fetch_lineups(fixtures, cache):
    """Asks for the lineup of each match that needs one (one call per match, saved forever)."""
    now_ts = NOW.timestamp()
    started = {"FT", "AET", "PEN", "1H", "HT", "2H", "ET", "P", "LIVE", "BT"}
    main_ids = set(FD_COMPETITIONS.values())
    need = []
    for fx in fixtures:
        if str(fx["id"]) in cache:
            continue
        soon = fx["status"] == "NS" and 0 < to_timestamp(fx["kickoff"]) - now_ts < 90 * 60
        if fx["status"] in started or soon:
            need.append(fx)
    # main leagues first, newest first
    need.sort(key=lambda fx: (fx["leagueId"] not in main_ids, -to_timestamp(fx["kickoff"])))

    # Spread the daily calls over the day: keep enough for the hours still to come
    allowed = min(MAX_LINEUP_CALLS_PER_RUN, BUDGET.left - (23 - NOW.hour) * 2)
    if need and allowed <= 0:
        say("  keeping calls for later, lineups will continue next run")
    asked = 0
    for fx in need[:max(allowed, 0)]:
        data = af_get("/fixtures/lineups?fixture=%s" % fx["id"])
        if data is None:
            say("  out of API-Football calls, lineups will continue next run")
            break
        if data.get("errors"):
            break                          # the plan does not allow it, do not waste calls
        asked += 1
        lineups = data.get("response") or []
        if len(lineups) >= 2:
            home = next((l for l in lineups if l["team"]["id"] == fx["homeApiId"]), lineups[0])
            away = next((l for l in lineups if l["team"]["id"] == fx["awayApiId"]), lineups[1])
            cache[str(fx["id"])] = {"leagueId": fx["leagueId"], "ts": to_timestamp(fx["kickoff"]),
                                    "homeName": fx["home"], "awayName": fx["away"],
                                    "home": lineup_side(home), "away": lineup_side(away)}
        elif fx["status"] in ("FT", "AET", "PEN"):
            cache[str(fx["id"])] = {"leagueId": fx["leagueId"], "ts": to_timestamp(fx["kickoff"]), "none": True}
    say("  lineups asked for: %d, waiting for later runs: %d" % (asked, max(len(need) - asked, 0)))


def prune_cache(cache):
    main_ids = set(FD_COMPETITIONS.values())
    for key in list(cache):
        age_days = (NOW.timestamp() - cache[key].get("ts", 0)) / 86400
        limit = KEEP_LINEUPS_DAYS_MAIN if cache[key].get("leagueId") in main_ids else KEEP_LINEUPS_DAYS_OTHER
        if age_days > limit:
            del cache[key]


def attach_lineups_to_league(league, api_id, cache):
    """Matches saved lineups to the league's matches by kick-off time and team names."""
    found = {}
    for entry in cache.values():
        if entry.get("none") or entry.get("leagueId") != api_id:
            continue
        best, best_score = None, 0
        for m in league["matches"]:
            if abs(to_timestamp(m["date"]) - entry["ts"]) > 20 * 60:
                continue
            score = (name_match(m["home"], entry["homeName"]) + name_match(m["away"], entry["awayName"])) / 2
            if score > best_score:
                best, best_score = m, score
        if best is not None and best_score >= 0.6:
            found[str(best["id"])] = {"home": entry["home"], "away": entry["away"]}
    return found


# ================= MAIN =================
def main():
    say("Kickoff Daily data job, %s" % NOW.strftime("%Y-%m-%d %H:%M UTC"))
    cache = read_json(os.path.join(DATA, "lineups_cache.json"), {})
    index = []

    # ---- 1) API-Football: scores for today (and yesterday early in the day) ----
    scores_matches = None
    fixtures_seen = []
    if AF_KEY:
        say("API-Football: matches and lineups")
        BUDGET.start()
        days = [NOW.date()]
        if NOW.hour < 12:
            days.insert(0, NOW.date() - timedelta(days=1))
        wanted = wanted_competitions()
        collected = []
        try:
            for day in days:
                data = af_get("/fixtures?date=" + day.isoformat())
                if data is None:
                    say("  matches for %s skipped (no calls left or an error)" % day.isoformat())
                    break
                for g in data.get("response", []):
                    if g["league"]["id"] in wanted:
                        collected.append(fixture_summary(g))
            collected = list({fx["id"]: fx for fx in collected}.values())   # no duplicates
            if collected:
                fixtures_seen = collected
                fetch_lineups(collected, cache)
                prune_cache(cache)
                write_json(os.path.join(DATA, "lineups_cache.json"), cache)
                for fx in collected:
                    entry = cache.get(str(fx["id"]))
                    fx["lineups"] = {"home": entry["home"], "away": entry["away"]} if entry and not entry.get("none") else None
                    fx.pop("homeApiId", None)
                    fx.pop("awayApiId", None)
                scores_matches = collected
                say("  %d matches saved for the Scores page" % len(collected))
            else:
                say("  no matches collected this run, keeping the old Scores page")
        except Exception as error:
            say("  API-Football problem: %s" % error)
    else:
        say("No APIFOOTBALL_KEY set, skipping API-Football")

    if scores_matches is not None:
        scores_matches.sort(key=lambda m: (m["league"], m["kickoff"] or ""))
        write_json(os.path.join(DATA, "scores.json"),
                   {"updated": NOW.strftime("%Y-%m-%d %H:%M UTC"), "matches": scores_matches})

    # ---- 2) football-data.org: tables, matches, team pages ----
    if FD_KEY:
        say("football-data.org: leagues")
        for code, api_id in FD_COMPETITIONS.items():
            try:
                league = build_league(code)
                league["lineups"] = attach_lineups_to_league(league, api_id, cache)
                if not league["table"] and not league["matches"]:
                    say("  %s: empty, skipped" % code)
                    continue
                write_json(os.path.join(DATA, "league-%s.json" % code), league)
                say("  %s: %d teams, %d matches, %d lineups" % (code, len(league["table"]), len(league["matches"]), len(league["lineups"])))
            except Exception as error:
                say("  %s: not available (%s)" % (code, error))
    else:
        say("No FOOTBALLDATA_KEY set, skipping football-data.org")

    # ---- 3) the list of leagues that have a file ----
    for code in FD_COMPETITIONS:
        league = read_json(os.path.join(DATA, "league-%s.json" % code), None)
        if league and (league.get("table") or league.get("matches")):
            index.append({"code": code, "name": league.get("name", code), "emblem": league.get("emblem", "")})
    if index:
        write_json(os.path.join(DATA, "leagues.json"), {"updated": NOW.strftime("%Y-%m-%d %H:%M UTC"), "leagues": index})
        say("Leagues on the site: %s" % ", ".join(l["code"] for l in index))
    else:
        say("No league data yet.")


if __name__ == "__main__":
    main()
