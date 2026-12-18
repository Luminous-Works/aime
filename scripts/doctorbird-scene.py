import bpy, bmesh, math, sys
from mathutils import Vector, Matrix, Euler

W, H, SAMPLES, OUT = int(sys.argv[-4]), int(sys.argv[-3]), int(sys.argv[-2]), sys.argv[-1]

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
col = sc.collection

def link(o):
    col.objects.link(o); return o

# ---------------- materials ----------------
def mat(name, base, rough=0.4, metal=0.0, coat=0.0, film=0.0, sheen=0.0, sss=0.0, bump=None, ramp=None, alpha=1.0, trans=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; p = nt.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*base, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    p.inputs["Coat Weight"].default_value = coat
    if film:
        p.inputs["Thin Film Thickness"].default_value = film
        p.inputs["Thin Film IOR"].default_value = 1.45
    p.inputs["Sheen Weight"].default_value = sheen
    if sss:
        p.inputs["Subsurface Weight"].default_value = sss
        p.inputs["Subsurface Radius"].default_value = (0.3, 0.1, 0.05)
        p.inputs["Subsurface Scale"].default_value = 0.05
    if trans:
        p.inputs["Transmission Weight"].default_value = trans
    p.inputs["Alpha"].default_value = alpha
    if ramp:  # radial colour by distance from object origin
        tc = nt.nodes.new("ShaderNodeTexCoord"); vl = nt.nodes.new("ShaderNodeVectorMath"); vl.operation = "LENGTH"
        mr = nt.nodes.new("ShaderNodeMapRange"); mr.inputs["From Max"].default_value = ramp[0]
        cr = nt.nodes.new("ShaderNodeValToRGB"); els = cr.color_ramp.elements
        stops = ramp[1]
        els[0].position, els[0].color = stops[0][0], (*stops[0][1], 1)
        els[1].position, els[1].color = stops[-1][0], (*stops[-1][1], 1)
        for pos, c in stops[1:-1]:
            e = els.new(pos); e.color = (*c, 1)
        nt.links.new(tc.outputs["Object"], vl.inputs[0]); nt.links.new(vl.outputs["Value"], mr.inputs["Value"])
        nt.links.new(mr.outputs["Result"], cr.inputs["Fac"]); nt.links.new(cr.outputs["Color"], p.inputs["Base Color"])
        if sss: nt.links.new(cr.outputs["Color"], p.inputs["Subsurface Radius"])
    if bump:
        tc = nt.nodes.new("ShaderNodeTexCoord")
        vo = nt.nodes.new("ShaderNodeTexVoronoi"); vo.inputs["Scale"].default_value = bump[0]
        mp = nt.nodes.new("ShaderNodeMapping"); mp.inputs["Scale"].default_value = bump[2]
        b = nt.nodes.new("ShaderNodeBump"); b.inputs["Strength"].default_value = bump[1]
        nt.links.new(tc.outputs["Object"], mp.inputs[0]); nt.links.new(mp.outputs[0], vo.inputs["Vector"])
        nt.links.new(vo.outputs["Distance"], b.inputs["Height"]); nt.links.new(b.outputs["Normal"], p.inputs["Normal"])
    return m

EMERALD = mat("emerald", (0.01, 0.42, 0.16), rough=0.3, metal=0.55, coat=0.5, film=520, bump=(55, 0.45, (1, 1, 2.5)))
THROAT = mat("throat", (0.05, 0.75, 0.32), rough=0.22, metal=0.7, coat=0.8, film=380, bump=(110, 0.2, (1, 1, 2)))
VELVET = mat("velvet", (0.006, 0.012, 0.01), rough=0.55, sheen=0.6, bump=(120, 0.15, (1, 1, 3)))
EYE = mat("eye", (0.003, 0.003, 0.003), rough=0.03, coat=1.0)
BILL = mat("bill", (0.78, 0.07, 0.04), rough=0.25, coat=0.6, sss=0.3)
TIP = mat("tip", (0.01, 0.006, 0.005), rough=0.3, coat=0.5)
WING = mat("wing", (0.05, 0.09, 0.06), rough=0.38, metal=0.3, film=300, alpha=0.92)
STREAM = mat("streamer", (0.008, 0.02, 0.016), rough=0.32, metal=0.25, film=600, coat=0.4)
UNDER = mat("under", (0.02, 0.2, 0.1), rough=0.4, metal=0.3)

def flower_mat(name, eye, mid, edge):
    return mat(name, mid, rough=0.42, sss=0.12, sheen=0.2,
               ramp=(1.45, [(0.0, eye), (0.22, eye), (0.42, mid), (0.85, mid), (1.0, edge)]))
RED = flower_mat("red", (0.12, 0.0, 0.015), (0.72, 0.0, 0.01), (0.9, 0.03, 0.03))
ORA = flower_mat("orange", (0.4, 0.0, 0.01), (0.95, 0.2, 0.0), (1.0, 0.45, 0.02))
PNK = flower_mat("pink", (0.5, 0.0, 0.06), (0.92, 0.18, 0.3), (1.0, 0.55, 0.55))
COLUMN = mat("column", (0.95, 0.55, 0.12), rough=0.4, sss=0.2)
POLLEN = mat("pollen", (1.0, 0.72, 0.05), rough=0.6, sss=0.2)
STIGMA = mat("stigma", (0.55, 0.0, 0.03), rough=0.4)
LEAF = mat("leaf", (0.05, 0.25, 0.03), rough=0.3, coat=0.4, sss=0.1, bump=(18, 0.08, (1, 4, 1)))
STEM = mat("stem", (0.09, 0.2, 0.04), rough=0.5)

# ---------------- helpers ----------------
def mesh_from(name, verts, faces, m, smooth=True, sub=0):
    me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces); me.update()
    o = link(bpy.data.objects.new(name, me)); o.data.materials.append(m)
    for f in me.polygons: f.use_smooth = smooth
    if sub:
        md = o.modifiers.new("s", "SUBSURF"); md.levels = sub; md.render_levels = sub
    return o

