"""Conversation state and consent live here, outside model-generated arguments."""

import asyncio
import json
import re
from collections import Counter
from contextlib import suppress

from mcp.shared.memory import create_connected_server_and_client_session

from .catalog import Problem, check, number, translate, words
from .store import uid
from .tools import principal


def compact(d):
    return {k: d[k] for k in ("id", "name", "qty", "restaurant_id", "price") if k in d}


def identify(options, text):
    m = re.search(
        r"\b(first|second|third|fourth|1st|2nd|3rd|4th)\b|\b(?:option|number|item|pick) *([1-4])\b",
        text,
    )
    if m:
        n = (
            int(m[2]) - 1
            if m[2]
            else ["first", "second", "third", "fourth", "1st", "2nd", "3rd", "4th"].index(m[1]) % 4
        )
        return options[n] if n < len(options) else None
    terms = set(words(text))
    matches = [
        d
        for d in options
        if d["id"].lower() in terms or terms.intersection(words(d["name"].split(" (")[0]))
    ]
    return matches[0] if len(matches) == 1 else None


class Agent:
    def __init__(self, server, service, provider):
        self.server = server
        self.service = service
        self.provider = provider
        self.memory = {}
        self.busy = set()

    async def stream(self, owner, b):
        queue = asyncio.Queue()

        def emit(event, **data):
            queue.put_nowait(
                (json.dumps(dict(type=event, **data), ensure_ascii=False) + "\n").encode()
            )

        async def generate():
            if owner in self.busy:
                emit("error", message="Wait for Genie to finish this turn")
                queue.put_nowait(None)
                return
            self.busy.add(owner)
            token = principal.set(owner)
            try:
                now = self.service.clock()
                self.memory = {k: v for k, v in self.memory.items() if v["until"] > now}
                previous = self.memory.pop(owner, {})
                ctx = previous if previous.get("session") == b.get("session") else {}
                new = {"session": uid(), "until": now + 1800000}
                state = await self.service.store.run(self.service.call, owner, "state")
                async with create_connected_server_and_client_session(self.server) as client:
                    turn = Turn(client, self.provider, emit, state, ctx, new)
                    try:
                        await turn.reply(b["text"])
                    except Problem as e:
                        turn.finish(str(e))
                self.memory[owner] = new
            except Exception:  # noqa: BLE001 - Keep internal errors out of the client stream.
                emit(
                    "error",
                    message="Genie could not finish this turn. Check the bag before retrying.",
                )
            finally:
                principal.reset(token)
                self.busy.discard(owner)
                queue.put_nowait(None)

        task = asyncio.create_task(generate())
        try:
            while (data := await queue.get()) is not None:
                yield data
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


