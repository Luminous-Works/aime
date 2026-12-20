"""Six soft pings for AIME's mail alerts, made from sine waves and nothing else.
   python3 render.py      writes 44.1 kHz, 16-bit mono WAVs beside this file.
Rules they all keep: no hard attack (6 ms or more), energy in 500-1800 Hz where small
speakers are honest, nothing harsh on top, and they ring out to silence. Peak -9 dBFS,
3 dB under the chat contest's entries, because mail comes more often than chat."""
import math, os, struct, wave
SR = 44100
HERE = os.path.dirname(os.path.abspath(__file__))

def note(y, t0, f, amp, ring, attack=.006, partials=((1, 1, 1),), glide=0):
    for mult, level, short in partials:
        ph, T = 0.0, ring * short
        for i in range(int(min(len(y) / SR - t0, T * 7.5) * SR)):
            t = i / SR
            ph += 2 * math.pi * f * mult * (1 + glide * math.exp(-t / .012)) / SR
            env = (.5 - .5 * math.cos(math.pi * min(1, t / attack))) * math.exp(-t / T)
            y[int(t0 * SR) + i] += amp * level * env * math.sin(ph)

ROUND = ((1, 1, 1), (2, .10, .5))
PEARL = ((1, 1, 1), (2, .16, .6), (3.01, .05, .3))
GLASS = ((1, 1, 1), (2.756, .07, .3))
WARM = ((1, 1, 1), (2, .28, .6), (3, .07, .35))

def save(name, secs, notes):
    y = [0.0] * int(secs * SR)
    for n in notes: note(y, **n)
    g = 10 ** (-9 / 20) / max(map(abs, y)); fade = int(.02 * SR)
    out = [v * g * min(1, (len(y) - 1 - i) / fade) for i, v in enumerate(y)]
    with wave.open(os.path.join(HERE, name + ".wav"), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(b"".join(struct.pack("<h", round(v * 32767)) for v in out))
    print(name, secs, "s")

# one drop of water, settling down into its note
save("dewdrop", .75, [dict(t0=0, f=1046.5, amp=1, ring=.10, partials=ROUND, glide=.16)])
# two notes a fifth apart, the second leaning on the first: look when you can
save("glow", 1.15, [dict(t0=0, f=587.33, amp=.8, ring=.16, attack=.014, partials=PEARL), dict(t0=.13, f=880, amp=1, ring=.18, attack=.012, partials=PEARL)])
# one round tone, the plainest of the six
save("pearl", .9, [dict(t0=0, f=783.99, amp=1, ring=.13, attack=.008, partials=PEARL)])
# three light steps up
save("sunrise", 1.25, [dict(t0=.095 * i, f=f, amp=a, ring=.15, attack=.01, partials=GLASS) for i, (f, a) in enumerate([(659.26, .75), (830.61, .85), (987.77, 1)])])
# two warm notes coming down, like a hand on the shoulder: a reminder, not an alarm
save("lantern", 1.35, [dict(t0=0, f=659.26, amp=.9, ring=.2, attack=.018, partials=WARM), dict(t0=.2, f=493.88, amp=1, ring=.22, attack=.018, partials=WARM)])
# barely there
save("feather", .45, [dict(t0=0, f=1318.5, amp=1, ring=.045, attack=.01, partials=ROUND)])
