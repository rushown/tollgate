"""Assemble the Tollgate demo video.
Steps: read narration durations -> record dashboard (live) on a matching schedule -> per-scene clips ->
concat -> captions (SRT, burned in) -> loudness-normalised 1080p30 H.264/AAC MP4.
usage: python3 build.py [--skip-record]
"""
import json, os, re, subprocess, sys, wave

D = os.path.dirname(os.path.abspath(__file__))
os.chdir(D)
scenes = json.load(open("scenes.json"))
LEAD, TAIL = 0.35, 0.65          # silence before / after each narration line
FPS = 30


def sh(*a):
    subprocess.run(a, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def wav_len(p):
    with wave.open(p) as w:
        return w.getnframes() / w.getframerate()


for s in scenes:
    s["dur"] = round(LEAD + wav_len(f"audio/{s['id']}.wav") + TAIL, 3)

# ---------- dashboard recording (s04r..s08 are one continuous take: RFQ page, then dashboard) ----------
dash = [s for s in scenes if s["kind"] == "dash"]
start = {}
t = 0.0
for s in dash:
    start[s["id"]] = t
    t += s["dur"]
dash_total = t
dur = {s["id"]: s["dur"] for s in dash}
d7 = dur["s07"]
sched = {"total": dash_total, "start": "rfq", "actions": [
    {"at": start["s04r"] + dur["s04r"] * 0.14, "do": "rfq"},
    {"at": start["s04r"] + dur["s04r"] * 0.36, "do": "accept"},
    {"at": start["s05"] - 0.3, "do": "goto"},
    {"at": start["s05"] + 2.0, "do": "hover", "sel": "#ring"},
    {"at": start["s06"] + 1.2, "do": "buy", "id": "rwa/discounts"},
    {"at": start["s07"] + 0.3, "do": "buy", "id": "rwa/top"},
    {"at": start["s07"] + d7 * 0.55, "do": "buy", "id": "rwa/overview"},
    {"at": start["s08"] + 1.0, "do": "pause"},
    {"at": start["s08"] + 3.2, "do": "buy", "id": "rwa/depegs"},
]}
json.dump(sched, open("sched.json", "w"), indent=1)
if "--skip-record" not in sys.argv:
    subprocess.run(["python3", "record_dash.py", "sched.json", "dash"], check=True)
t0 = float(open("dash/t0.txt").read())

# ---------- per-scene clips ----------
os.makedirs("clips", exist_ok=True)
VF = f"scale=1920:1080:flags=lanczos,fps={FPS},format=yuv420p"
AF = f"adelay={int(LEAD*1000)}:all=1,apad,aresample=48000"
parts = []
for s in scenes:
    out = f"clips/{s['id']}.mp4"
    dur = s["dur"]
    fade = f",fade=t=in:st=0:d=0.35,fade=t=out:st={dur-0.35:.3f}:d=0.35"
    if s["kind"] == "dash":
        ss = t0 + start[s["id"]]
        vin = ["-ss", f"{ss:.3f}", "-t", f"{dur:.3f}", "-i", "dash/dash.webm"]
        vf = VF + (",fade=t=in:st=0:d=0.35" if s["id"] in ("s04r", "s05") else "") + (f",fade=t=out:st={dur-0.35:.3f}:d=0.35" if s["id"] in ("s04r", "s08") else "")
    else:
        vin = ["-loop", "1", "-framerate", str(FPS), "-t", f"{dur:.3f}", "-i", f"slides/{s['id']}.png"]
        vf = VF + fade
    sh("ffmpeg", "-y", *vin, "-i", f"audio/{s['id']}.wav", "-filter_complex",
       f"[0:v]{vf}[v];[1:a]{AF}[a]", "-map", "[v]", "-map", "[a]", "-t", f"{dur:.3f}",
       "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", out)
    parts.append(out)
    print("clip", s["id"], dur)

with open("clips/list.txt", "w") as f:
    f.writelines(f"file '{os.path.basename(p)}'\n" for p in parts)
sh("ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", "clips/list.txt", "-c", "copy", "joined.mp4")

# ---------- captions: split each line into sentence-ish chunks, timed by length ----------
def fmt(x):
    h, r = divmod(x, 3600); m, s = divmod(r, 60)
    return f"{int(h):02}:{int(m):02}:{int(s):02},{int(round((s-int(s))*1000)):03}"

def display(text):  # undo the spelled-out pronunciations for on-screen text
    for a, b in [("H S P", "HSP"), ("H S K", "HSK"), ("H T T P four oh two", "HTTP 402"), ("E I P thirty-oh-oh-nine", "EIP-3009"),
                 ("R W A", "RWA"), ("I Ds", "IDs"), ("seventeen cents", "0.17 USDC"), ("R F Q", "RFQ")]:
        text = text.replace(a, b)
    return text

srt, n, t = [], 1, 0.0
for s in scenes:
    speak = wav_len(f"audio/{s['id']}.wav")
    chunks = []
    for sent in re.split(r"(?<=[.!?:])\s+", s["say"]):
        words, cur = sent.split(), []
        for w in words:  # keep captions short: max ~11 words
            cur.append(w)
            if len(cur) >= 11 and len(words) - len(cur) > 3:
                chunks.append(" ".join(cur)); words = words[len(cur):]; cur = []
        if cur: chunks.append(" ".join(cur))
    total = sum(len(c) for c in chunks)
    c0 = t + LEAD
    for c in chunks:
        d = speak * len(c) / total
        srt.append(f"{n}\n{fmt(c0)} --> {fmt(c0 + d - 0.05)}\n{display(c)}\n"); n += 1; c0 += d
    t += s["dur"]
open("tollgate-demo.srt", "w").write("\n".join(srt))

style = "FontName=Noto Sans,FontSize=19,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H99000000,BorderStyle=4,Outline=0,Shadow=0,MarginV=34"
sh("ffmpeg", "-y", "-i", "joined.mp4", "-vf", f"subtitles=tollgate-demo.srt:force_style='{style}'",
   "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p",
   "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", "tollgate-demo.mp4")
print("total", round(t, 1), "s ->", os.path.join(D, "tollgate-demo.mp4"))
