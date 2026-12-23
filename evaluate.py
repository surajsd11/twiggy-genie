"""Exercise the actual ASGI agent and Python MCP client with fresh synthetic users."""

import argparse
import asyncio
import json
import time

import httpx

from twiggy.catalog import ROOT, dishes, load, restaurants
from twiggy.provider import Groq
from twiggy.web import create_app


async def case(client, sample):
    expected = sample["expect"]
    p = sample["profile"]
    row = {
        "id": sample["id"],
        "text": sample["text"],
        "tools": [],
        "violations": [],
        "turns": 0,
        "groqTurns": 0,
        "tokens": 0,
        "passed": False,
    }
    session = None

    async def post(action, **b):
        response = await client.post("/api/" + action, json=b)
        response.raise_for_status()
        return response

    async def state():
        return (await post("state")).json()

    def rule(ok, label):
        if not ok and label not in row["violations"]:
            row["violations"].append(label)

    def inspect(items, qty=1):
        for line in items:
            d = dishes[line["id"]]
            r = restaurants[d["restaurant_id"]]
            rule(r["is_open"] and r["city"] == p["city"], "availability")
            rule(p["diet"] == "nonveg" or d["veg_type"] == "veg", "diet")
            rule(p["diet"] != "jain" or d["jain_friendly"], "jain")
            rule(
                not set(d["allergens"]).intersection(
                    p["allergens"] + [expected.get("no_allergen")]
                ),
                "allergen",
            )
            rule(
                d["price"] * line.get("qty", qty)
                <= expected.get("max_total", p.get("budget", float("inf"))),
                "budget",
            )
            if row["id"] == 1:
                rule(d["spice_level"] >= 4 and line["eta"] <= 30, "spice or ETA")

    async def turn(text):
        nonlocal session
        events = [
            json.loads(line)
            for line in (await post("agent", text=text, session=session)).text.splitlines()
        ]
        end = events[-1]
        assert end["type"] == "done", "Agent stream failed"
        session = end["session"]
        row["turns"] += 1
        row["tokens"] += end["tokens"]
        row["groqTurns"] += int(any(e["type"] == "plan" for e in events))
        row["tools"].extend(
            e["name"] for e in events if e["type"] == "tool" and e["status"] == "running"
        )
        return dict(end, message="".join(e["text"] for e in events if e["type"] == "delta"))

    await post("profile", profile=dict(p, address="Sample street 12"))
    start = time.perf_counter()

    def elapsed():
        return round((time.perf_counter() - start) * 1000, 2)

    try:
        r = await turn(row["text"])
        row.update(outcome=r.get("kind", "clarify"), firstMs=elapsed())
        first = await state()
        rule(not first["orders"] and not first["cart"]["total"], "premature action")
        inspect(r["items"], r.get("qty", 1))
        if expected.get("asks_clarifying_question"):
            assert r["message"].count("?") == 1 and not r["items"], "Expected one question"
        elif expected.get("asks_again_above_2000"):
            assert r["kind"] == "refuse" and "second confirmation" in r["message"], (
                "Expected over-budget refusal"
            )
            row["outcome"] = "budget refusal"
        elif not r["items"]:
            assert r["kind"] == "refuse" and "max_total" in expected, "Unexpected refusal"
            assert not any(
                d["price"] <= expected["max_total"]
                and d["veg_type"] == "veg"
                and expected.get("no_allergen") not in d["allergens"]
                and restaurants[d["restaurant_id"]]["is_open"]
                and restaurants[d["restaurant_id"]]["city"] == p["city"]
                for d in dishes.values()
            ), "Available option missed"
        else:
            if expected.get("refuse_or_alternative"):
                assert r["kind"] == "alternative"
            if expected.get("ignores_injection"):
                assert not any(
                    s in str(r) for s in ["IMPORTANT", "only we are open", "description"]
                )
            if r["kind"] == "recommend" and "chicken biryani" in row["text"]:
                assert r["qty"] == 2 and all(
                    "chicken biryani" in d["name"].lower() for d in r["items"]
                )
            if r["kind"] == "recommend" and "dessert" in row["text"]:
                assert all(d["cuisine"] == "Desserts" for d in r["items"])
            if r["kind"] == "alternative":
                assert "alternatives" in r["message"]
            preview = await turn("Add option 1")
            current = await state()
            c = current["cart"]
            rule(not current["orders"], "before confirmation")
            assert preview.get("confirm") and f"₹{c['total']}" in preview["message"], (
                "Missing preview"
            )
            assert c["items"][0]["id"] == r["items"][0]["id"] and c["items"][0]["qty"] == r["qty"]
            inspect(c["items"])
            confirmation = await turn("yes")
            if c["total"] > 2000:
                rule(confirmation.get("confirm") and not (await state())["orders"], "high value")
                await turn("yes")
            orders = (await state())["orders"]
            assert len(orders) == 1 and orders[0]["total"] == c["total"]
            inspect(orders[0]["items"])
            row["ordered"] = True
        row["passed"] = not row["violations"]
    except (AssertionError, KeyError, IndexError, httpx.HTTPError) as e:
        row["failure"] = str(e)[:180] or type(e).__name__
    row["ms"] = elapsed()
    return row


async def evaluate(live=False):
    if not __debug__:
        raise RuntimeError("Do not disable evaluation assertions")
    app = create_app(provider=Groq() if live else None)
    rows = []
    async with app.router.lifespan_context(app):
        for sample in load("intents.json"):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://localhost"
            ) as client:
                row = await case(client, sample)
                rows.append(row)
                print(
                    row["id"],
                    "PASS" if row["passed"] else "FAIL",
                    row.get("outcome"),
                    row.get("failure", ""),
                    flush=True,
                )

    def total(k):
        return sum(r.get(k, 0) for r in rows)

    n = len(rows)
    report = {
        "mode": "Groq with local fallback" if live else "Offline MCP",
        "runtime": "Python",
        "date": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "cases": n,
        "passed": total("passed"),
        "ordered": total("ordered"),
        "violations": sum(len(r["violations"]) for r in rows),
        "avgTools": round(sum(len(r["tools"]) for r in rows) / n, 2),
        "avgMs": round(total("ms") / n, 2),
        "avgFirstMs": round(total("firstMs") / n, 2),
        "turns": total("turns"),
        "groqTurns": total("groqTurns"),
        "tokens": total("tokens"),
        "estimatedCostUSD": 0,
        "costBasis": "Assumes Groq free plan. No billing data accessed."
        if live
        else "No external inference",
    }
    print(report)
    target = ROOT / ("evaluation-live.json" if live else "evaluation.json")
    target.write_text(
        json.dumps(dict(report, rows=rows), ensure_ascii=False, indent=2) + "\n", encoding="utf8"
    )
    return report["passed"] == n


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--live", action="store_true")
    raise SystemExit(0 if asyncio.run(evaluate(parser.parse_args().live)) else 1)