def grid(fn, nu, nv):
    vs, fs = [], []
    for i in range(nu + 1):
        for j in range(nv + 1):
            vs.append(fn(i / nu, j / nv * 2 - 1))
    for i in range(nu):
        for j in range(nv):
            a = i * (nv + 1) + j
            fs.append((a, a + 1, a + nv + 2, a + nv + 1))
    return vs, fs

def sphere(name, loc, scale, m, rot=(0, 0, 0), seg=48):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=seg // 2, location=loc)
    o = bpy.context.object; o.name = name; o.scale = scale; o.rotation_euler = rot
    bpy.ops.object.shade_smooth(); o.data.materials.append(m); return o

def curve(name, pts, m, radii, bevel=0.0, extrude=0.0, res=24, tilt=None):
    cu = bpy.data.curves.new(name, "CURVE"); cu.dimensions = "3D"; cu.resolution_u = res
    cu.bevel_depth = bevel; cu.extrude = extrude; cu.bevel_resolution = 6; cu.use_fill_caps = True
    sp = cu.splines.new("NURBS"); sp.points.add(len(pts) - 1); sp.use_endpoint_u = True; sp.order_u = 4
    for k, (p, r) in enumerate(zip(pts, radii)):
        sp.points[k].co = (*p, 1); sp.points[k].radius = r
        if tilt: sp.points[k].tilt = tilt[k]
    o = link(bpy.data.objects.new(name, cu)); o.data.materials.append(m); return o

# ---------------- hibiscus ----------------
def petal(u, v, length, width, cup, ruffle, seed):
    w = width * math.sin(math.pi * min(1, u ** 0.75 * 1.02)) ** 0.8 * (0.25 + 0.75 * u ** 0.4)
    x = u * length
    y = v * w
    z = cup * (u ** 1.6) * length - 0.35 * cup * (u ** 3) * length
    z += ruffle * (u ** 2.5) * math.sin(v * 7 + seed * 3 + u * 9) * length
    z += 0.08 * (v ** 2) * length * u          # edges curl up a little
    x += 0.04 * length * math.sin(v * 5 + seed) * u ** 3
    return (x, y, z)

