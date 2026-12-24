"""One typed MCP server, shared by HTTP and the internal assistant."""

from contextvars import ContextVar
from datetime import UTC, datetime
from typing import Literal

from mcp.server.lowlevel import Server
from mcp.types import Tool
from pydantic import BaseModel, ConfigDict, Field

from .catalog import check, eligible, restaurants

principal = ContextVar("twiggy_principal")


class Args(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Search(Args):
    request: str | None = Field(None, min_length=1, max_length=500)
    query: str | None = None
    city: str | None = None
    cuisine: str | None = None
    veg: bool | None = None
    diet: Literal["nonveg", "veg", "jain", "egg", "eggetarian"] | None = None
    allergens: list[str] | None = None
    max_price: float | None = Field(None, ge=0)
    min_rating: float | None = Field(None, ge=0, le=5)
    max_eta_minutes: float | None = Field(None, ge=0)
    min_spice: int | None = Field(None, ge=0, le=5)
    max_spice: int | None = Field(None, ge=0, le=5)


class MenuArgs(Args):
    restaurant_id: str


class Add(Args):
    dish_id: str
    restaurant_id: str | None = None
    quantity: int | None = Field(None, ge=0, le=99)
    qty: int | None = Field(None, ge=0, le=99)
    mode: Literal["add", "set"] = "add"
    request: str | None = Field(None, min_length=1, max_length=500)
    replace_dish_id: str | None = None


class Review(Args):
    address: str | None = Field(None, min_length=5, max_length=200)


class Confirm(Args):
    confirmation_id: str = Field(min_length=1)


class OrderId(Args):
    order_id: str


class Dish(BaseModel):
    id: str
    name: str
    restaurant_id: str
    restaurant: str
    cuisine: str
    price: int
    rating: float
    prep_minutes: int
    eta: int
    veg_type: str
    jain_friendly: bool
    allergens: list[str]
    spice_level: int
    open: bool


class MenuItem(Dish):
    eligible: bool


class Line(Dish):
    qty: int


class Restaurant(BaseModel):
    id: str
    name: str
    city: str
    cuisine: str
    rating: float
    is_open: bool
    open_hours: str
    lat: float
    lng: float
    price_band: int


class Match(Restaurant):
    eta: int
    min_price: int
    dishes: list[Dish]


class Menu(BaseModel):
    restaurant: Restaurant
    dishes: list[MenuItem]


class Recommendations(BaseModel):
    items: list[Dish]
    message: str
    kind: str
    qty: int | None = None
    profile: dict | None = None


class Results(BaseModel):
    restaurants: list[Match]
    recommendations: Recommendations | None = None


class Cart(BaseModel):
    items: list[Line]
    total: int
    eta: int
    double: bool


class Checkout(Cart):
    city: str
    address: str
    requires_confirmation: bool
    confirmation_id: str | None = None
    expires_at: str | None = None
    stage: int | None = None
    order_id: str | None = None
    status: str | None = None
    placed_at: str | None = None
    can_cancel: bool | None = None


class Preview(Checkout):
    confirmation_id: str
    expires_at: str
    stage: int


class Receipt(Cart):
    order_id: str
    address: str
    city: str
    placed_at: str
    status: Literal["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]
    can_cancel: bool


specs = {
    "search_restaurants": (
        Search,
        Results,
        "Search open kitchens by filters, or supply request alone for a meal recommendation.",
    ),
    "get_menu": (MenuArgs, Menu, "Read a restaurant menu. Check eligible before adding."),
    "add_to_cart": (
        Add,
        Cart,
        "Add quantity portions. Use mode set for quantity edits, set zero to remove, or replace_dish_id for a swap.",
    ),
    "view_cart": (Args, Cart, "Show bag, rupee total and estimated minutes."),
    "preview_order": (
        Review,
        Preview,
        "Show this summary and ask for explicit approval. Valid five minutes.",
    ),
    "place_order": (
        Confirm,
        Checkout,
        "Only after approval. If requires_confirmation is true, ask again using the new ID.",
    ),
    "track_order": (OrderId, Receipt, "Track one of your orders."),
    "cancel_order": (
        OrderId,
        Receipt,
        "Cancel your order only when requested, before preparation.",
    ),
}


def iso(ms):
    return datetime.fromtimestamp(ms / 1000, UTC).isoformat()


def execute(service, s, name, b):
    def api(action, **data):
        return service.execute(s, action, data)

    if name == "search_restaurants":
        return api(name, **b)
    if name == "get_menu":
        p = s["profile"]
        items = api(name, **b)
        r = restaurants[b["restaurant_id"]]
        for d in items:
            d["eligible"] = (
                d["open"]
                and r["city"] == p["city"]
                and eligible(d, p)
                and (not p["budget"] or d["price"] <= p["budget"])
            )
        return {"restaurant": r, "dishes": items}
    if name == "view_cart":
        return api("state")["cart"]
    if name == "add_to_cart":
        check(not ("qty" in b and "quantity" in b), "Provide quantity once")
        replace = b.get("replace_dish_id")
        if replace:
            check(b["mode"] == "add" and replace != b["dish_id"], "Invalid replacement")
            api("quantity", dish_id=replace, qty=0)
        c = api(
            "quantity" if b["mode"] == "set" else name,
            dish_id=b["dish_id"],
            qty=b.get("quantity", b.get("qty", 1)),
            request=b.get("request"),
        )["cart"]
        check(
            not b.get("restaurant_id")
            or not c["items"]
            or c["items"][0]["restaurant_id"] == b["restaurant_id"],
            "Incorrect restaurant",
        )
        return c
    if name in ("preview_order", "place_order"):
        result = (
            api("review", **b)
            if name == "preview_order"
            else api("confirm", token=b["confirmation_id"], confirm=True)
        )
        if "order" not in result:
            return dict(
                result,
                confirmation_id=result["token"],
                expires_at=iso(result["expires"]),
                requires_confirmation=True,
            )
        order = result["order"]
    else:
        order = api(name, **b)
    return dict(
        order, order_id=order["id"], placed_at=iso(order["time"]), requires_confirmation=False
    )


def build_server(service):
    server = Server("twiggy-genie", version="2.0.0")
    definitions = [
        Tool(
            name=k,
            description=desc,
            inputSchema=i.model_json_schema(),
            outputSchema=o.model_json_schema(),
        )
        for k, (i, o, desc) in specs.items()
    ]

    @server.list_tools()
    async def list_tools():
        return definitions

    @server.call_tool()
    async def call_tool(name, arguments):
        inputs, outputs, _ = specs[name]
        b = inputs.model_validate(arguments).model_dump(exclude_none=True)
        return await service.store.run(invoke, principal.get(), name, b, outputs)

    def invoke(owner, name, b, outputs):
        with service.store.user(owner) as (s, _):
            result = execute(service, s, name, b)
            return outputs.model_validate(result).model_dump(exclude_none=True)

    return server
