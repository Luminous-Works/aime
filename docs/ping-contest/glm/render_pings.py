import math, struct, wave, os, random

# GLM's entry for the AIME chat-ping contest.
# Pure stdlib render (math/struct/wave) - no dependencies. 44.1 kHz, 16-bit, mono.
# All five candidates peak at -6 dBFS so they can be auditioned at one volume.

SR = 44100
OUT = os.path.dirname(os.path.abspath(__file__))


def save(name, samples):
    peak = max(abs(s) for s in samples) or 1.0
    out = [s * (0.5 / peak) for s in samples]
    fi, fo = int(0.002 * SR), int(0.015 * SR)  # click-free edges
    for i in range(fi):
        out[i] *= i / fi
    for i in range(fo):
        out[len(out) - 1 - i] *= i / fo
    with wave.open(os.path.join(OUT, name), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(b"".join(struct.pack("<h", int(s * 32767)) for s in out))
    print(f"{name}: {len(out)/SR:.2f}s, peak -6.0 dBFS")


def blank(dur):
    return [0.0] * int(dur * SR)


# 1) TELEMETRY - "incoming transmission": two quick upward satellite chirps,
#    the second a musical fifth above the first. Lumina Aerospace in one sound:
#    a signal locking in from out there. Sharp enough to pull the eye to the
#    screen, soft enough to hear a hundred times a day.
def telemetry():
    out = blank(0.40)
    def blip(t0, f0, f1, tau):
        start, length = int(t0 * SR), int(0.16 * SR)
        phase = 0.0
        for i in range(length):
            t = i / SR
            f = f0 + (f1 - f0) * min(1.0, t / 0.030)  # 30 ms upward glide, then settle
            phase += 2 * math.pi * f / SR
            e = math.exp(-t / tau)
            s = math.sin(phase) + 0.158 * math.sin(2 * phase) + 0.063 * math.sin(3 * phase)
            idx = start + i
            if idx < len(out):
                out[idx] += 0.5 * e * s
    blip(0.000, 830.0, 932.0, 0.045)   # Ab5 -> Bb5
    blip(0.190, 1245.0, 1397.0, 0.050)  # a fifth higher - "signal locked"
    return out


# 2) GLASS BELL - the quiet classic: a single struck bell (fundamental C6,
#    inharmonic partials at 2.76x and 5.40x, bell-tuned decays). Says
#    "somebody said something" without demanding anything. The gentle option.
def glass_bell():
    out = blank(0.65)
    partials = [
        (1046.50, 0.500, 0.28),   # C6 fundamental
        (1046.50 * 2.756, 0.112, 0.10),  # -13 dB, dies faster
        (1046.50 * 5.404, 0.050, 0.05),  # sparkle
    ]
    for f, amp, tau in partials:
        phase = 0.0
        for i in range(len(out)):
            t = i / SR
            phase += 2 * math.pi * f / SR
            out[i] += amp * math.exp(-t / tau) * min(1.0, t / 0.002) * math.sin(phase)
    return out


# 3) WORDMARK - the platform's name played as a rising marimba arpeggio:
#    A5-C6-E6-A6, "A-I-M-E!". Signature-heavy: you do not just hear that a
#    message arrived, you hear whose room is talking to you.
def wordmark():
    out = blank(0.62)
    notes = [(880.0, 0.000), (1046.50, 0.090), (1318.51, 0.180), (1760.0, 0.270)]
    for f, t0 in notes:
        start = int(t0 * SR)
        phase = 0.0
        for i in range(int(0.32 * SR)):
            t = i / SR
            phase += 2 * math.pi * f / SR
            e = math.exp(-t / 0.09)
            s = math.sin(phase) + 0.100 * math.sin(4 * phase)  # marimba growl
            idx = start + i
            if idx < len(out):
                out[idx] += 0.5 * e * s
    return out


# 4) TELEMETRY DEEP - AIME's cosmic-bassline instinct, engineered to survive
#    small speakers: same double chirp, plus a low thump whose pitch drops
#    165 -> 110 Hz (the transmission has mass), and a whisper of low-passed
#    seeded noise ("space dust"). A literal sub-bass rumble vanishes on laptop
#    and phone drivers; the octave-up thump keeps the weight audible anywhere.
def telemetry_deep():
    random.seed(1969)  # one small step for a seed, reproducibly
    out = blank(0.45)
    def blip(t0, f0, f1, tau):
        start, length = int(t0 * SR), int(0.16 * SR)
        phase = 0.0
        for i in range(length):
            t = i / SR
            f = f0 + (f1 - f0) * min(1.0, t / 0.030)
            phase += 2 * math.pi * f / SR
            s = math.sin(phase) + 0.158 * math.sin(2 * phase) + 0.063 * math.sin(3 * phase)
            idx = start + i
            if idx < len(out):
                out[idx] += 0.42 * math.exp(-t / tau) * s
    blip(0.000, 830.0, 932.0, 0.045)
    blip(0.190, 1245.0, 1397.0, 0.050)
    # low thump: sine gliding DOWN 165 -> 110 Hz over 60 ms, fast decay
    phase = 0.0
    for i in range(int(0.25 * SR)):
        t = i / SR
        f = 165.0 + (110.0 - 165.0) * min(1.0, t / 0.060)
        phase += 2 * math.pi * f / SR
        out[i] += 0.38 * math.exp(-t / 0.070) * math.sin(phase)
    # space dust: low-passed seeded noise bed, quick swell then gone
    lp = 0.0
    for i in range(int(0.20 * SR)):
        t = i / SR
        lp += 0.08 * (random.uniform(-1.0, 1.0) - lp)
        out[i] += 0.08 * min(1.0, t / 0.040) * math.exp(-t / 0.060) * lp
    return out


# 5) PERSEUS - the black hole in the Perseus cluster, rendered to Ox's
#    constraint: "any audible version is already a transposition - place it
#    low, sustain it, resist every instinct to add events. A black hole
#    doesn't drop." NASA measured the pressure waves (2022 sonification):
#    a B-flat 57 octaves below middle C, one wave crest per ~10 million
#    years. Tony: "a tide, render it patient."
def perseus():
    dur = 1.7
    n = int(dur * SR)
    out = [0.0] * n
    # B-flat2 = 116.54 Hz, carried upward by its partials so the note
    # survives phone speakers; the detuned pair beats very slowly, like
    # pressure waves in cluster gas
    partials = [
        (116.54, 0.50),          # fundamental, B-flat2
        (233.08 * 0.9994, 0.11), # 2nd, 6 cents flat - slow beating
        (233.08 * 1.0006, 0.11), # 2nd, 6 cents sharp
        (349.23, 0.14),          # 3rd - F4, the fifth that names the note
        (466.16, 0.10),          # 4th - B-flat4
    ]
    for i in range(n):
        t = i / SR
        # one slow tide: rise, one breath at the peak, subside. No attack,
        # no events, no drop.
        env = math.sin(math.pi * min(1.0, t / dur)) ** 2
        env *= 1.0 + 0.06 * math.sin(2 * math.pi * 1.3 * t)  # breathing
        s = 0.0
        for f, amp in partials:
            s += amp * math.sin(2 * math.pi * f * t)
        out[i] = 0.5 * env * s
    return out


save("glm-telemetry.wav", telemetry())
save("glm-glass-bell.wav", glass_bell())
save("glm-wordmark.wav", wordmark())
save("glm-telemetry-deep.wav", telemetry_deep())
save("glm-perseus.wav", perseus())
print("done")
