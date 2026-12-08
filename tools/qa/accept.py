"""Emulator acceptance run for Taarak QA (test billing) against the local backend on :8787.

Usage: start the backend with backend/.env.dev (PLAY_MODE=fake, DEV_LOGIN_ENABLED=true, PORT=8787), boot an
emulator, build `gradlew assembleQa -PTAARAK_QA_BILLING_MODE=fake -PTAARAK_QA_API_BASE_URL=http://10.0.2.2:8787`,
then run `python tools/qa/seed.py` once and `python tools/qa/accept.py`.

Each step prints PASS/FAIL with evidence. Screens are saved for the store and the report.
"""
import base64
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from ui import adb, bounds, exists, find, key, nodes, shot, tap, texts, type_text  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PKG = "app.taarak.kundali.qa"
APK = os.path.join(ROOT, "apps", "mobile", "android", "app", "build", "outputs", "apk", "qa", "app-qa.apk")
API = os.environ.get("TAARAK_QA_API", "http://localhost:8787")
OUT = os.path.join(ROOT, "store", "screenshots")
EVID = os.path.join(os.path.dirname(__file__), "out")
os.makedirs(OUT, exist_ok=True)
os.makedirs(EVID, exist_ok=True)
JWT_SECRET = next(l.split("=", 1)[1] for l in open(os.path.join(ROOT, "backend", ".env.dev")).read().splitlines() if l.startswith("JWT_SECRET="))

results = []


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f" — {detail}" if detail else ""), flush=True)