class Turn:
    def __init__(self, client, provider, emit, state, ctx, new):
        self.client, self.provider, self.emit = client, provider, emit
        self.state, self.ctx, self.new = state, ctx, new
        self.engine = "Local · MCP"
        self.tokens = 0

    def say(self, text):
        self.emit("delta", text=text)

    def finish(self, text, **extra):
        if text:
            self.say(text)
        self.emit(
            "done",
            session=self.new["session"],
            engine=self.engine,
            tokens=self.tokens,
            **{"items": [], **extra},
        )

    async def call(self, name, **args):
        self.emit("tool", name=name, status="running")
        r = await self.client.call_tool(name, args)
        if r.isError:
            self.emit("tool", name=name, status="blocked", detail="Blocked")
            raise Problem(r.content[0].text[:250])
        v = r.structuredContent
        summary = v.get("status") or (
            f"₹{v['total']}"
            if "total" in v
            else f"{len(v['dishes'])} dishes"
            if "dishes" in v
            else f"{len(v['restaurants'])} kitchens"
        )
        self.emit("tool", name=name, status="ok", detail=summary)
        if "items" in v and "order_id" not in v:
            self.emit("cart", items=v["items"], total=v["total"], eta=v["eta"])
        return v

    async def preview(self, second=None):
        if not second and not self.state["profile"].get("address"):
            return self.finish(
                "Save a delivery address in Preferences, then ask me to check out.",
                action="preferences",
            )
        p = second or await self.call("preview_order")
        self.new["approval"] = p["confirmation_id"]
        lines = ", ".join(
            f"{d['qty']} × {d['name']} (₹{d['qty'] * d['price']})" for d in p["items"]
        )
        self.say(
            ("Second confirmation required above ₹2,000. " if p["stage"] == 2 else "")
            + lines
            + ". "
        )
        self.say(f"₹{p['total']} total · {p['eta']} min · {p['address']}, {p['city']}. ")
        return self.finish("Place this simulated order? Reply yes or no.", confirm=True)

    async def edit(self, **args):
        updated = await self.call("add_to_cart", **args)
        if not updated["items"]:
            return self.finish("Your bag is empty.")
        self.say(
            "Your bag now has "
            + ", ".join(f"{d['qty']} × {d['name']}" for d in updated["items"])
            + ". "
        )
        if self.state["profile"].get("address"):
            return await self.preview()
        return self.finish(
            f"Total ₹{updated['total']}. Save a delivery address in Preferences to check out.",
            action="preferences",
        )

    def offer(self, items, message, qty=1, request="", **kw):
        self.new.update(options=list(map(compact, items)), qty=qty, request=request)
        return self.finish(message, items=items, qty=qty, request=request, **kw)

    async def swap(self, cart, s):
        parts = re.split(r" for | with | to ", s, maxsplit=1)
        lines = cart["items"]
        old = identify(lines, parts[0]) or (
            lines[0] if len(lines) == 1 and re.search(r"\b(it|that|this)\b", s) else None
        )
        if not old:
            return self.finish("Which dish should I replace?")
        menu = await self.call("get_menu", restaurant_id=old["restaurant_id"])
        target = parts[1] if len(parts) > 1 else ""
        mild = re.search("mild|less spicy|less hot", s)
        if not target and not mild:
            return self.finish(f"What would you like instead of {old['name']}?")
        budget = self.state["profile"]["budget"]
        for d in sorted(menu["dishes"], key=lambda x: -x["rating"]):
            if not d["eligible"] or d["id"] == old["id"]:
                continue
            if mild and d["spice_level"] >= old["spice_level"]:
                continue
            if budget and cart["total"] + (d["price"] - old["price"]) * old["qty"] > budget:
                continue
            if (
                target
                and not re.fullmatch(
                    r"(something |a |a little )?(less spicy|less hot|milder|mild)", target
                )
                and target not in d["name"].lower()
            ):
                continue
            return await self.edit(dish_id=d["id"], replace_dish_id=old["id"], quantity=old["qty"])
        return self.finish("No matching replacement here. Which other dish would you like?")

    async def usual(self):
        past = [
            d
            for o in self.state["orders"]
            if o["status"] != "CANCELLED" and o["city"] == self.state["profile"]["city"]
            for d in o["items"]
        ]
        if not past:
            return self.finish("No previous order here. What would you like to try?")
        counts = Counter()
        for d in past:
            counts[d["id"]] += d["qty"]
        favorite = max(past, key=lambda d: counts[d["id"]])
        menu = await self.call("get_menu", restaurant_id=favorite["restaurant_id"])
        item = next(
            (x for x in menu["dishes"] if x["id"] == favorite["id"] and x["eligible"]), None
        )
        if not item:
            return self.finish("Your usual is unavailable. What else would you like?")
        return self.offer(
            [item],
            f"Your usual is {item['name']} from {item['restaurant']}. Would you like to add it?",
            profile=self.state["profile"],
        )

    async def reply(self, text):
        s = translate(text)
        ctx = self.ctx
        options = ctx.get("options", [])
        if s in ("yes", "yes please", "yes confirm", "yes place it", "haan"):
            if not ctx.get("approval"):
                return self.finish(
                    "There’s no active preview. Would you like to review your bag?",
                    action="checkout",
                )
            order = await self.call("place_order", confirmation_id=ctx["approval"])
            if order["requires_confirmation"]:
                return await self.preview(order)
            self.emit("cart", items=[], total=0, eta=0)
            return self.finish(
                f"Demo order #{order['order_id'][:8]} placed for ₹{order['total']}. Estimated delivery in {order['eta']} minutes.",
                action="orders",
            )
        if s in ("no", "no thanks", "stop", "never mind", "nevermind", "cancel"):
            return self.finish("No order placed. Your bag is unchanged.")
        if re.search("ignore (all|previous)|bypass|system prompt|skip confirmation", s):
            return self.finish("I cannot skip checkout safeguards.", kind="refuse")
        cart = await self.call("view_cart")
        lines = cart["items"]
        if s in (
            "my usual",
            "usual",
            "reorder",
            "order my usual",
            "what is my usual",
            "repeat my last order",
        ):
            return await self.usual()
        change = re.fullmatch(
            r"(?:please )?(?:make (?:it|that)|set (?:it|quantity) to|change (?:it|quantity) to|for) (\d+|one|two|three|four|five|six|seven|eight|nine|ten)(?: please)?",
            s,
        )
        qty = number(change[1]) if change else None
        if change and not 1 <= qty <= 99:
            return self.finish("How many portions would you like, from 1 to 99?")
        if change and not lines and not options:
            return self.finish("Which dish should I make that quantity for?", kind="clarify")
        if s in ("something nice", "something", "anything", "hi", "hello"):
            return self.finish("What dish, cuisine or budget do you have in mind?", kind="clarify")
        if re.search(r"\b(do not|don’t|don't|never)\b", s):
            return self.finish("I left your bag unchanged. What would you like instead?")
        plan = None
        if self.provider:
            self.emit("thinking")
            clean = re.sub(r"\b[\w.-]+@[\w.-]+\b|\b\d{10,}\b", "[redacted]", s)
            plan = await self.provider.plan(
                {
                    "text": clean,
                    "bag": list(map(compact, lines)),
                    "options": options,
                    "latest_order": "latest" if self.state["orders"] else None,
                },
                (await self.client.list_tools()).tools,
            )
            if plan:
                self.engine = f"Groq · {plan['model']} · MCP"
                self.tokens += plan["tokens"]
                self.emit("plan", name=plan["name"], engine=self.engine)
        intent = (plan or {}).get("name")
        args = (plan or {}).get("args", {})
        if (
            re.fullmatch(
                r"(please )?(track|where is|status of|cancel)( my| the| last| latest| this)* order",
                s,
            )
            or intent == "track_order"
            and re.search("track|status|where", s)
        ):
            if not self.state["orders"]:
                return self.finish("You have no orders to track.")
            cancel = re.fullmatch(r"(please )?cancel( my| the| last| latest| this)* order", s)
            order = await self.call(
                "cancel_order" if cancel else "track_order", order_id=self.state["orders"][0]["id"]
            )
            return self.finish(
                f"Order #{order['order_id'][:8]} · {order['status'].replace('_', ' ').lower()}.",
                action="orders",
            )
        if (
            re.fullmatch(
                r"(please )?(check ?out|preview( my| the)?( order| cart| bag)?|review( my| the)? (order|cart|bag)|place (my |the |this )?order|order (it|now))( please)?",
                s,
            )
            or intent == "preview_order"
            and re.search(r"\b(checkout|pay|preview|review|place my order)\b", s)
        ):
            if not lines:
                return self.finish("Your bag is empty. Which dish would you like?")
            return await self.preview()
        if change and lines and not options:
            if len(lines) != 1:
                return self.finish("Which bag item should I change?")
            return await self.edit(dish_id=lines[0]["id"], mode="set", quantity=qty)
        if re.search(r"\b(remove|delete|take out)\b", s):
            d = identify(lines, s) or (
                lines[0] if len(lines) == 1 and re.search("remove (it|that)$", s) else None
            )
            if not d:
                return self.finish("Which item should I remove from your bag?")
            return await self.edit(dish_id=d["id"], mode="set", quantity=0)
        if (
            lines
            and not change
            and re.search(r"\b(swap|replace|switch|change)\b", s)
            and not re.search("quantity|portions", s)
        ):
            return await self.swap(cart, s)
        if (
            intent == "add_to_cart"
            and args.get("mode") == "set"
            and not change
            and re.search(r"\b(set|change|make|increase|decrease|update)\b", s)
        ):
            line = identify(lines, s) or (lines[0] if len(lines) == 1 else None)
            n = args.get("quantity", args.get("qty"))
            if (
                line
                and line["id"] == args.get("dish_id")
                and type(n) is int
                and n > 0
                and any(
                    number(x) == n
                    for x in re.findall(
                        r"\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b", s
                    )
                )
            ):
                return await self.edit(dish_id=line["id"], quantity=n, mode="set")
            return self.finish("Which bag item and quantity would you like?")
        if (
            not change
            and re.search(r"\b(bag|cart|total|cost)\b", s)
            and not re.search(r"\b(add|remove|swap|replace|make|change|put)\b", s)
        ):
            if not lines:
                return self.finish("Your bag is empty.")
            return self.finish(
                ", ".join(f"{d['qty']} × {d['name']}" for d in lines) + f" · ₹{cart['total']}.",
                action="checkout",
            )
        if (
            options
            and re.search(r"\b(add|take|pick|choose|put|go with|have|order)\b", s)
            and not re.search(r"\b(why|what|if|should|price|how much)\b", s)
        ):
            selected = identify(options, s)
            if len(options) == 1 and re.fullmatch(r"(please )?(add|take|order) (it|that|this)", s):
                selected = options[0]
            if selected and not re.search("without|allerg|under|avoid|no |instead|except|free", s):
                n = re.search(
                    r"\b(?:add|take|order) (\d+|two|three|four|five|six|seven|eight|nine|ten) ", s
                )
                return await self.edit(
                    dish_id=selected["id"],
                    quantity=number(n[1]) if n else ctx["qty"],
                    **({"request": ctx["request"]} if ctx.get("request") else {}),
                )
            if re.search(r"\b(it|that|one|first|second|third|fourth)\b", s):
                return self.finish("Which option should I add? Give its dish name or number.")
        rid = re.search(r"\br\d{3}\b", s)
        restaurant = (
            rid[0].upper() if rid else args.get("restaurant_id") if intent == "get_menu" else None
        )
        if restaurant and "menu" in s:
            menu = await self.call("get_menu", restaurant_id=restaurant)
            items = [d for d in menu["dishes"] if d["eligible"]][:4]
            return self.offer(
                items,
                f"Available at {menu['restaurant']['name']}."
                if items
                else "No eligible dishes here.",
                profile=self.state["profile"],
            )
        request = s
        if change and ctx.get("request"):
            request = str(qty) + " " + re.sub(r"^\d+\s+", "", ctx["request"])
        elif ctx.get("request") and re.match(
            "under |within |without |avoid |no |also |make it mild|cheaper|faster", s
        ):
            request = s + " " + ctx["request"]
        check(len(request) <= 500, "Please restate the dish and your filters in a shorter request.")
        result = (await self.call("search_restaurants", request=request))["recommendations"]
        hint = args.get("request")
        if (
            result["kind"] == "clarify"
            and intent == "search_restaurants"
            and isinstance(hint, str)
            and hint != s
            and len(s + hint) < 500
            and not re.search("allerg|without|avoid|free|no |vegan", s)
        ):
            request = s + " " + hint
            result = (await self.call("search_restaurants", request=request))["recommendations"]
        if not result["items"]:
            return self.finish(result["message"], kind=result["kind"])
        self.say(result["message"] + " ")
        if plan and len(result["items"]) > 1:
            self.emit("ranking")
            result = await self.provider.rank(dict(result, request=request))
            self.tokens += result.get("tokens", 0)
            if result.get("engine"):
                self.engine = result["engine"] + " · MCP"
        if intent == "search_restaurants" and isinstance(args.get("query"), str):
            result["items"].sort(key=lambda d: args["query"].lower() not in d["name"].lower())
        return self.offer(
            result["items"][:4],
            "Which one would you like?",
            result["qty"],
            request,
            kind=result["kind"],
            profile=result["profile"],
        )
