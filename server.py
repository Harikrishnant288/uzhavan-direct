import base64
import hashlib
import hmac
import json
import mimetypes
import os
import secrets
import sqlite3
import uuid
from datetime import datetime, timedelta
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
UPLOADS_DIR = os.path.join(BASE_DIR, "uploads")
DB_PATH = os.path.join(BASE_DIR, "uzhavan.db")
PORT = int(os.environ.get("PORT", "8000"))

os.makedirs(STATIC_DIR, exist_ok=True)
os.makedirs(UPLOADS_DIR, exist_ok=True)


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def hash_password(password: str, salt: str | None = None) -> tuple[str, str]:
    if salt is None:
        salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return salt, dk.hex()


def verify_password(password: str, salt: str, expected_hex: str) -> bool:
    _, dk_hex = hash_password(password, salt)
    return hmac.compare_digest(dk_hex, expected_hex)


def init_db():
    conn = get_db()
    cur = conn.cursor()
    cur.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            mobile TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            district TEXT DEFAULT '',
            salt TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id)
        );

        CREATE TABLE IF NOT EXISTS listings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            crop TEXT NOT NULL,
            variety TEXT DEFAULT '',
            farmer TEXT NOT NULL,
            place TEXT NOT NULL,
            qty REAL NOT NULL,
            price REAL NOT NULL,
            harvest_date TEXT NOT NULL,
            grade TEXT NOT NULL,
            exp INTEGER NOT NULL DEFAULT 0,
            ex INTEGER NOT NULL DEFAULT 0,
            photo TEXT DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            listing_id INTEGER NOT NULL,
            buyer_name TEXT NOT NULL,
            buyer_type TEXT NOT NULL,
            qty REAL NOT NULL,
            where_to TEXT NOT NULL,
            note TEXT DEFAULT '',
            total_value REAL NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (listing_id) REFERENCES listings(id)
        );

        CREATE TABLE IF NOT EXISTS reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            farmer_name TEXT NOT NULL,
            reviewer_name TEXT NOT NULL,
            rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
            comment TEXT DEFAULT '',
            created_at TEXT NOT NULL
        );
        """
    )

    # Seed initial sample listings if empty
    count = cur.execute("SELECT COUNT(*) FROM listings").fetchone()[0]
    if count == 0:
        today = datetime.now().date()
        samples = [
            ("tomato", "Hybrid", "K. Murugesan", "Pollachi, Coimbatore", 850, 21.0, (today - timedelta(days=1)).isoformat(), "A", 0, 1),
            ("banana", "Nendran", "S. Lakshmi", "Thanjavur", 1200, 44.5, (today - timedelta(days=2)).isoformat(), "A", 1, 1),
            ("turmeric", "Erode finger", "R. Palanisamy", "Erode", 600, 136.0, (today - timedelta(days=6)).isoformat(), "A", 1, 1),
            ("onion", "Small (sambar)", "A. Karthik", "Perambalur", 2000, 29.0, (today - timedelta(days=3)).isoformat(), "B", 0, 1),
            ("moringa", "PKM 1", "M. Selvi", "Dindigul", 300, 38.0, (today - timedelta(days=1)).isoformat(), "A", 1, 1),
            ("ponni", "Raw ponni", "P. Govindan", "Thanjavur", 5000, 46.5, (today - timedelta(days=9)).isoformat(), "A", 0, 1),
            ("groundnut", "TMV 7, shelled", "V. Anbu", "Salem", 900, 88.0, (today - timedelta(days=5)).isoformat(), "B", 1, 1),
        ]
        now_iso = datetime.now().isoformat()
        cur.executemany(
            """
            INSERT INTO listings (crop, variety, farmer, place, qty, price, harvest_date, grade, exp, ex, photo, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)
            """,
            [s + (now_iso,) for s in samples],
        )

        # Seed a few sample reviews
        sample_reviews = [
            ("K. Murugesan", "Anandhi Stores", 5, "Fresh tomatoes, packed well and delivered on time.", now_iso),
            ("S. Lakshmi", "Kaveri Catering", 5, "Consistent Nendran grade A quality every week.", now_iso),
            ("R. Palanisamy", "SpiceRoute Exports", 4, "Good curcumin content and clean drying.", now_iso),
        ]
        cur.executemany(
            "INSERT INTO reviews (farmer_name, reviewer_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)",
            sample_reviews,
        )

    conn.commit()
    conn.close()


def save_photo_data_url(data_url: str) -> str:
    if not data_url or not data_url.startswith("data:image/"):
        return ""
    try:
        header, b64 = data_url.split(",", 1)
        ext = "jpg"
        if "image/png" in header:
            ext = "png"
        elif "image/webp" in header:
            ext = "webp"
        raw = base64.b64decode(b64)
        if len(raw) > 5 * 1024 * 1024:
            return ""
        filename = f"{uuid.uuid4().hex}.{ext}"
        filepath = os.path.join(UPLOADS_DIR, filename)
        with open(filepath, "wb") as f:
            f.write(raw)
        return f"/uploads/{filename}"
    except Exception:
        return ""


class AppHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # Clean concise server logs
        print(f"[{self.address_string()}] {fmt % args}")

    def send_json(self, data, status=200, extra_headers=None):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 8 * 1024 * 1024:
            return None
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def get_session_user(self):
        cookie_hdr = self.headers.get("Cookie", "")
        c = cookies.SimpleCookie()
        c.load(cookie_hdr)
        morsel = c.get("ud_session")
        if not morsel:
            return None
        token = morsel.value
        conn = get_db()
        row = conn.execute(
            """
            SELECT u.id, u.mobile, u.name, u.district, u.role
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = ?
            """,
            (token,),
        ).fetchone()
        conn.close()
        return dict(row) if row else None

    def serve_file(self, directory, rel_path):
        safe_path = os.path.normpath(rel_path).lstrip(os.sep)
        full_path = os.path.abspath(os.path.join(directory, safe_path))
        if not full_path.startswith(os.path.abspath(directory)) or not os.path.isfile(full_path):
            self.send_error(404, "Not found")
            return
        ctype, _ = mimetypes.guess_type(full_path)
        if not ctype:
            ctype = "application/octet-stream"
        with open(full_path, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/auth/me":
            user = self.get_session_user()
            self.send_json({"user": user})
            return

        if path == "/api/listings":
            qs = parse_qs(parsed.query)
            q = (qs.get("q", [""])[0]).strip().lower()
            district = (qs.get("district", [""])[0]).strip().lower()
            cat = (qs.get("category", ["All"])[0]).strip()
            sort = (qs.get("sort", ["new"])[0]).strip()

            conn = get_db()
            rows = conn.execute(
                """
                SELECT l.*,
                       COALESCE(AVG(r.rating), 0) AS avg_rating,
                       COUNT(r.id) AS review_count
                FROM listings l
                LEFT JOIN reviews r ON r.farmer_name = l.farmer
                GROUP BY l.id
                """
            ).fetchall()
            conn.close()

            items = []
            for row in rows:
                item = {
                    "id": row["id"],
                    "crop": row["crop"],
                    "variety": row["variety"],
                    "farmer": row["farmer"],
                    "place": row["place"],
                    "qty": row["qty"],
                    "price": row["price"],
                    "date": row["harvest_date"],
                    "grade": row["grade"],
                    "exp": bool(row["exp"]),
                    "ex": bool(row["ex"]),
                    "photo": row["photo"],
                    "avgRating": round(float(row["avg_rating"]), 1),
                    "reviewCount": int(row["review_count"]),
                }
                if q:
                    hay = f"{item['crop']} {item['variety']} {item['farmer']} {item['place']}".lower()
                    if q not in hay:
                        continue
                if district and district not in item["place"].lower():
                    continue
                if cat == "Export-ready" and not item["exp"]:
                    continue
                items.append(item)

            if sort == "low":
                items.sort(key=lambda x: x["price"])
            elif sort == "qty":
                items.sort(key=lambda x: x["qty"], reverse=True)
            else:
                items.sort(key=lambda x: (x["date"], x["id"]), reverse=True)

            self.send_json({"listings": items})
            return

        if path == "/api/requests":
            conn = get_db()
            rows = conn.execute(
                """
                SELECT r.*, l.crop, l.farmer
                FROM requests r
                JOIN listings l ON l.id = r.listing_id
                ORDER BY r.id DESC
                LIMIT 50
                """
            ).fetchall()
            conn.close()
            self.send_json({"requests": [dict(r) for r in rows]})
            return

        if path.startswith("/api/farmers/"):
            farmer_name = urlparse(self.path).path[len("/api/farmers/"):]
            from urllib.parse import unquote
            farmer_name = unquote(farmer_name).strip()
            conn = get_db()
            reviews = conn.execute(
                "SELECT reviewer_name, rating, comment, created_at FROM reviews WHERE farmer_name = ? ORDER BY id DESC",
                (farmer_name,),
            ).fetchall()
            listings = conn.execute(
                "SELECT id, crop, variety, place, qty, price, harvest_date, grade, exp FROM listings WHERE farmer = ? ORDER BY id DESC",
                (farmer_name,),
            ).fetchall()
            conn.close()
            avg = round(sum(r["rating"] for r in reviews) / len(reviews), 1) if reviews else 0.0
            self.send_json(
                {
                    "farmer": farmer_name,
                    "avgRating": avg,
                    "reviewCount": len(reviews),
                    "reviews": [dict(r) for r in reviews],
                    "listings": [dict(l) for l in listings],
                }
            )
            return

        if path.startswith("/uploads/"):
            self.serve_file(UPLOADS_DIR, path[len("/uploads/"):])
            return

        if path == "/" or path == "/index.html":
            self.serve_file(STATIC_DIR, "index.html")
            return

        self.serve_file(STATIC_DIR, path.lstrip("/"))

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        data = self.read_json()
        if data is None:
            self.send_json({"error": "Invalid JSON body"}, 400)
            return

        if path == "/api/auth/signup":
            mobile = str(data.get("mobile", "")).strip()
            name = str(data.get("name", "")).strip()
            password = str(data.get("password", ""))
            district = str(data.get("district", "")).strip()
            if not mobile or len(mobile) != 10 or not mobile.isdigit() or mobile[0] not in "6789":
                self.send_json({"error": "Enter a 10-digit Indian mobile number."}, 400)
                return
            if not name:
                self.send_json({"error": "Enter your name."}, 400)
                return
            if len(password) < 6:
                self.send_json({"error": "Password needs at least 6 characters."}, 400)
                return

            salt, pw_hash = hash_password(password)
            conn = get_db()
            try:
                cur = conn.execute(
                    "INSERT INTO users (mobile, name, district, salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (mobile, name, district, salt, pw_hash, datetime.now().isoformat()),
                )
                user_id = cur.lastrowid
                token = secrets.token_urlsafe(32)
                conn.execute(
                    "INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)",
                    (token, user_id, datetime.now().isoformat()),
                )
                conn.commit()
            except sqlite3.IntegrityError:
                conn.close()
                self.send_json({"error": "This number already has an account. Log in instead."}, 409)
                return
            conn.close()

            user = {"id": user_id, "mobile": mobile, "name": name, "district": district, "role": ""}
            self.send_json(
                {"user": user},
                201,
                [("Set-Cookie", f"ud_session={token}; Path=/; HttpOnly; SameSite=Lax")],
            )
            return

        if path == "/api/auth/login":
            mobile = str(data.get("mobile", "")).strip()
            password = str(data.get("password", ""))
            conn = get_db()
            row = conn.execute("SELECT * FROM users WHERE mobile = ?", (mobile,)).fetchone()
            if not row or not verify_password(password, row["salt"], row["password_hash"]):
                conn.close()
                self.send_json({"error": "Mobile number or password is not right."}, 401)
                return
            token = secrets.token_urlsafe(32)
            conn.execute(
                "INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)",
                (token, row["id"], datetime.now().isoformat()),
            )
            conn.commit()
            conn.close()
            user = {
                "id": row["id"],
                "mobile": row["mobile"],
                "name": row["name"],
                "district": row["district"],
                "role": row["role"],
            }
            self.send_json(
                {"user": user},
                200,
                [("Set-Cookie", f"ud_session={token}; Path=/; HttpOnly; SameSite=Lax")],
            )
            return

        if path == "/api/auth/logout":
            cookie_hdr = self.headers.get("Cookie", "")
            c = cookies.SimpleCookie()
            c.load(cookie_hdr)
            if "ud_session" in c:
                conn = get_db()
                conn.execute("DELETE FROM sessions WHERE token = ?", (c["ud_session"].value,))
                conn.commit()
                conn.close()
            self.send_json(
                {"ok": True},
                200,
                [("Set-Cookie", "ud_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax")],
            )
            return

        if path == "/api/auth/role":
            user = self.get_session_user()
            if not user:
                self.send_json({"error": "Not logged in"}, 401)
                return
            role = str(data.get("role", ""))
            if role not in ("seller", "buyer"):
                self.send_json({"error": "Invalid role"}, 400)
                return
            conn = get_db()
            conn.execute("UPDATE users SET role = ? WHERE id = ?", (role, user["id"]))
            conn.commit()
            conn.close()
            user["role"] = role
            self.send_json({"user": user})
            return

        if path == "/api/listings":
            user = self.get_session_user()
            crop = str(data.get("crop", "")).strip()
            variety = str(data.get("variety", "")).strip()
            farmer = str(data.get("farmer", "")).strip()
            place = str(data.get("place", "")).strip()
            harvest_date = str(data.get("date", "")).strip()
            grade = str(data.get("grade", "A")).strip()
            exp = 1 if data.get("exp") else 0
            try:
                qty = float(data.get("qty", 0))
                price = float(data.get("price", 0))
            except (TypeError, ValueError):
                self.send_json({"error": "Invalid quantity or price."}, 400)
                return
            if not crop or not farmer or not place or not harvest_date or qty <= 0 or price <= 0:
                self.send_json({"error": "Fill in all required listing fields."}, 400)
                return

            photo_url = save_photo_data_url(str(data.get("photo", "")))
            conn = get_db()
            cur = conn.execute(
                """
                INSERT INTO listings (user_id, crop, variety, farmer, place, qty, price, harvest_date, grade, exp, ex, photo, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
                """,
                (
                    user["id"] if user else None,
                    crop,
                    variety,
                    farmer,
                    place,
                    qty,
                    price,
                    harvest_date,
                    grade,
                    exp,
                    photo_url,
                    datetime.now().isoformat(),
                ),
            )
            listing_id = cur.lastrowid
            conn.commit()
            conn.close()
            self.send_json(
                {
                    "listing": {
                        "id": listing_id,
                        "crop": crop,
                        "variety": variety,
                        "farmer": farmer,
                        "place": place,
                        "qty": qty,
                        "price": price,
                        "date": harvest_date,
                        "grade": grade,
                        "exp": bool(exp),
                        "ex": False,
                        "photo": photo_url,
                        "avgRating": 0.0,
                        "reviewCount": 0,
                    }
                },
                201,
            )
            return

        if path == "/api/requests":
            try:
                listing_id = int(data.get("listingId", 0))
                qty = float(data.get("qty", 0))
            except (TypeError, ValueError):
                self.send_json({"error": "Invalid listing or quantity."}, 400)
                return
            buyer_name = str(data.get("buyerName", "")).strip()
            buyer_type = str(data.get("buyerType", "")).strip()
            where_to = str(data.get("whereTo", "")).strip()
            note = str(data.get("note", "")).strip()
            if not listing_id or not buyer_name or not where_to or qty <= 0:
                self.send_json({"error": "Fill in your name, quantity, and delivery place."}, 400)
                return

            conn = get_db()
            listing = conn.execute("SELECT * FROM listings WHERE id = ?", (listing_id,)).fetchone()
            if not listing:
                conn.close()
                self.send_json({"error": "Listing not found."}, 404)
                return
            if qty > listing["qty"]:
                conn.close()
                self.send_json({"error": f"This farmer has {listing['qty']:g} kg. Ask for that much or less."}, 400)
                return

            total_val = round(qty * listing["price"], 2)
            cur = conn.execute(
                """
                INSERT INTO requests (listing_id, buyer_name, buyer_type, qty, where_to, note, total_value, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (listing_id, buyer_name, buyer_type, qty, where_to, note, total_val, datetime.now().isoformat()),
            )
            req_id = cur.lastrowid
            conn.commit()
            conn.close()
            self.send_json(
                {
                    "request": {
                        "id": req_id,
                        "listing_id": listing_id,
                        "crop": listing["crop"],
                        "farmer": listing["farmer"],
                        "buyer_name": buyer_name,
                        "buyer_type": buyer_type,
                        "qty": qty,
                        "where_to": where_to,
                        "note": note,
                        "total_value": total_val,
                    }
                },
                201,
            )
            return

        if path == "/api/reviews":
            farmer_name = str(data.get("farmerName", "")).strip()
            reviewer_name = str(data.get("reviewerName", "")).strip()
            comment = str(data.get("comment", "")).strip()
            try:
                rating = int(data.get("rating", 0))
            except (TypeError, ValueError):
                rating = 0
            if not farmer_name or not reviewer_name or rating < 1 or rating > 5:
                self.send_json({"error": "Provide farmer name, your name, and a rating from 1 to 5."}, 400)
                return
            conn = get_db()
            conn.execute(
                "INSERT INTO reviews (farmer_name, reviewer_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)",
                (farmer_name, reviewer_name, rating, comment, datetime.now().isoformat()),
            )
            conn.commit()
            conn.close()
            self.send_json({"ok": True}, 201)
            return

        self.send_json({"error": "Unknown endpoint"}, 404)


if __name__ == "__main__":
    init_db()
    print(f"Uzhavan Direct running at http://0.0.0.0:{PORT}")
    ThreadingHTTPServer(("0.0.0.0", PORT), AppHandler).serve_forever()
