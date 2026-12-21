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


seen = set()
epoch = None
while True:
    s, st = call("/api/public")
    if s != 200:
        time.sleep(1)
        continue
    epoch = epoch or st.get("epoch")
    if st.get("epoch") != epoch:
        print("the host cleared everything; exiting")
        break
    q = st.get("question")
    if st.get("status") == "open" and q and (q["index"], q["openedAt"]) not in seen:
        seen.add((q["index"], q["openedAt"]))
        # only for simulation: read the key from the local questions file
        key = json.load(open(os.path.join(HERE, "questions.json"), encoding="utf-8"))["questions"][q["index"]]["answer"]
        for b in bots:
            threading.Thread(target=answer, args=(b, q["index"], len(q["options"]), q["duration"] - 2, key), daemon=True).start()
        print("answering question", q["index"] + 1)
    if st.get("status") == "end":
        print("game over")
        break
    time.sleep(1)
