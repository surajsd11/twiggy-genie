from .catalog import (
    ask,
    catalog,
    check,
    config,
    detail,
    dishes,
    eligible,
    profile,
    restaurants,
)
from .store import digest, uid

STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]


def cart(s):
    items = []
    p = s["profile"]
    for key, qty in s["lines"].items():
        d = dishes.get(key)
        check(d and type(qty) is int and 1 <= qty <= 99, "Select 1 to 99 portions of a valid dish")
        r = restaurants[d["restaurant_id"]]
        check(r["is_open"], "This restaurant is closed")
        check(
            r["city"] == p["city"] and eligible(d, p),
            "Dish conflicts with your city, diet or allergens",
        )
        items.append(dict(detail(d, p), qty=qty))
    check(
        len({d["restaurant_id"] for d in items}) <= 1,
        "One kitchen per order. Clear your bag before switching restaurants.",
    )
    total = sum(d["price"] * d["qty"] for d in items)
    check(not p["budget"] or total <= p["budget"], f"This would exceed your ₹{p['budget']} budget.")
    return {
        "items": items,
        "total": total,
        "eta": max((d["eta"] for d in items), default=0),
        "double": total > 2000,
    }


def search(p, b):
    groups = {}
    if b.get("request"):
        check(len(b) == 1, "Use request alone or structured filters")
        result = ask(b["request"], p)
        rows = result["items"]
    else:
        result = None
        extra = profile({"diet": b.get("diet", "nonveg"), "allergens": b.get("allergens", [])})
        rows = catalog(
            p, q=b.get("query", ""), minutes=b.get("max_eta_minutes"), cuisine=b.get("cuisine", "")
        )
        rows = [
            d
            for d in rows
            if (not b.get("veg") or d["veg_type"] == "veg")
            and eligible(d, extra)
            and d["price"] <= b.get("max_price", float("inf"))
            and b.get("min_spice", 0) <= d["spice_level"] <= b.get("max_spice", 5)
        ]
    for d in rows:
        r = restaurants[d["restaurant_id"]]
        if (
            r["rating"] < b.get("min_rating", 0)
            or b.get("city", r["city"]).lower() != r["city"].lower()
        ):
            continue
        g = groups.setdefault(r["id"], dict(r, min_price=d["price"], eta=d["eta"], dishes=[]))
        g["min_price"] = min(g["min_price"], d["price"])
        g["eta"] = min(g["eta"], d["eta"])
        if result or len(g["dishes"]) < 3:
            g["dishes"].append(d)
    out = {"restaurants": list(groups.values())}
    if result:
        result.pop("request")
        if "profile" in result:
            result["profile"] = {k: result["profile"][k] for k in ("diet", "allergens", "budget")}
        out["recommendations"] = result
    return out


