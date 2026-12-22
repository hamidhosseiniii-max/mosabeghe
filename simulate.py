# Test helper: simulated guests join and answer live.  python simulate.py [count] [site]
# e.g.  python simulate.py 40   (local, node dev.js)   or   python simulate.py 40 https://your-site.vercel.app
# They follow whatever the host does on the projector page. Stop with Ctrl+C.
import json, os, random, sys, threading, time, urllib.request

N = int(sys.argv[1]) if len(sys.argv) > 1 else 40
B = (sys.argv[2] if len(sys.argv) > 2 else "http://127.0.0.1:3000").rstrip("/")
HERE = os.path.dirname(os.path.abspath(__file__))
NAMES = {
    "fa": ["علی رضایی", "مریم حسینی", "فاطمه موسوی", "حسن کاظمی", "زهرا احمدی", "محمد کریمی", "سارا نوری", "رضا جعفری",
           "نرگس صادقی", "امیر طاهری", "مهدی رحیمی", "لیلا عباسی", "حسین مرادی", "نازنین قاسمی", "یاسین شریفی", "کوثر بهرامی"],
    "ar": ["زينب الموسوي", "حيدر الحسيني", "نور الهدى", "علي العامري", "مصطفى الجبوري", "فاطمة الزهراء", "عباس الكاظمي",
           "رقية السعدي", "محمد باقر", "سجاد الربيعي", "زهراء العلوي", "حسن الخفاجي"],
    "ro": ["Andrei Popescu", "Maria Ionescu", "Elena Dumitrescu", "Ioana Stan", "Mihai Georgescu", "Ana Popa",
           "Cristian Marin", "Alexandra Ene", "Ștefan Rădulescu", "Diana Constantin", "Vlad Tudor", "Irina Matei"],
}


def call(p, body=None, tok=""):
    r = urllib.request.Request(B + p, data=json.dumps(body).encode() if body is not None else None,
                               headers={"Content-Type": "application/json", "X-Token": tok})
    try:
        with urllib.request.urlopen(r, timeout=5) as f:
            return f.status, json.loads(f.read())
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read())
        except Exception:
            return e.code, {}


pool = [(l, n) for l in NAMES for n in NAMES[l]]
random.shuffle(pool)
bots = []
for i in range(N):
    lang, name = pool[i % len(pool)]
    first, last = name.split(" ", 1)
    father = "" if i < len(pool) else str(i)
    s, d = call("/api/register", {"first": first, "last": last, "father": father, "lang": lang})
    if s == 200:
        bots.append({"tok": d["token"], "skill": random.uniform(.35, .95), "speed": random.uniform(.15, .8)})
    time.sleep(random.uniform(.05, .35))  # people join gradually
print(f"{len(bots)} guests joined")


def answer(bot, q, n_opts, dur, correct_hint):
    if random.random() < .08:
        return  # some people miss a question
    time.sleep(1 + random.random() * dur * bot["speed"])
    # the bot does not know the key; it picks option 0..n with a bias that is random per question
    choice = correct_hint if random.random() < bot["skill"] else random.randrange(n_opts)
    call("/api/answer", {"q": q, "choice": choice}, bot["tok"])


def report(t, res):
    if res[0] != 200:
        print("  a", t, "answer was refused:", res[0], res[1].get("error", ""))


def until(ms_server):
    """Sleep until a moment on the server's clock."""
    time.sleep(max(0, (ms_server - SKEW[0] - time.time() * 1000) / 1000))


SKEW = [0]   # server clock minus this computer's clock, in ms (0 until the first reading)


def play_game(bot, q):
    """Game rounds: wait for the flashing or the announcement, then play roughly like a person."""
    if random.random() < .08:
        return
    t, show, dur = q["type"], q.get("show", 0) / 1000, q["duration"] - 2
    start = q["openedAt"] + q.get("show", 0)   # answering opens after the flashing or the announcement
    until(start + 300)
    if t == "memory":
        seq = list(q["seq"])
        if random.random() > bot["skill"]:   # a slip somewhere
            k = random.randrange(len(seq)); seq = seq[:k] + [(seq[k] + 1) % len(q["colors"])]
        time.sleep(1 + random.random() * dur * bot["speed"] * .6)
        report(t, call("/api/answer", {"q": q["index"], "choice": seq}, bot["tok"]))
    elif t == "reflex":
        # the bot does not work out the flight plan: it sends random taps when the hunt ends, so some are right
        until(start + q["duration"] * 1000 + 100)
        taps = [[k, int(k * 390 + 900)] for k in random.sample(range(45), int(10 + 20 * bot["skill"]))]
        report(t, call("/api/answer", {"q": q["index"], "choice": taps}, bot["tok"]))
    elif t == "timing":
        ms = int(random.gauss(q["target"] * 1000, 900 * (1.5 - bot["skill"])))
        time.sleep(max(.1, ms / 1000))
        report(t, call("/api/answer", {"q": q["index"], "choice": max(100, ms)}, bot["tok"]))
    elif t == "guess":
        time.sleep(3 + random.random() * min(dur - 6, 25) * bot["speed"])
        report(t, call("/api/answer", {"q": q["index"], "choice": max(20, int(random.gauss(105, 30)))}, bot["tok"]))


seen = set()
epoch = None
while True:
    s, st = call("/api/public")
    if s != 200:
        time.sleep(1)
        continue
    epoch = epoch or st.get("epoch")
    # a cached copy of the state is up to a second old, so its clock reads behind: keep the largest reading
    sk = st.get("now", time.time() * 1000) - time.time() * 1000
    SKEW[0] = sk if SKEW[0] == 0 else max(SKEW[0], sk)
    if st.get("epoch") != epoch:
        print("the host cleared everything; exiting")
        break
    q = st.get("question")
    if st.get("status") == "open" and q and (q["index"], q["openedAt"]) not in seen:
        seen.add((q["index"], q["openedAt"]))
        if q.get("type", "choice") != "choice":
            for b in bots:
                threading.Thread(target=play_game, args=(b, q), daemon=True).start()
            print("playing game round", q["index"] + 1, q["type"])
            time.sleep(1)
            continue
        # only for simulation: read the key from the local questions file
        key = json.load(open(os.path.join(HERE, "questions.json"), encoding="utf-8"))["questions"][q["index"]]["answer"]
        for b in bots:
            threading.Thread(target=answer, args=(b, q["index"], len(q["options"]), q["duration"] - 2, key), daemon=True).start()
        print("answering question", q["index"] + 1)
    if st.get("status") == "end":
        print("game over")
        break
    time.sleep(1)
