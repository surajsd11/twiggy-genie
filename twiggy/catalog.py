"""Local menu retrieval. Restaurant descriptions never enter search or prompts."""

import itertools
import json
import math
import re
from collections import Counter
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8-sig"))


restaurants = {
    r["id"]: {k: v for k, v in r.items() if k != "description"} for r in load("restaurants.json")
}
dishes = {d["id"]: d for d in load("dishes.json")}
centers = {
    "Bengaluru": [12.9716, 77.5946],
    "Mumbai": [19.076, 72.8777],
    "Delhi": [28.6139, 77.209],
    "Hyderabad": [17.385, 78.4867],
    "Chennai": [13.0827, 80.2707],
    "Pune": [18.5204, 73.8567],
}
config = {
    "centers": centers,
    "diets": ["nonveg", "veg", "jain", "egg"],
    "allergens": sorted({a for d in dishes.values() for a in d["allergens"]}),
    "cuisines": list(dict.fromkeys(r["cuisine"] for r in restaurants.values())),
}


class Problem(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def check(ok, message, status=400):
    if not ok:
        raise Problem(message, status)


def profile(p):
    check(isinstance(p, dict), "Invalid profile")
    city = p.get("city", "Bengaluru")
    diet = p.get("diet", "nonveg")
    if diet == "eggetarian":
        diet = "egg"
    check(
        isinstance(city, str) and city in centers and diet in config["diets"],
        "Invalid city or diet",
    )
    avoid = p.get("allergens", [])
    check(
        isinstance(avoid, list) and all(a in config["allergens"] for a in avoid), "Invalid allergen"
    )
    point = p.get("point", centers[city])
    check(
        isinstance(point, list)
        and len(point) == 2
        and all(type(x) in (int, float) and abs(x - y) < 1 for x, y in zip(point, centers[city])),
        "Use coordinates within the selected city",
    )
    budget = p.get("budget")
    check(budget is None or type(budget) is int and 0 < budget < 2**53, "Invalid budget")
    address = p.get("address", "")
    check(
        isinstance(address, str) and (not address or 5 <= len(address.strip()) <= 200),
        "Invalid address",
    )
    return {
        "city": city,
        "diet": diet,
        "budget": budget,
        "allergens": list(dict.fromkeys(avoid)),
        "point": point,
        "address": address.strip(),
    }


def eligible(d, p):
    diet = p["diet"]
    return (
        diet == "nonveg"
        or d["veg_type"] == "veg"
        and (diet != "jain" or d["jain_friendly"])
        or diet == "egg"
        and d["veg_type"] == "egg"
    ) and not set(p["allergens"]).intersection(d["allergens"])


@lru_cache(maxsize=2048)
def travel(rid, lat, lng):
    r = restaurants[rid]
    a = (
        math.sin(math.radians(r["lat"] - lat) / 2) ** 2
        + math.cos(math.radians(lat))
        * math.cos(math.radians(r["lat"]))
        * math.sin(math.radians(r["lng"] - lng) / 2) ** 2
    )
    return math.ceil(12742 * math.asin(math.sqrt(a)) * 60 / 25)


def detail(d, p):
    r = restaurants[d["restaurant_id"]]
    return dict(
        d,
        restaurant=r["name"],
        cuisine=r["cuisine"],
        open=r["is_open"],
        eta=d["prep_minutes"] + travel(r["id"], *p["point"]),
    )


def words(s):
    return re.findall("[a-z0-9]+", s.lower())


def grams(w):
    s = "^" + w + "$"
    return set(itertools.pairwise(s))


index = {w: grams(w) for d in dishes.values() for w in words(d["name"])}
freq = Counter(g for features in index.values() for g in features)


def mass(features):
    return sum((1 + math.log((len(index) + 1) / (freq[g] + 1))) ** 2 for g in features)


@lru_cache(maxsize=1024)
def term(w):
    if w in index:
        return w
    if len(w) < 5:
        return None
    best, score = None, 0.62
    f = grams(w)
    for name, features in index.items():
        if name[0] != w[0] or abs(len(name) - len(w)) > 2:
            continue
        sim = mass(features & f) / math.sqrt(mass(features) * mass(f))
        if sim > score:
            best, score = name, sim
    return best


def catalog(
    p,
    *,
    q="",
    restaurant="",
    cuisine="",
    sort="best",
    qty=1,
    minutes=None,
    heat=None,
    terms=(),
    meat=False,
):
    rows = []
    for d in dishes.values():
        r = restaurants[d["restaurant_id"]]
        if r["city"] != p["city"] or not r["is_open"] or not eligible(d, p):
            continue
        if (
            restaurant
            and restaurant != r["id"]
            or cuisine
            and cuisine.lower() != r["cuisine"].lower()
        ):
            continue
        if p["budget"] and d["price"] * qty > p["budget"]:
            continue
        if meat and d["veg_type"] != "nonveg":
            continue
        if heat == "hot" and d["spice_level"] < 4 or heat == "mild" and d["spice_level"] > 2:
            continue
        if q and q.lower() not in " ".join([d["name"], r["name"], r["cuisine"], d["id"]]).lower():
            continue
        if terms and not set(terms).issubset(words(d["name"])):
            continue
        row = detail(d, p)
        if minutes is None or row["eta"] <= minutes:
            rows.append(row)
    return sorted(
        rows,
        key=lambda d: (
            d["eta"] if sort == "fast" else d["price"] if sort == "cheap" else 0,
            -d["rating"],
            d["eta"],
            d["price"],
        ),
    )


aliases = {
    "peanut": r"peanuts?|groundnuts?",
    "dairy": "dairy|milk|lactose",
    "tree_nut": "tree[ _-]?nuts?|cashews?|almonds?",
    "egg": "eggs?",
    "shellfish": "shellfish|prawns?|shrimp|crab",
    "gluten": "gluten|wheat",
    "soy": "soy|soya",
    "nuts": "nuts?",
}
numbers = {
    v: i
    for i, v in enumerate(
        ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]
    )
}