class Commerce:
    def __init__(self, store):
        self.store = store
        self.clock = store.clock
        self.groups = {}

    def track(self, o):
        i = max(0, min(4, (self.clock() - o["time"]) // 30000))
        return dict(
            o,
            status="CANCELLED" if o.get("cancelled") else STAGES[i],
            can_cancel=not o.get("cancelled") and i < 2,
        )

    def call(self, owner, action, b=None):
        with self.store.user(owner) as (s, email):
            return self.execute(s, action, b or {}, email)

    def execute(self, s, a, b, email=None):
        p = s["profile"]

        def state():
            return {
                "email": email,
                "profile": s["profile"],
                "cart": cart(s),
                "orders": [self.track(o) for o in s["orders"]],
                "config": config,
            }

        if a == "state":
            return state()
        if a == "restaurants":
            return [r for r in restaurants.values() if r["city"] == p["city"]]
        if a == "get_menu":
            rid = b.get("restaurant_id")
            check(isinstance(rid, str) and rid in restaurants, "Unknown restaurant")
            return [detail(d, p) for d in dishes.values() if d["restaurant_id"] == rid]
        if a == "search":
            return catalog(
                p,
                **{
                    k: b[k]
                    for k in ["q", "restaurant", "cuisine", "sort"]
                    if isinstance(b.get(k), str)
                },
            )
        if a == "search_restaurants":
            return search(p, b)
        if a == "chat":
            return ask(b.get("text"), p, b.get("previous"))
        if a in ("track_order", "cancel_order"):
            order = next((o for o in s["orders"] if o["id"] == b.get("order_id")), None)
            check(order, "Order not found")
            if a == "cancel_order":
                check(self.track(order)["can_cancel"], "Order cannot be cancelled now")
                order["cancelled"] = True
            return self.track(order)
        if a == "review":
            summary = cart(s)
            check(summary["items"], "Your bag is empty")
            address = b.get("address", p.get("address"))
            check(
                isinstance(address, str) and 5 <= len(address.strip()) <= 200,
                "Enter a delivery address",
            )
            s["pending"] = {
                "token": uid(),
                "address": address.strip(),
                "expires": self.clock() + 300000,
                "stage": 1,
            }
            return {**summary, **s["pending"], "city": p["city"]}
        if a == "confirm":
            t = s.get("pending")
            check(
                t
                and t["token"] == b.get("token")
                and t["expires"] > self.clock()
                and b.get("confirm") is True,
                "Review your bag again to confirm",
            )
            summary = cart(s)
            check(summary["items"], "Your bag is empty")
            if summary["double"] and t["stage"] == 1:
                t.update(token=uid(), stage=2)
                return {**summary, **t, "city": p["city"]}
            order = dict(summary, id=uid(), time=self.clock(), address=t["address"], city=p["city"])
            s["orders"].insert(0, order)
            s.update(lines={}, pending=None, group=None)
            return dict(state(), order=self.track(order))
        if a == "profile":
            s["profile"] = profile(b.get("profile"))
            if b.get("clear") is True:
                s.update(lines={}, group=None)
        elif a == "clear":
            s.update(lines={}, group=None)
        elif a in ("add_to_cart", "quantity"):
            key = b.get("dish_id")
            qty = b.get("qty", 1)
            lines = s["lines"]
            check(
                isinstance(key, str) and key in dishes and type(qty) is int,
                "Invalid dish or quantity",
            )
            if a == "quantity":
                check(key in lines and "qty" in b, "Select an item in your bag")
                if qty == 0:
                    del lines[key]
                else:
                    lines[key] = qty
            else:
                check(qty > 0, "Enter a positive quantity")
                lines[key] = lines.get(key, 0) + qty
                if b.get("request"):
                    result = ask(b["request"], p)
                    check(
                        any(d["id"] == key for d in result["items"]), "Refresh your recommendations"
                    )
                    s["profile"] = result["profile"]
        else:
            check(False, "Unknown action")
        s["pending"] = None
        if not s["lines"]:
            s["group"] = None
        return state()

    def group(self, owner, action, b):
        self.groups = {k: g for k, g in self.groups.items() if g["until"] > self.clock()}
        if action in ("group/create", "group/stop"):
            with self.store.user(owner) as (s, _):
                if action == "group/stop":
                    s["group"] = None
                    return {"closed": True}
                items = cart(s)["items"]
                check(items, "Add a dish before starting a group")
                token = uid()
                key = s["group"] = digest(token)
                until = self.clock() + 1800000
                self.groups[key] = {
                    "owner": owner,
                    "rid": items[0]["restaurant_id"],
                    "until": until,
                }
                return {"token": token, "until": until}
        check(isinstance(b.get("token"), str), "Missing invitation")
        key = digest(b["token"])
        link = self.groups.get(key)
        check(link, "Invitation expired or closed")
        viewer = self.call(owner, "state")["profile"]
        with self.store.user(link["owner"]) as (s, _):
            before = cart(s)["items"]
            check(
                s.get("group") == key and before and before[0]["restaurant_id"] == link["rid"],
                "This bag is closed",
            )
            items = [
                d for d in catalog(s["profile"], restaurant=link["rid"]) if eligible(d, viewer)
            ]
            if action == "group/add":
                check(
                    any(d["id"] == b.get("dish_id") for d in items),
                    "Dish unavailable for this group",
                )
                self.execute(s, "add_to_cart", {"dish_id": b["dish_id"]})
            else:
                check(action == "group/view", "Unknown group action")
            c = cart(s)
            return {
                "restaurant": before[0]["restaurant"],
                "items": items,
                "total": c["total"],
                "until": link["until"],
                "bag": [{k: d[k] for k in ("name", "qty", "price")} for d in c["items"]],
            }
