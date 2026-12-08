# Chart calculation and accuracy

## Engine

| Item | Choice |
|---|---|
| Ephemeris | [astronomy-engine](https://github.com/cosinekitty/astronomy) 2.1.19, **MIT licence**, which allows commercial use. It implements VSOP87 (planets) and a truncated ELP/MPP02 (Moon) and is accurate to about 1 arc-minute or better. Positions are apparent geocentric (light-time and aberration corrected). |
| Zodiac | Sidereal, **Lahiri (Chitrapaksha) ayanamsa**. The ayanamsa is the longitude of the precessing equinox measured from a fixed sidereal origin, defined so that it is 23°51′25.532″ at J2000 (the IAE/Swiss Ephemeris Lahiri definition). The ecliptic of date is used, so the ayanamsa includes nutation. |
| Rahu / Ketu | Mean lunar node (Meeus). Ketu is Rahu + 180°. |
| Lagna | Intersection of the ecliptic of date with the eastern horizon, using apparent sidereal time and the birthplace coordinates |
| Houses | Whole-sign from the Lagna sign (standard for North Indian charts) |
| Navamsa (D9) | floor(sidereal longitude × 9 / 30) mod 12 |
| Dasha | Vimshottari, from the Moon's position in its Nakshatra; 365.25-day years |
| Birth time to UTC | The city's IANA time zone (GeoNames `cities1000`) and the historical offset from the IANA tz database in force on the birth date (Luxon). A local time that occurs twice (DST fall-back) asks the user to choose; a local time that never existed (spring-forward) is rejected with an explanation. |
| Versioning | Every saved chart stores `version: taarak-calc/1` and the full input. The screen and the PDF both render that saved JSON, so they can never disagree. |

Swiss Ephemeris was **not** shipped, because its licence is AGPL or a paid commercial licence. It was used only on the developer machine, through `pyswisseph`, to generate the reference values below.

## Comparison with Swiss Ephemeris (Lahiri, mean node)

Reference values came from Swiss Ephemeris 2.10.03 (`swe.calc_ut` with `FLG_SIDEREAL | FLG_SWIEPH` and `SIDM_LAHIRI`; `swe.houses_ex` for the ascendant). They are stored in `backend/test/fixtures-swiss-reference.json`. The automated test fails if any planet differs by more than 30″ or the Lagna by more than 60″.

Absolute difference in sidereal longitude (arc-seconds):

| Chart | Sun | Moon | Mars | Mercury | Jupiter | Venus | Saturn | Rahu | Lagna |
|---|---|---|---|---|---|---|---|---|---|
| Allahabad, 14 Nov 1889 (Nehru) | 0.5″ | 1.1″ | 0.1″ | 0.1″ | 3.4″ | 0.2″ | 3.2″ | 0.1″ | 0.0″ |
| Delhi, 15 Aug 1990 | 0.1″ | 0.2″ | 1.0″ | 0.4″ | 0.4″ | 0.4″ | 0.6″ | 0.0″ | 0.0″ |
| Mumbai, 10 May 1943 (war time, UTC+6:30) | 0.1″ | 0.6″ | 0.7″ | 0.3″ | 5.4″ | 1.6″ | 3.5″ | 0.1″ | 0.0″ |
| New York, 20 Mar 2024 (EDT) | 0.1″ | 0.6″ | 0.2″ | 3.0″ | 4.0″ | 0.5″ | 5.1″ | 0.0″ | 0.0″ |
| Chennai, 31 Dec 1975 | 0.5″ | 1.0″ | 0.3″ | 2.1″ | 2.1″ | 1.5″ | 10.1″ | 0.0″ | 0.0″ |

The largest difference is **10.1″** (0.003°). That is far below what could change a sign, Nakshatra, pada (3°20′), or navamsa (3°20′) except within seconds of a boundary.

Other checks in `backend/test/chart.test.ts`:

- The Lahiri ayanamsa on 1 Jan 2000 is 23°51′11″, matching published ephemerides (true ayanamsa, within 3″).
- A public reference chart: Jawaharlal Nehru (14 Nov 1889, 23:03 LMT, Allahabad) gives **Karka Lagna** and **Karka Moon**, as recorded in standard biographies.
- Nakshatra and pada boundaries, navamsa signs, and dasha balance arithmetic.
- Historical time zones: India +5:30, the 1942–45 war time (+6:30), pre-1906 local mean time handling, and US daylight saving.

The PDF prints the ayanamsa it used (the true value, with nutation). Swiss's `get_ayanamsa_ut` reports the mean value, so the two printed numbers can differ by up to about 17″. Planet positions don't, because both include nutation in the sidereal longitudes.