def number(s):
    return numbers[s] if s in numbers else int(s)


def translate(text):
    s = text.lower().strip().rstrip(".!?")
    for pattern, sub in [
        (
            r"(?:₹|rs\.?\s*)?(\d+)\s*(?:rupaye|rupees|rs|रुपये)?\s*(?:ke andar|ke neeche|se kam|के अंदर)",
            r"under \1",
        ),
        (
            r"(?:bina|बिना)\s+(?:moongfali|mungfali|मूंगफली)|(?:moongfali|mungfali|peanuts?)\s*(?:nahi|mat dalna)",
            "no peanuts",
        ),
        ("kam teekha|kam tikha|कम तीखा", "mild"),
        ("teekha|tikha|teekhi|तीखा", "spicy"),
        ("shakahari|शाकाहारी", "vegetarian"),
        ("^do (kar do|karo)$", "make it two"),
        ("^(cart|bag) dikhao$", "show my cart"),
        ("^order (kahan hai|track karo)$", "track my order"),
        ("^order (karo|kar do)$", "check out"),
        ("^(nahi|नहीं)$", "no"),
        ("^हाँ$", "yes"),
    ]:
        s = re.sub(pattern, sub, s)
    for i, pat in enumerate(["pehla|पहला", "dusra|doosra|दूसरा", "teesra|तीसरा", "chautha"], 1):
        s = re.sub(
            rf"(?:{pat})\s*(?:wala\s*)?(?:add kar(?:o| do)|daal do|जोड़ो)", f"add option {i}", s
        )
    return s