def hibiscus(name, loc, rot, size, m):
    root = link(bpy.data.objects.new(name, None)); root.location = loc; root.rotation_euler = rot
    for k in range(5):
        a = k * 2 * math.pi / 5 + 0.15
        vs, fs = grid(lambda u, v: petal(u, v, size, size * 0.86, 0.22, 0.03, k), 26, 20)
        o = mesh_from(f"{name}_p{k}", vs, fs, m, sub=1)
        o.parent = root; o.rotation_euler = Euler((0.12 * (1 if k % 2 else -1), -0.25, a))
        o.location = (0, 0, 0.02 * k)
        so = o.modifiers.new("t", "SOLIDIFY"); so.thickness = 0.012 * size
    # staminal column, out and up from the throat
    L = size * 1.25
    c = curve(f"{name}_col", [(0, 0, 0), (0.3 * L, 0, 0.3 * L), (0.7 * L, 0, 0.42 * L), (1.0 * L, 0, 0.45 * L)],
              COLUMN, [1.0, 0.85, 0.7, 0.55], bevel=0.035 * size)
    c.parent = root
    for i in range(22):
        t = 0.55 + 0.4 * i / 22
        p = Vector((0.55 * L, 0, 0.39 * L)).lerp(Vector((0.95 * L, 0, 0.45 * L)), (t - 0.55) / 0.4)
        off = Vector((math.cos(i * 2.4), math.sin(i * 2.4), math.cos(i * 1.7) * 0.5)) * 0.09 * size
        s = sphere(f"{name}_po{i}", p + off, (0.035 * size,) * 3, POLLEN, seg=12); s.parent = root
    tip = Vector((1.0 * L, 0, 0.45 * L))
    for i in range(5):
        a = i * 2 * math.pi / 5
        s = sphere(f"{name}_st{i}", tip + Vector((0.08 * math.cos(a), 0.08 * math.sin(a), 0.07)) * size,
                   (0.045 * size,) * 3, STIGMA, seg=12); s.parent = root
    return root

def leaf(name, loc, rot, size):
    def f(u, v):
        w = 0.42 * size * math.sin(math.pi * u) ** 0.9 * (1 - 0.3 * u)
        return (u * size, v * w, 0.18 * size * u * u - 0.06 * size * v * v + 0.015 * size * math.sin(v * 9 + u * 14) * u)
    vs, fs = grid(f, 20, 10)
    o = mesh_from(name, vs, fs, LEAF, sub=1)
    o.location = loc; o.rotation_euler = rot
    so = o.modifiers.new("t", "SOLIDIFY"); so.thickness = 0.01 * size
    return o

# ---------------- the doctor bird (red-billed streamertail), facing +x ----------------
bird = link(bpy.data.objects.new("bird", None))
bird.location = (-1.3, 0.0, 5.0); bird.rotation_euler = (0, math.radians(-14), 0); bird.scale = (1.3, 1.3, 1.3)


def catmull(P, n):
    out = []
    for i in range(len(P) - 1):
        p0, p1, p2, p3 = P[max(i - 1, 0)], P[i], P[i + 1], P[min(i + 2, len(P) - 1)]
        for k in range(n):
            t = k / n
            out.append(tuple(0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t
                        + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t ** 3) for j in range(len(p1))))
    out.append(P[-1]); return out
# spine: x, z, half-width, half-height
SP = [(-1.05, -0.24, 0.05, 0.04), (-0.75, -0.14, 0.19, 0.17), (-0.35, -0.02, 0.35, 0.37), (0.05, 0.06, 0.4, 0.44),
      (0.42, 0.13, 0.34, 0.39), (0.68, 0.22, 0.26, 0.3), (0.93, 0.32, 0.3, 0.32), (1.15, 0.34, 0.24, 0.25),
      (1.29, 0.32, 0.12, 0.12), (1.34, 0.32, 0.02, 0.02)]
rings = catmull(SP, 6); NS = 28; vs = []; fs = []
for x, z, ry, rz in rings:
    for k in range(NS):
        a = 2 * math.pi * k / NS
        sag = 0.12 * rz * max(0, -math.sin(a))  # fuller belly
        vs.append((x, ry * math.cos(a), z + rz * math.sin(a) - sag))
for i in range(len(rings) - 1):
    for k in range(NS):
        p, q = i * NS + k, i * NS + (k + 1) % NS
        fs.append((p, q, q + NS, p + NS))
