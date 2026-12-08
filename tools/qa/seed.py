"""Seeds two approved astrologers with open slots on the local backend (QA data, clearly fictional)."""
import datetime as dt
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from accept import http, login

mod = login("moderator@example.test")
people = [
    ("meera.qa@example.test", {"displayName": "Acharya Meera (QA)", "bio": "Vedic astrologer focusing on birth charts, dasha timing and marriage matching. Test profile for QA.", "languages": ["hi", "en"], "specialties": ["vedic", "marriage", "career"], "experienceYears": 12}, True),
    ("karthik.qa@example.test", {"displayName": "Karthik Iyer (QA)", "bio": "KP system and numerology consultations in Tamil and English. Test profile for QA.", "languages": ["ta", "en"], "specialties": ["kp", "numerology"], "experienceYears": 7}, False),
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