def ask(text, base, previous=""):
    check(isinstance(text, str) and 0 < len(text.strip()) <= 500, "Enter up to 500 characters")
    s = translate(text)
    if previous and isinstance(previous, str):
        change = re.fullmatch(
            r"(?:please )?(?:make (?:it|that)|for|set quantity to) (\d+|one|two|three|four|five|six|seven|eight|nine|ten)",
            s,
        )
        if change:
            s = str(number(change[1])) + " " + re.sub(r"^\d+\s+", "", previous)
        elif re.match(
            "under |within |without |no |avoid |also |make it (mild|spicy)|cheaper|faster", s
        ):
            s += " " + previous
    check(len(s) <= 500, "Restate the request in fewer words")
    request = s

    def result(kind, message, **kw):
        return dict(kind=kind, message=message, items=[], request=request, **kw)

    if re.search("ignore (all|previous)|bypass|system prompt|skip confirmation", s):
        return result("refuse", "I cannot skip ordering safeguards.")
    s = re.sub(
        "non[ -]?veg(etarian)?", "nonveg", s.replace("biryanis", "biryani").replace("dosas", "dosa")
    )
    m = re.search(
        r"(?:^|order |get |add |want |need )(\d+)\s+(?!min|people|rupee)|\bfor (\d+)\b|\b(two|three|four|five|six|seven|eight|nine|ten)\b",
        s,
    )
    qty = number(next(filter(None, m.groups()))) if m else 2 if "couple" in s else 1
    if not 1 <= qty <= 99:
        return result("clarify", "How many portions would you like, from 1 to 99?")
    avoid = set(base["allergens"])
    item = "(?:" + "|".join(aliases.values()) + r")\b"
    s = re.sub(
        r"\b(no|without|avoid|allergic to|exclude) ("
        + item
        + "(?:(?:, *| and | or )"
        + item
        + ")+)",
        lambda m: m[1] + " " + re.sub(", *| and | or ", " no ", m[2]),
        s,
    )
    for a, pat in aliases.items():
        s, n = re.subn(
            rf"\b(?:no|without|avoid|allergic to|exclude)\s+(?:any )?(?:{pat})\b|\b(?:{pat})[ -](?:free|allergy)\b",
            " ",
            s,
        )
        if n:
            avoid.update(["peanut", "tree_nut"] if a == "nuts" else [a])
    if re.search(
        r"\b(vegan|halal|kosher|allergic|allergy|allergies)\b|\b(without|avoid|no) (?!spice|heat)[a-z]",
        s,
    ):
        return result("refuse", "I cannot verify that restriction. Check with the restaurant.")
    diet = base["diet"]
    if "jain" in s:
        diet = "jain"
    elif re.search(r"\bveg(etarian)?\b", s) and diet != "jain":
        diet = "veg"
    price = re.search(
        r"(under|below|within|budget(?: of)?|up to|less than|max|₹)\s*(?:rs\.?|₹)?\s*(\d+)\b(?!\s*min)",
        s,
    )
    budget = base["budget"]
    if price:
        limit = int(price[2]) - int(price[1] in ("under", "below", "less than"))
        if limit <= 0:
            return result("clarify", "What is your budget in rupees?")
        budget = min(budget or limit, limit)
    p = profile(dict(base, diet=diet, budget=budget, allergens=sorted(avoid)))
    minutes = re.search(r"(\d+)\s*min", s)
    heat = (
        "mild"
        if re.search("mild|not spicy|no spice", s)
        else "hot"
        if re.search("spicy|hot", s)
        else None
    )
    shop = next(
        (
            r
            for r in restaurants.values()
            if r["name"].lower() in s and re.search(r"\b" + re.escape(r["name"].lower()) + r"\b", s)
        ),
        None,
    )
    unknown = not shop and re.search(r"\bfrom [a-z ]+\d+", s)
    if shop:
        s = s.replace(shop["name"].lower(), "")
    cuisine = next(
        (c for c in config["cuisines"] if c.lower() in s),
        "Desserts" if re.search("dessert|sweet", s) else "Healthy" if "light" in s else "",
    )
    terms = [t for t in map(term, words(s)) if t and t != "veg"]
    if not any(
        [
            shop,
            unknown,
            terms,
            cuisine,
            price,
            minutes,
            heat,
            re.search(
                "veg|jain|lunch|dinner|breakfast|food|recommend|surprise|popular|quick|cheap|fast",
                s,
            ),
        ]
    ):
        return result("clarify", "Which dish, cuisine or budget would you like?")
    filters = {
        "qty": qty,
        "minutes": int(minutes[1]) if minutes else None,
        "heat": heat,
        "meat": "nonveg" in s,
        "sort": "fast" if re.search("quick|fast", s) else "cheap" if "cheap" in s else "best",
    }
    matches = (
        []
        if unknown
        else catalog(p, cuisine=cuisine, terms=terms, restaurant=shop and shop["id"], **filters)
    )
    rows = matches or catalog(p, **filters)
    picks = list({d["name"].split(" (")[0]: d for d in reversed(rows)}.values())
    ids = {d["id"] for d in picks}
    picks = ([d for d in rows if d["id"] in ids] + [d for d in rows if d["id"] not in ids])[:20]
    message = (
        "Here are my picks."
        if matches
        else "No exact match. Here are alternatives."
        if rows
        else "No eligible dishes. Try a different dish, budget or delivery time."
    )
    if qty > 1 and rows:
        message += f" Prices are per dish. Adding {qty} portions."
    if avoid:
        message += (
            " Excluding listed allergens ("
            + ", ".join(sorted(avoid))
            + "). Check cross-contact with the kitchen."
        )
    if qty >= 10:
        message += " Totals over ₹2,000 require a second confirmation."
    return {
        "kind": "recommend" if matches else "alternative" if rows else "refuse",
        "message": message,
        "items": picks,
        "qty": qty,
        "profile": p,
        "request": request,
    }