bo = mesh_from("body", vs, fs, EMERALD, sub=2)
bo.data.materials.append(VELVET); bo.data.materials.append(THROAT)
for f in bo.data.polygons:
    c = f.center; nz = f.normal.z
    if c.x > 0.72 and nz > -0.05: f.material_index = 1
    pass
bo.parent = bird
# velvet-black cap and crest lying back over the nape
cr = curve("crest", [(1.05, 0, 0.55), (0.82, 0, 0.62), (0.55, 0, 0.56), (0.3, 0, 0.42)], VELVET, [1.0, 0.85, 0.55, 0.1], bevel=0.1)
cr.parent = bird
for s in (-1, 1):
    e = sphere(f"eye{s}", (1.1, -0.235 * s, 0.38), (0.055, 0.04, 0.055), EYE, seg=24); e.parent = bird
# bill: slender, gently down-curved, coral red with a black tip
bp = [(1.25, 0, 0.32), (1.7, 0, 0.3), (2.15, 0, 0.22), (2.55, 0, 0.1)]
b = curve("bill", bp, BILL, [1.0, 0.75, 0.5, 0.28], bevel=0.075); b.parent = bird
t = curve("billtip", [(2.42, 0, 0.145), (2.52, 0, 0.11), (2.6, 0, 0.08), (2.66, 0, 0.05)], TIP, [0.32, 0.26, 0.18, 0.06], bevel=0.075)
t.parent = bird
# pale underside of the vent
u = sphere("vent", (-0.55, 0, -0.32), (0.32, 0.22, 0.14), UNDER); u.parent = bird
# short tail feathers
for i, a in enumerate((-0.18, 0, 0.18)):
    tf = curve(f"tail{i}", [(-0.9, 0, -0.2), (-1.3, a, -0.35), (-1.65, a * 1.6, -0.5), (-1.85, a * 2, -0.62)], STREAM,
               [0.5, 0.9, 0.8, 0.2], extrude=0.12); tf.parent = bird
# the two streamers: long ribbons that cross
for i, (dz, dy) in enumerate(((0.0, -0.15), (-0.35, 0.15))):
    pts = [(-1.0, 0, -0.25), (-1.9, dy, -0.85 + dz * 0.5), (-2.7, dy * 2, -1.6 + dz), (-3.3, -dy, -2.5 + dz * 1.4),
           (-3.65, -dy * 2, -3.5 + dz * 1.6), (-3.8 + dz, -dy * 3, -4.5 + dz)]
    s = curve(f"streamer{i}", pts, STREAM, [0.5, 0.9, 1.0, 1.05, 1.0, 0.45], extrude=0.11, res=48,
              tilt=[0, 0.3, 0.6, 0.9, 1.1, 1.3])
    s.parent = bird

def wing(name, root, yaw, pitch, scale, m, n=9):
    w = link(bpy.data.objects.new(name, None)); w.parent = bird; w.location = root
    w.rotation_euler = Euler((pitch, 0, yaw)); w.scale = (scale,) * 3
    for k in range(n):
        t = k / (n - 1)
        L = 1.2 + 1.3 * (1 - abs(t - 0.75) * 1.2)
        def f(u, v, L=L, k=k):
            wdt = 0.16 * math.sin(math.pi * min(1, u * 1.05)) ** 0.6 * (1 - 0.4 * u)
            return (v * wdt - 0.05 * u * u, u * L, 0.06 * u * u * L - 0.02 * v)
        vs, fs = grid(f, 12, 4)
        o = mesh_from(f"{name}_f{k}", vs, fs, m, sub=1)
        o.parent = w; o.rotation_euler = (0, 0, math.radians(-75 + 70 * t)); o.location = (0, 0, 0.004 * k)
    return w
# near wing raised up and back, far wing behind and softer
wing("wingF", (0.15, 0.36, 0.42), math.radians(-14), math.radians(26), 1.05, WING, n=11)


