"""Seeds two approved astrologers with open slots (clearly fictional test profiles).

Targets TAARAK_QA_API (default the local backend). TAARAK_SEED_MODERATOR must be listed in the server's
MODERATOR_EMAILS, and the server needs DEV_LOGIN_ENABLED while seeding. TAARAK_SEED_LABEL tags the names.
"""
import datetime as dt
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from accept import http, login

LABEL = os.environ.get("TAARAK_SEED_LABEL", "QA")
mod = login(os.environ.get("TAARAK_SEED_MODERATOR", "moderator@example.test"))
people = [
    ("meera.qa@example.test", {"displayName": f"Acharya Meera ({LABEL})", "bio": "Vedic astrologer focusing on birth charts, dasha timing and marriage matching. Fictional test profile.", "languages": ["hi", "en"], "specialties": ["vedic", "marriage", "career"], "experienceYears": 12}, True),
    ("karthik.qa@example.test", {"displayName": f"Karthik Iyer ({LABEL})", "bio": "KP system and numerology consultations in Tamil and English. Fictional test profile.", "languages": ["ta", "en"], "specialties": ["kp", "numerology"], "experienceYears": 7}, False),
]
for email, profile, online in people:
    tok = login(email)
    s, p = http("PUT", "/v1/astrologer/profile", profile, token=tok)
    assert s == 200, (s, p)
    s, r = http("POST", f"/v1/mod/astrologers/{p['id'] if 'id' in p else p['userId']}/approve", {"note": "QA seed"}, token=mod)
    print(profile["displayName"], "approve", s, r if s != 200 else "")
    http("PUT", "/v1/astrologer/online", {"online": online}, token=tok)
    base = (dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30))) + dt.timedelta(days=1)).replace(hour=10, minute=0, second=0, microsecond=0)
    for i in range(4):
        s, r = http("POST", "/v1/astrologer/slots", {"startsAt": (base + dt.timedelta(hours=i)).isoformat(), "minutes": 30}, token=tok)
        if s != 200: print("slot", s, r)
s, r = http("GET", "/v1/astrologers", token=mod)
print("directory:", [a["displayName"] for a in r["items"]])
