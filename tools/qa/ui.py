"""Tiny adb UI driver: dump the view tree, find nodes by resource-id / text / content-desc, tap, type."""
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

ADB = os.environ.get("ADB") or os.path.join(
    os.environ.get("ANDROID_HOME") or os.path.expanduser("~/AppData/Local/Android/Sdk"), "platform-tools", "adb")


def adb(*args, check=True):
    r = subprocess.run([ADB, *args], capture_output=True)
    if check and r.returncode != 0:
        raise RuntimeError(r.stderr.decode(errors="replace"))
    return r.stdout


def dump():
    for _ in range(5):
        adb("shell", "uiautomator", "dump", "/sdcard/ui.xml", check=False)
        raw = adb("shell", "cat", "/sdcard/ui.xml", check=False)
        try:
            return ET.fromstring(raw)
        except ET.ParseError:
            time.sleep(1)
    raise RuntimeError("could not dump UI")


def nodes(root=None):
    root = root if root is not None else dump()
    return list(root.iter("node"))


def bounds(n):
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
    return (x1 + x2) // 2, (y1 + y2) // 2


def find(rid=None, text=None, contains=None, desc=None, timeout=20):
    end = time.time() + timeout
    while True:
        all_nodes = nodes()
        for n in all_nodes:
            if n.get("resource-id") == "android:id/aerr_wait":  # system "isn't responding" dialog
                title = " ".join(m.get("text") or "" for m in all_nodes if m.get("resource-id") == "android:id/alertTitle")
                if "Launcher" in title:  # the launcher restarts cleanly; waiting on it just steals input
                    n = next(m for m in all_nodes if m.get("resource-id") == "android:id/aerr_close")
                x, y = bounds(n)
                adb("shell", "input", "tap", str(x), str(y))
                time.sleep(1)
                all_nodes = nodes()
                break
        for n in all_nodes:
            if rid and n.get("resource-id") != rid:
                continue
            if text and n.get("text") != text:
                continue
            if contains and contains not in (n.get("text") or "") and contains not in (n.get("content-desc") or ""):
                continue
            if desc and n.get("content-desc") != desc:
                continue
            return n
        if time.time() > end:
            raise TimeoutError(f"not found rid={rid} text={text} contains={contains} desc={desc}")
        time.sleep(1)


def exists(**kw):
    try:
        find(timeout=0, **kw)
        return True
    except TimeoutError:
        return False


def tap(**kw):
    n = find(**kw)
    x, y = bounds(n)
    adb("shell", "input", "tap", str(x), str(y))
    time.sleep(0.6)
    return n


def type_text(s):
    # adb input text needs spaces escaped
    adb("shell", "input", "text", s.replace(" ", "%s"))
    time.sleep(0.3)


def key(code):
    adb("shell", "input", "keyevent", str(code))
    time.sleep(0.4)


def shot(path):
    png = adb("exec-out", "screencap", "-p")
    with open(path, "wb") as f:
        f.write(png)


def texts():
    return [n.get("text") for n in nodes() if n.get("text")]


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "texts":
        print("\n".join(texts()))
    elif cmd == "ids":
        for n in nodes():
            if n.get("resource-id"):
                print(n.get("resource-id"), n.get("bounds"), n.get("text"))
    elif cmd == "shot":
        shot(sys.argv[2])
