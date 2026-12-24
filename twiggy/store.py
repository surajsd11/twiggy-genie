"""Shared account and cart transactions for SQLite and PostgreSQL."""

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
    def __init__(self, path, clock=now, *, database_url=None):
        self.clock = clock
        self.attempts = {}
        self.hash_slots = asyncio.Semaphore(2)
        self.postgres = database_url is not None
        if self.postgres:
            from .postgres import Postgres

            self.db = Postgres(database_url)
            return
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
  PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,salt TEXT,password BLOB,data TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS credentials(digest TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),kind TEXT,expires INTEGER);
  """)

    async def run(self, fn, *args):
        if self.postgres:
            return await asyncio.to_thread(fn, *args)
        return fn(*args)

    def create(self, data, email=None, salt=None, key=None):
        owner = uid()
        inserted = self.db.execute(
            "INSERT INTO users VALUES(?,?,?,?,?) ON CONFLICT(email) DO NOTHING",
            (owner, email, salt, key, json.dumps(data)),
        )
        check(inserted.rowcount == 1, "Email already registered")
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
    def transaction(self):
        if self.postgres:
            with self.db.transaction():
                yield
            return
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.db.commit()
        except BaseException:
            self.db.rollback()
            raise

    @contextmanager
    def user(self, owner):
        with self.transaction():
            query = "SELECT data,email FROM users WHERE id=?"
            if self.postgres:
                query += " FOR UPDATE"
            row = self.db.execute(query, (owner,)).fetchone()
            check(row, "Sign in again", 401)
            state = json.loads(row[0])
            before = json.dumps(state)
            yield state, row[1]
            after = json.dumps(state)
            if before != after:
                self.db.execute("UPDATE users SET data=? WHERE id=?", (after, owner))

    def personal_token(self, owner):
        with self.user(owner) as (_, email):
            check(email, "Sign in first", 401)
            self.db.execute("DELETE FROM credentials WHERE user_id=? AND kind='mcp'", (owner,))
            return self.issue(owner, "mcp")

    async def browser(self, cookie, action, b):
        owner = await self.run(self.resolve, cookie, "web") if cookie else None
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
            row = await self.run(self.account, email)
            salt = row[2] if row else secrets.token_hex(16)
            async with self.hash_slots:
                key = await asyncio.to_thread(derive, password, salt)
            if action == "login":
                check(
                    row and hmac.compare_digest(key, row[1]),
                    "Invalid email or password",
                    401,
                )
                owner = row[0]
            else:
                check(not row, "Email already registered")
                state = fresh()
                if owner and self.resolve(cookie, "web") == owner:
                    with self.user(owner) as (guest, registered):
                        if not registered:
                            state = {**guest, "pending": None, "group": None}
                owner = await self.run(self.create, state, email, salt, key)
        elif action == "logout":
            owner = await self.run(self.create, fresh())
        elif owner:
            return owner, None
        else:
            legacy = (
                self.db.execute("SELECT data FROM sessions WHERE id=?", (cookie,)).fetchone()
                if len(cookie) == 36
                else None
            )
            owner = await self.run(self.create, json.loads(legacy[0]) if legacy else fresh())
            if legacy:
                self.db.execute("DELETE FROM sessions WHERE id=?", (cookie,))
        return owner, await self.run(self.rotate, owner, cookie)

    def account(self, email):
        return self.db.execute(
            "SELECT id,password,salt FROM users WHERE email=?", (email,)
        ).fetchone()

    def rotate(self, owner, cookie):
        with self.transaction():
            if cookie:
                self.db.execute(
                    "DELETE FROM credentials WHERE digest=? AND kind='web'", (digest(cookie),)
                )
            return self.issue(owner, "web")