def http(method, path, body=None, token=None, raw=False):
    req = urllib.request.Request(API + path, method=method)
    if body is not None:
        req.data = json.dumps(body).encode()
        req.add_header("content-type", "application/json")
    if token:
        req.add_header("authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            data = r.read()
            return r.status, (data if raw else json.loads(data or b"null"))
    except urllib.error.HTTPError as e:
        data = e.read()
        try:
            return e.code, json.loads(data)
        except Exception:
            return e.code, data


def login(email):
    s, r = http("POST", "/v1/auth/dev", {"email": email, "name": email.split("@")[0]})
    assert s == 200, (s, r)
    return r["accessToken"]


def launch():
    adb("shell", "am", "start", "-W", "-n", f"{PKG}/app.taarak.kundali.MainActivity")
    time.sleep(3)


def kill():
    adb("shell", "am", "force-stop", PKG)
    time.sleep(1)


def swipe_up():
    adb("shell", "input", "swipe", "540", "1700", "540", "700", "300")
    time.sleep(0.8)


def swipe_down():
    adb("shell", "input", "swipe", "540", "700", "540", "1700", "300")
    time.sleep(0.8)


def scroll_to(rid=None, contains=None, tries=8):
    for _ in range(tries):
        if exists(rid=rid, contains=contains):
            return find(rid=rid, contains=contains)
        swipe_up()
    return find(rid=rid, contains=contains, timeout=2)


def hide_keyboard():
    # Only press Back while the IME window is actually visible, otherwise Back would leave the screen.
    if b"mImeWindowVis=3" in adb("shell", "dumpsys", "input_method"):
        key(4)


def field(rid, value):
    """Clear and type into a text field, retyping when a slow emulator drops keystrokes."""
    for _ in range(4):
        tap(rid=rid, timeout=40)
        adb("shell", "input", "keyevent", "KEYCODE_MOVE_END")
        adb("shell", "input", "keyevent", *(["67"] * 40))
        type_text(value)
        time.sleep(1)
        if find(rid=rid).get("text") == value:
            return
    raise RuntimeError(f"could not type into {rid}")


def sign_in(email):
    field("dev-email", email)
    hide_keyboard()
    tap(rid="dev-sign-in")
    find(rid="new-kundali", timeout=60)
    time.sleep(3)  # let the list load


def create_kundali(name, dd, mm, yyyy, hh, mi, pm, city_query, city_name):
    tap(rid="new-kundali")
    field("name", name)
    field("dob-dd", dd)
    field("dob-mm", mm)
    field("dob-yyyy", yyyy)
    field("tob-hh", hh)
    field("tob-mm", mi)
    hide_keyboard()
    tap(rid="tob-pm" if pm else "tob-am")
    scroll_to(rid="city-search")
    field("city-search", city_query)
    time.sleep(2.5)
    hide_keyboard()
    tap(rid=f"city-{city_name}", timeout=20)
    find(rid="confirm-city", timeout=20)
    return_shot = os.path.join(OUT, f"confirm-city-{name.lower()}.png")
    shot(return_shot)
    tap(rid="confirm-city-yes")
    scroll_to(rid="generate")
    tap(rid="generate")
    find(rid="fact-lagna", timeout=60)


def label(n):
    parts = []
    for c in n.iter("node"):
        for a in ("text", "content-desc"):
            v = c.get(a)
            if v and v not in parts:
                parts.append(v)
    return " ".join(parts)


def _box(n):
    import re as _re
    return tuple(map(int, _re.findall(r"\d+", n.get("bounds"))))


def fact(rid):
    # Text children are not nested under the card in the dump, so collect texts inside its bounds.
    root_nodes = nodes()
    card = next(n for n in root_nodes if n.get("resource-id") == rid)
    x1, y1, x2, y2 = _box(card)
    inside = [n.get("text") for n in root_nodes if n.get("text") and (lambda b: b[0] >= x1 and b[1] >= y1 and b[2] <= x2 and b[3] <= y2)(_box(n))]
    return " ".join(inside)


def back_to_list():
    for _ in range(4):
        if exists(rid="new-kundali"):
            return
        if exists(rid="tab-kundali"):
            tap(rid="tab-kundali")
            continue
        key(4)
        time.sleep(1)


def open_kundali(name):
    back_to_list()
    tap(rid=f"kundali-{name}", timeout=40)
    find(rid="fact-lagna", timeout=30)


def export_card_text():
    n = scroll_to(rid="export-pdf")
    time.sleep(1.5)  # the card fetches the Play price asynchronously
    return label(find(rid="export-pdf"))


def kundali_access(token, name):
    s, r = http("GET", "/v1/kundalis", token=token)
    for k in r["items"]:
        if k["name"] == name:
            return k["id"], k["report"]["access"]
    raise KeyError(name)


def rtdn(notification):
    data = base64.b64encode(json.dumps({"version": "1.0", "packageName": "app.taarak.kundali", **notification}).encode()).decode()
    return http("POST", "/v1/billing/rtdn", {"message": {"data": data, "messageId": str(time.time_ns())}}, token=JWT_SECRET)


def downloads_has(prefix):
    out = adb("shell", "ls", "/sdcard/Download/", check=False).decode(errors="replace")
    return [l for l in out.split() if l.startswith(prefix)]


def main():
    email = f"tester.{int(time.time())}@example.test"
    other = f"other.{int(time.time())}@example.test"

    # ---- fresh install ----
    adb("uninstall", PKG, check=False)
    adb("install", "-r", APK)
    adb("shell", "rm", "-f", "/sdcard/Download/Taarak-*")
    launch()
    shot(os.path.join(OUT, "01-sign-in.png"))
    sign_in(email)
    check("Sign in (dev login, QA build)", True, email)

    # ---- Kundali A and B ----
    create_kundali("Asha", "15", "8", "1990", "6", "30", False, "Delhi", "Delhi")
    lagna, moon, nak = fact("fact-lagna"), fact("fact-moon"), fact("fact-nakshatra")
    shot(os.path.join(OUT, "03-kundali-chart.png"))
    check("Kundali A created; chart matches Swiss reference (Simha Lagna, Vrishabha Moon, Rohini pada 2)",
          "Simha" in lagna and "Vrishabha" in moon and "Rohini" in nak and "2" in nak, f"{lagna} | {moon} | {nak}")
    swipe_up(); swipe_up()
    shot(os.path.join(OUT, "04-planets-dasha.png"))
    back_to_list()
    create_kundali("Ravi", "10", "5", "1943", "10", "00", False, "Mumbai", "Mumbai")
    back_to_list()
    shot(os.path.join(OUT, "02-kundali-list.png"))

    token = login(email)
    a_id, a_access = kundali_access(token, "Asha")
    b_id, b_access = kundali_access(token, "Ravi")
    check("A and B saved, both locked", a_access == "locked" and b_access == "locked", f"A={a_access} B={b_access}")

    # PDF is not downloadable before payment
    s, _ = http("GET", f"/v1/kundalis/{a_id}/pdf?lang=en", token=token, raw=True)
    check("Locked PDF download refused by server", s == 402, f"HTTP {s}")

    # ---- Buy A, kill the app immediately after payment ----
    open_kundali("Asha")
    card = export_card_text()
    check("A export card shows price", "₹100" in card, card)
    tap(rid="export-pdf")
    find(rid="export-sheet")
    time.sleep(1.5)
    price = find(rid="price").get("text")
    sheet_texts = " ".join(texts())
    shot(os.path.join(OUT, "05-export-sheet.png"))
    check("Export sheet shows price and what the purchase unlocks", price.startswith("₹100") and "PDF" in sheet_texts, price)
    # Double-tap Buy: only one Play sheet may open.
    n = find(rid="buy")
    x, y = bounds(n)
    adb("shell", f"input tap {x} {y}; input tap {x} {y}")
    find(rid="fake-play-sheet", timeout=15)
    shot(os.path.join(OUT, "06-test-play-sheet.png"))
    # The app dies while the Play sheet is open; Play then completes the payment without the app
    # ever receiving onPurchasesUpdated. Test Play completes it server-side with the same
    # obfuscated ids the app attached (from /v1/billing/prepare).
    kill()
    s_p, prep = http("POST", "/v1/billing/prepare", {"kundaliId": a_id}, token=token)
    http("POST", "/dev/play/purchase", {"productId": prep["productId"], "obfuscatedAccountId": prep["obfuscatedAccountId"],
                                        "obfuscatedProfileId": prep["obfuscatedProfileId"], "pending": False}, token=token)
    s, owned = http("GET", "/dev/play/owned", token=token)
    _, a_access = kundali_access(token, "Asha")
    tokens_a = [o for o in owned["items"] if o["obfuscatedProfileId"] == a_id]
    check("Paid while the app was closed: purchase exists at Play, unconsumed, report still locked", len(tokens_a) == 1 and a_access == "locked",
          f"owned={len(tokens_a)} access={a_access}")

    # ---- Reopen: recovery verifies, unlocks, consumes ----
    launch()
    time.sleep(4)
    open_kundali("Asha")
    scroll_to(rid="download-pdf")
    _, a_access = kundali_access(token, "Asha")
    s, owned = http("GET", "/dev/play/owned", token=token)
    check("After reopen A is unlocked and the purchase consumed", a_access == "unlocked" and len(owned["items"]) == 0,
          f"access={a_access} unconsumed={len(owned['items'])}")
    check("Download PDF and Share PDF shown", exists(rid="download-pdf") and exists(rid="share-pdf"))
    shot(os.path.join(OUT, "07-unlocked.png"))
    tap(rid="download-pdf")
    find(contains="Download", timeout=30)
    time.sleep(3)
    files = downloads_has("Taarak-Kundali-Asha")
    check("A's PDF downloaded and saved to Downloads", len(files) >= 1, ", ".join(files))
    tap(rid="share-pdf")
    time.sleep(2.5)
    share_ok = b"chooser" in adb("shell", "dumpsys", "activity", "activities").lower() or exists(contains="Share")
    shot(os.path.join(EVID, "share-sheet.png"))
    check("Share PDF opens the Android share sheet", share_ok)
    key(4)

    # ---- Interrupted download, then free retry ----
    adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
    adb("shell", "svc", "wifi", "disable", check=False)
    adb("shell", "svc", "data", "disable", check=False)
    for _ in range(20):  # wait until the host is really unreachable from the device
        if adb("shell", "ping", "-c", "1", "-W", "1", "10.0.2.2", check=False).find(b" 0% packet loss") < 0:
            break
        time.sleep(1)
    tap(rid="pdf-hi")
    tap(rid="download-pdf")
    failed = False
    end = time.time() + 60
    while time.time() < end and not failed:  # the error banner renders below the buttons, often off screen
        try:
            scroll_to(rid="retry-download", tries=2)
            failed = True
        except TimeoutError:
            time.sleep(2)
    shot(os.path.join(EVID, "download-failed.png"))
    adb("shell", "cmd", "connectivity", "airplane-mode", "disable")
    adb("shell", "svc", "wifi", "enable", check=False)
    adb("shell", "svc", "data", "enable", check=False)
    for _ in range(30):
        if adb("shell", "ping", "-c", "1", "-W", "1", "10.0.2.2", check=False).find(b" 0% packet loss") >= 0:
            break
        time.sleep(1)
    retried = False
    if failed:
        scroll_to(rid="retry-download")
        tap(rid="retry-download")
        time.sleep(6)
        retried = not exists(rid="retry-download")
    s, owned = http("GET", "/dev/play/owned", token=token)
    check("Interrupted download fails cleanly and retry succeeds without a new purchase", failed and retried and len(owned["items"]) == 0,
          f"failed={failed} retried={retried}")

    # ---- B still shows ₹100 ----
    open_kundali("Ravi")
    card = export_card_text()
    _, b_access = kundali_access(token, "Ravi")
    check("B still shows ₹100 and is locked", "₹100" in card and b_access == "locked", f"{card} / {b_access}")

    # ---- Reinstall, sign in, download A again for free ----
    adb("uninstall", PKG)
    adb("install", "-r", APK)
    adb("shell", "rm", "-f", "/sdcard/Download/Taarak-*")
    launch()
    sign_in(email)
    open_kundali("Asha")
    scroll_to(rid="download-pdf")
    tap(rid="download-pdf")
    time.sleep(6)
    files = downloads_has("Taarak-Kundali-Asha")
    s, owned = http("GET", "/dev/play/owned", token=token)
    check("After reinstall + sign-in A downloads again with no new purchase", len(files) >= 1 and len(owned["items"]) == 0, ", ".join(files))
    open_kundali("Ravi")
    card = export_card_text()
    check("After reinstall B still shows ₹100", "₹100" in card, card)

    # ---- Pending payment on B, completed later via RTDN ----
    tap(rid="export-pdf")
    find(rid="export-sheet")
    time.sleep(1.5)
    n = find(rid="buy")
    x, y = bounds(n)
    adb("shell", f"input tap {x} {y}; input tap {x} {y}; input tap {x} {y}")  # triple tap
    tap(rid="fake-pending", timeout=15)
    time.sleep(4)
    scroll_to(rid="check-again")
    shot(os.path.join(OUT, "08-pending.png"))
    _, b_access = kundali_access(token, "Ravi")
    s, owned = http("GET", "/dev/play/owned", token=token)
    pend = [o for o in owned["items"] if o["obfuscatedProfileId"] == b_id]
    check("Pending payment shows 'payment pending' and no download", b_access == "pending" and exists(rid="check-again") and not exists(rid="download-pdf"),
          f"access={b_access}")
    check("Repeated taps on Buy produced exactly one purchase", len(owned["items"]) == 1, f"{len(owned['items'])} purchase(s)")
    b_token = pend[0]["purchaseToken"] if pend else ""
    http("POST", "/dev/play/complete", {"purchaseToken": b_token})
    s, r = rtdn({"oneTimeProductNotification": {"version": "1.0", "notificationType": 1, "purchaseToken": b_token, "sku": "kundali_pdf_export"}})
    _, b_access = kundali_access(token, "Ravi")
    check("Pending payment completes via RTDN and B unlocks server-side", s == 200 and b_access == "unlocked", f"rtdn={s} {r} access={b_access}")
    tap(rid="check-again")
    time.sleep(3)
    check("App shows B unlocked after the pending payment completes", bool(scroll_to(rid="download-pdf")))

    # ---- Refund B via RTDN voided notification ----
    http("POST", "/dev/play/refund", {"purchaseToken": b_token})
    s, r = rtdn({"voidedPurchaseNotification": {"purchaseToken": b_token, "orderId": "GPA.test", "productType": 2}})
    _, b_access = kundali_access(token, "Ravi")
    s2, _ = http("GET", f"/v1/kundalis/{b_id}/pdf?lang=en", token=token, raw=True)
    check("Refund revokes B: locked again and PDF refused", b_access == "locked" and s2 == 402, f"access={b_access} pdf=HTTP {s2}")
    back_to_list()
    open_kundali("Ravi")
    card = export_card_text()
    check("App shows ₹100 on B again after refund", "₹100" in card, card)
    _, a_access = kundali_access(token, "Asha")
    check("A unaffected by B's refund", a_access == "unlocked")

    # ---- Cross-account denial ----
    t2 = login(other)
    s, _ = http("GET", f"/v1/kundalis/{a_id}/pdf?lang=en", token=t2, raw=True)
    s_k, _ = http("GET", f"/v1/kundalis/{a_id}", token=t2)
    s_p, r_p = http("POST", "/v1/billing/prepare", {"kundaliId": a_id}, token=t2)
    s_own, _ = http("GET", f"/v1/kundalis/{a_id}/pdf?lang=en", token=token, raw=True)
    check("Other account cannot see or download A (404), owner can (200)", s == 404 and s_k == 404 and s_p == 404 and s_own == 200,
          f"other pdf={s} kundali={s_k} prepare={s_p}; owner pdf={s_own}")
    s_anon, _ = http("GET", f"/v1/kundalis/{a_id}/pdf?lang=en", raw=True)
    check("Unauthenticated download refused (401)", s_anon == 401, f"HTTP {s_anon}")

    # ---- In-app: other account sees an empty list ----
    back_to_list()
    tap(rid="tab-profile")
    shot(os.path.join(OUT, "10-profile.png"))
    tap(rid="sign-out")
    sign_in(other)
    check("Second account in the app sees none of the first account's Kundalis", not exists(rid="kundali-Asha") and not exists(rid="kundali-Ravi"))

    # ---- Consultations screens for the store ----
    tap(rid="tab-astrologers")
    time.sleep(3)
    shot(os.path.join(OUT, "09-astrologers.png"))

    passed = sum(1 for _, ok, _ in results if ok)
    print(f"\n{passed}/{len(results)} checks passed")
    with open(os.path.join(EVID, "results.json"), "w", encoding="utf-8") as f:
        json.dump([{"check": n, "pass": ok, "detail": d} for n, ok, d in results], f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()
