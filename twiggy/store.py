"""Compatible SQLite storage. No network awaits inside a user transaction."""

import asyncio
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import time
import uuid
from contextlib import contextmanager

from .catalog import check, profile

DAY = 86400000


def now():
    return int(time.time() * 1000)


def uid():
    return str(uuid.uuid4())


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def derive(password, salt):
    return hashlib.scrypt(
        password.encode(), salt=salt.encode(), n=32768, r=8, p=3, maxmem=64 * 1024 * 1024, dklen=64
    )


def fresh(p=None):
    return {"profile": profile({} if p is None else p), "lines": {}, "orders": []}


class Store:
    def __init__(self, path, clock=now):
        self.clock = clock
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
  PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,salt TEXT,password BLOB,data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS credentials(digest TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),kind TEXT,expires INTEGER);
  """)
        self.attempts = {}
        self.hash_slots = asyncio.Semaphore(2)

    def create(self, data, email=None, salt=None, key=None):
        owner = uid()
        self.db.execute(
            "INSERT INTO users VALUES(?,?,?,?,?)", (owner, email, salt, key, json.dumps(data))
        )
        return owner

    def issue(self, owner, kind):
        token = secrets.token_hex(32)
        self.db.execute(
            "INSERT INTO credentials VALUES(?,?,?,?)",
            (digest(token), owner, kind, self.clock() + DAY * (30 if kind == "web" else 1)),
        )
        return token

    def resolve(self, token, kind):
        row = self.db.execute(
            "SELECT user_id FROM credentials WHERE digest=? AND kind=? AND expires>?",
            (digest(token), kind, self.clock()),
        ).fetchone()
        return row[0] if row else None

    @contextmanager
    def user(self, owner):
        self.db.execute("BEGIN IMMEDIATE")
        try:
            row = self.db.execute("SELECT data,email FROM users WHERE id=?", (owner,)).fetchone()
            check(row, "Sign in again", 401)
            state = json.loads(row["data"])
            before = json.dumps(state)
            yield state, row["email"]
            after = json.dumps(state)
            if before != after:
                self.db.execute("UPDATE users SET data=? WHERE id=?", (after, owner))
            self.db.commit()
        except BaseException:
            self.db.rollback()
            raise

    def personal_token(self, owner):
        with self.user(owner) as (_, email):
            check(email, "Sign in first", 401)
            self.db.execute("DELETE FROM credentials WHERE user_id=? AND kind='mcp'", (owner,))
            return self.issue(owner, "mcp")

    async def browser(self, cookie, action, b):
        owner = self.resolve(cookie, "web")
        if action in ("signup", "login"):
            email = b.get("email")
            check(
                isinstance(email, str)
                and len(email) <= 254
                and re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email.strip()),
                "Enter a valid email",
            )
            email = email.strip().lower()
            password = b.get("password")
            check(
                isinstance(password, str) and 10 <= len(password) <= 128, "Use 10 to 128 characters"
            )
            now = self.clock()
            self.attempts = {k: v for k, v in self.attempts.items() if v[0] > now}
            bucket = self.attempts.setdefault(email, [now + 60000, 0])
            bucket[1] += 1
            check(bucket[1] <= 8, "Try again in a minute", 429)
            row = self.db.execute(
                "SELECT id,password,salt FROM users WHERE email=?", (email,)
            ).fetchone()
            salt = row["salt"] if row else secrets.token_hex(16)
            async with self.hash_slots:
                key = await asyncio.to_thread(derive, password, salt)
            if action == "login":
                check(
                    row and hmac.compare_digest(key, row["password"]),
                    "Invalid email or password",
                    401,
                )
                owner = row["id"]
            else:
                check(
                    not self.db.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone(),
                    "Email already registered",
                )
                state = fresh()
                if owner and self.resolve(cookie, "web") == owner:
                    with self.user(owner) as (guest, registered):
                        if not registered:
                            state = {**guest, "pending": None, "group": None}
                owner = self.create(state, email, salt, key)
        elif action == "logout":
            owner = self.create(fresh())
        elif owner:
            return owner, None
        else:
            legacy = (
                self.db.execute("SELECT data FROM sessions WHERE id=?", (cookie,)).fetchone()
                if len(cookie) == 36
                else None
            )
            owner = self.create(json.loads(legacy[0]) if legacy else fresh())
            if legacy:
                self.db.execute("DELETE FROM sessions WHERE id=?", (cookie,))
        self.db.execute("DELETE FROM credentials WHERE digest=? AND kind='web'", (digest(cookie),))
        return owner, self.issue(owner, "web")