# ---------------- flowers and leaves ----------------
hibiscus("redA", (3.9, 0.4, 4.4), (math.radians(78), math.radians(-12), math.radians(195)), 1.75, RED)
hibiscus("oraB", (5.2, 1.4, 6.8), (math.radians(60), math.radians(20), math.radians(160)), 1.35, ORA)
hibiscus("pnkC", (4.4, 0.8, 1.3), (math.radians(95), math.radians(-25), math.radians(230)), 1.25, PNK)
hibiscus("redD", (6.6, 2.2, 3.4), (math.radians(70), math.radians(10), math.radians(185)), 1.15, RED)

stems = [
    [(7.6, 3, -4.0), (6.6, 2.5, 0.8), (5.4, 1.6, 2.6), (4.4, 0.9, 3.8), (4.0, 1.4, 4.3)],
    [(8.1, 3, -4.0), (7.3, 2.8, 2.0), (6.0, 2.0, 5.0), (5.25, 2.3, 6.7)],
    [(6.9, 2.5, -4.0), (5.6, 1.6, 0.0), (4.45, 1.7, 1.25)],
    [(8.6, 3.2, -4.0), (7.6, 3.0, 1.4), (6.65, 3.0, 3.3)],
]
for i, pts in enumerate(stems):
    curve(f"stem{i}", pts, STEM, [1.0] * len(pts), bevel=0.07)
def along(pts, t):
    f = t * (len(pts) - 1); i = min(int(f), len(pts) - 2); u = f - i
    return Vector(pts[i]).lerp(Vector(pts[i + 1]), u)
LV = [(0, 0.3, 160, 1.6), (0, 0.55, 30, 1.5), (0, 0.75, 140, 1.3), (1, 0.35, 15, 1.6), (1, 0.6, 165, 1.4), (1, 0.8, 40, 1.2),
      (2, 0.35, 150, 1.4), (2, 0.6, 20, 1.2), (3, 0.3, 10, 1.5), (3, 0.6, 150, 1.3), (0, 0.15, 25, 1.7), (3, 0.8, 60, 1.1)]
for i, (si, t, ang, sz) in enumerate(LV):
    p = along(stems[si], t)
    leaf(f"leaf{i}", p + Vector((0, 0.05, 0)), Euler((math.radians(90 + (i % 3 - 1) * 18), math.radians(-ang), math.radians((i % 4 - 1.5) * 12))), sz)

# ---------------- light, camera, render ----------------
sc.world = bpy.data.worlds.new("w"); sc.world.use_nodes = True
bg = sc.world.node_tree.nodes["Background"]; bg.inputs["Color"].default_value = (0.9, 0.85, 0.75, 1); bg.inputs["Strength"].default_value = 0.55
def light(kind, loc, rot, energy, color, size=1.0):
    ld = bpy.data.lights.new(kind, kind); ld.energy = energy; ld.color = color
    if kind == "AREA": ld.size = size
    if kind == "SUN": ld.angle = math.radians(4)
    o = link(bpy.data.objects.new(kind, ld)); o.location = loc; o.rotation_euler = rot; return o
light("SUN", (0, 0, 10), (math.radians(50), math.radians(-35), math.radians(-30)), 4.2, (1.0, 0.93, 0.8))
light("AREA", (-6, -10, 8), (math.radians(60), 0, math.radians(-30)), 900, (0.85, 0.92, 1.0), size=8)
light("AREA", (6, 8, 9), (math.radians(-130), 0, math.radians(20)), 700, (1.0, 0.85, 0.7), size=5)   # rim

cam = bpy.data.cameras.new("cam"); cam.lens = 60
co = link(bpy.data.objects.new("cam", cam)); co.location = (1.6, -30, 4.2); co.rotation_euler = (math.radians(90), 0, 0)
sc.camera = co

r = sc.render; r.engine = "CYCLES"; r.resolution_x = W; r.resolution_y = H; r.film_transparent = True
r.image_settings.file_format = "PNG"; r.image_settings.color_mode = "RGBA"; r.filepath = OUT
sc.cycles.samples = SAMPLES; sc.cycles.use_denoising = True; sc.cycles.device = "CPU"
sc.cycles.max_bounces = 6; sc.cycles.transparent_max_bounces = 8
sc.view_settings.view_transform = "AgX"; sc.view_settings.look = "AgX - Punchy"
bpy.ops.render.render(write_still=True)
print("WROTE", OUT)
