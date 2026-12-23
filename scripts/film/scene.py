"""Factory complex: scene assembly and Cycles render.

Usage: Blender -b --factory-startup --python-exit-code 1 --python scene.py -- still|video
Units are metres. X=right, Y=drone heading, Z=up.
Output is colour (linear EXR), depth at four moments of the shutter, and depth seen from the sun (sunmap); post.py adds fog and grading.
"""
import json
import math
import os
import random
import subprocess
import sys
import time
from math import cos, pi, radians, sin

import bpy
import numpy as np
from mathutils import Matrix, Vector, noise

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import materials
import post

CFG = post.load_config()
R = random.Random(CFG["seed"])
noise.seed_set(CFG["seed"])
SIGN = CFG["signs"]

WHITE = (0.62, 0.62, 0.60)
GREY = (0.33, 0.34, 0.35)
DGREY = (0.12, 0.125, 0.13)
BLUE = (0.045, 0.13, 0.30)
TEAL = (0.05, 0.19, 0.19)
GREEN = (0.04, 0.17, 0.085)
YELLOW = (0.62, 0.36, 0.03)
STEEL = (0.50, 0.51, 0.52)
WARM = (1.0, 0.62, 0.28)


def jitter(c, amount=0.12):
    k = 1 + R.uniform(-amount, amount)
    return tuple(max(0.0, x * k * (1 + R.uniform(-amount, amount) * 0.35)) for x in c)


def at(x, y, z=0.0, rot=0.0, s=1.0):
    return Matrix.Translation((x, y, z)) @ Matrix.Rotation(rot, 4, "Z") @ Matrix.Scale(s, 4)


def frame(origin, facing):
    """Wall frame (u=across, n=outward, z=up). facing: 'S'(-Y) 'N' 'E'(+X) 'W'."""
    n = {"S": (0, -1, 0), "N": (0, 1, 0), "E": (1, 0, 0), "W": (-1, 0, 0)}[facing]
    u = (1, 0, 0) if facing in "SN" else (0, 1, 0)
    m = Matrix((u, n, (0, 0, 1))).transposed().to_4x4()
    m.translation = origin
    return m


AXLES = {}


class Mesh:
    """Collect faces and turn them into one mesh. self.M is the current transform."""

    def __init__(self):
        self.v, self.f, self.mat, self.tint, self.uv, self.smooth, self.slots = [], [], [], [], [], [], []
        self.axles = []   # for vehicles: (x, y, radius, width)
        self.M = Matrix.Identity(4)

    def _add(self, idx, mat, tint, smooth, uv):
        if mat not in self.slots:
            self.slots.append(mat)
        pts = [self.v[i] for i in idx]
        if uv is None:
            n = (pts[1] - pts[0]).cross(pts[2] - pts[1])
            if n.length < 1e-9 and len(pts) > 3:
                n = (pts[2] - pts[1]).cross(pts[3] - pts[2])
            n = n.normalized() if n.length > 1e-9 else Vector((0, 0, 1))
            if abs(n.z) > 0.9995:
                a, b = Vector((1, 0, 0)), Vector((0, 1, 0))
            else:
                a = Vector((-n.y, n.x, 0)).normalized()   # horizontal direction
                if a.x + a.y < 0:
                    a = -a
                b = a.cross(n)
                b = b if b.z >= 0 else -b
                if abs(n.z) < 0.3:
                    b = Vector((0, 0, 1))
            uv = [(p.dot(a), p.dot(b)) for p in pts]
        self.f.append(idx)
        self.mat.append(self.slots.index(mat))
        self.tint.append((*tint, 1.0))
        self.uv.extend(uv)
        self.smooth.append(smooth)

    def face(self, pts, mat, tint=(1, 1, 1), uv=None):
        i = len(self.v)
        self.v.extend(self.M @ Vector(p) for p in pts)
        self._add(list(range(i, i + len(pts))), mat, tint, False, uv)

    def box(self, lo, hi, mat, tint=(1, 1, 1), bottom=False):
        (a, b, c), (d, e, f) = lo, hi
        p = [(a, b, c), (d, b, c), (d, e, c), (a, e, c), (a, b, f), (d, b, f), (d, e, f), (a, e, f)]
        quads = [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)]
        for q in quads + ([(3, 2, 1, 0)] if bottom else []):
            self.face([p[k] for k in q], mat, tint)

    def loft(self, rings, mat, tint=(1, 1, 1), caps=True, smooth=True, closed=True):
        i, n = len(self.v), len(rings[0])
        for r in rings:
            self.v.extend(self.M @ Vector(p) for p in r)
        for a in range(len(rings) - 1):
            for b in range(n if closed else n - 1):
                c = (b + 1) % n
                self._add([i + a * n + b, i + a * n + c, i + (a + 1) * n + c, i + (a + 1) * n + b],
                          mat(a, b) if callable(mat) else mat, tint, smooth, None)
        if caps and closed:
            end = caps if isinstance(caps, str) else mat
            self._add(list(range(i, i + n))[::-1], end, tint, False, None)
            k = i + (len(rings) - 1) * n
            self._add(list(range(k, k + n)), end, tint, False, None)

    def tube(self, p0, p1, r0, mat, tint=(1, 1, 1), r1=None, n=10, caps=True):
        p0, p1 = Vector(p0), Vector(p1)
        q = (p1 - p0).to_track_quat("Z", "Y")
        rings = [[p + q @ Vector((r * cos(2 * pi * k / n), r * sin(2 * pi * k / n), 0)) for k in range(n)]
                 for p, r in ((p0, r0), (p1, r0 if r1 is None else r1))]
        self.loft(rings, mat, tint, caps)

    def revolve(self, profile, mat, tint=(1, 1, 1), n=24):
        """Revolve a list of (radius, height) around Z."""
        self.loft([[(r * cos(2 * pi * k / n), r * sin(2 * pi * k / n), z) for k in range(n)] for r, z in profile], mat, tint)

    def ball(self, c, r, mat, tint=(1, 1, 1), n=10, m=6, squash=1.0):
        c = Vector(c)
        rings = [[c + Vector((r * sin(pi * a / m) * cos(2 * pi * b / n), r * sin(pi * a / m) * sin(2 * pi * b / n),
                              -r * squash * cos(pi * a / m))) for b in range(n)] for a in range(1, m)]
        rings = [[c - Vector((0, 0, r * squash))] * n] + rings + [[c + Vector((0, 0, r * squash))] * n]
        self.loft(rings, mat, tint, caps=False)

    def build(self, name):
        me = bpy.data.meshes.new(name)
        AXLES[name] = self.axles
        me.from_pydata(self.v, [], self.f)
        for s in self.slots:
            me.materials.append(MAT[s])
        me.polygons.foreach_set("material_index", self.mat)
        me.polygons.foreach_set("use_smooth", self.smooth)
        me.uv_layers.new(name="uv").data.foreach_set("uv", np.array(self.uv, "f").ravel())
        me.attributes.new("tint", "FLOAT_COLOR", "FACE").data.foreach_set("color", np.array(self.tint, "f").ravel())
        me.update()
        return me


def put(mesh, M=None, color=(1, 1, 1), name=None):
    """Place one object that shares its mesh. Colour is per object."""
    ob = bpy.data.objects.new(name or mesh.name, mesh)
    ob.matrix_world = M or Matrix.Identity(4)
    ob.color = (*color, 1)
    WORLD.objects.link(ob)
    return ob


def text(string, M, height, mat, tint, max_width=None, depth=0.06, center=True):
    """Sign text (Korean or Latin) to mesh. In M, local X=reading direction, Y=up."""
    cu = bpy.data.curves.new("text", "FONT")
    cu.body, cu.font, cu.extrude, cu.resolution_u = string, FONT, depth / 2, 4
    ob = bpy.data.objects.new("text", cu)
    WORLD.objects.link(ob)
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(ob)
    co = np.empty(len(me.vertices) * 3, "f")
    if not len(co):
        raise RuntimeError(f"the font produced no glyphs for: {string!r}")
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    lo, hi = co.min(0), co.max(0)
    k = height / (hi[1] - lo[1])
    if max_width:
        k = min(k, max_width / (hi[0] - lo[0]))
    co[:, 0] -= (lo[0] + hi[0]) / 2 if center else lo[0]
    co[:, 1] -= (lo[1] + hi[1]) / 2
    co[:, :2] *= k
    me.vertices.foreach_set("co", co.ravel())
    me.materials.clear()
    me.materials.append(MAT[mat])
    me.polygons.foreach_set("material_index", [0] * len(me.polygons))
    me.attributes.new("tint", "FLOAT_COLOR", "FACE").data.foreach_set("color", [*tint, 1.0] * len(me.polygons))
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    uv = me.uv_layers.new(name="uv")
    idx = np.empty(len(me.loops), "i")
    me.loops.foreach_get("vertex_index", idx)
    uv.data.foreach_set("uv", co[idx, :2].ravel())
    return put(me, M, name="sign_" + string)


def on_wall(F, u, z, n=0.0):
    """Transform that stands text at (u,z) on a wall. On south and east walls u runs to the viewer's right."""
    m = Matrix.Identity(4)
    nrm = F.col[1].xyz
    right = Vector((0, 0, 1)).cross(nrm)
    m.col[0].xyz, m.col[1].xyz, m.col[2].xyz = right, (0, 0, 1), nrm
    m.translation = F @ Vector((u, n, z))
    return m


# ---------------------------------------------------------------- buildings

def wall(m, F, width, height, mat, tint, holes=(), z0=0.0):
    """Wall with openings; windows, shutters and doors are set in at real depth."""
    old, m.M = m.M, F
    us = sorted({0.0, width, *[h[0] for h in holes], *[h[1] for h in holes]})
    zs = sorted({z0, height, *[h[2] for h in holes], *[h[3] for h in holes]})
    for a, b in zip(us, us[1:]):
        for c, d in zip(zs, zs[1:]):
            cu, cz = (a + b) / 2, (c + d) / 2
            if not any(h[0] < cu < h[1] and h[2] < cz < h[3] for h in holes):
                m.face([(a, 0, c), (b, 0, c), (b, 0, d), (a, 0, d)], mat, tint)
    for u0, u1, a, b, kind in holes:
        deep = 0.18 if kind != "open" else 0.35
        trim = DGREY if kind not in ("win", "dim") else (0.42, 0.43, 0.44)
        for lo, hi in (((u0 - .07, -deep, a), (u0, .05, b)), ((u1, -deep, a), (u1 + .07, .05, b)),
                       ((u0 - .07, -deep, b), (u1 + .07, .06, b + .09))):
            m.box(lo, hi, "metal", trim, True)
        if kind in ("win", "dim"):
            m.box((u0 - .1, -deep, a - .08), (u1 + .1, .09, a), "metal", trim, True)
            n = max(1, round((u1 - u0) / 1.25))
            w = (u1 - u0) / n
            for k in range(n):
                ua = u0 + k * w
                lit = R.random() < 0.20 and kind == "win"
                q = [(ua, -.12, a), (ua + w, -.12, a), (ua + w, -.12, b), (ua, -.12, b)]
                m.face(q, "glass_lit" if lit else "glass", jitter(R.choice((WARM, WARM, (1.0, 0.76, 0.50)))) if lit else (1, 1, 1))
                m.box((ua - .025, -.13, a), (ua + .025, -.05, b), "metal", trim, True)
            if b - a > 1.3:
                m.box((u0, -.13, a + (b - a) * .62), (u1, -.06, a + (b - a) * .62 + .05), "metal", trim, True)
        elif kind == "shutter":
            up = R.choice((0, 0, 0, 0.12, 0.45)) * (b - a)
            m.face([(u0, -.15, a + up), (u1, -.15, a + up), (u1, -.15, b), (u0, -.15, b)], "shutter", jitter(R.choice((GREY, (0.42, 0.43, 0.43), BLUE))))
            m.box((u0, -.19, a + up - .08), (u1, -.11, a + up), "metal", DGREY, True)
            m.face([(u0, -.9, a), (u1, -.9, a), (u1, -.9, b), (u0, -.9, b)], "dark")
            m.box((u0 - .15, 0, b + .02), (u1 + .15, .42, b + .5), "metal", jitter(GREY), True)
            for u in (u0 - .32, u1 + .32):   # crash posts
                m.tube((u, .55, 0), (u, .55, 1.0), .085, "worn", YELLOW)
        elif kind == "door":
            m.face([(u0, -.08, a), (u1, -.08, a), (u1, -.08, b), (u0, -.08, b)], "metal", jitter(R.choice((GREY, BLUE, GREEN))))
            m.box((u0 - .3, 0, b + .25), (u1 + .3, .9, b + .32), "metal", GREY, True)
        elif kind == "louver":
            m.face([(u0, -.15, a), (u1, -.15, a), (u1, -.15, b), (u0, -.15, b)], "dark")
            for k in range(int((b - a) / .16)):
                m.face([(u0, 0.02, a + k * .16), (u1, 0.02, a + k * .16), (u1, -.1, a + k * .16 + .13), (u0, -.1, a + k * .16 + .13)], "steel", GREY)
    m.M = old


def dress(m, F, width, h, tint):
    """Wall fittings: plinth, corner trim, eave gutter and downpipes, lamps, conduit, vents."""
    old, m.M = m.M, F
    m.box((-.06, -.05, h - .12), (width + .06, .22, h + .10), "metal", jitter(tint, .06), True)
    for u in (0, width):
        m.box((u - .12, -.1, 0), (u + .12, .06, h), "metal", jitter(tint, .06))
    u = R.uniform(1, 3)
    while u < width - .5:
        m.tube((u, .14, .25), (u, .14, h - .1), .075, "metal", jitter((0.40, 0.41, 0.41)), n=8)
        m.tube((u, .14, .27), (u, .42, .12), .075, "metal", GREY, n=8)
        u += R.uniform(7.5, 9.5)
    z = h * R.uniform(.52, .60)
    m.box((.5, 0, z), (width - .5, .10, z + .10), "steel", GREY, True)
    for _ in range(int(width / 9)):
        u = R.uniform(2, width - 2)
        m.box((u, 0, z + .5), (u + .8, .35, z + 1.3), "metal", jitter(GREY), True)
    m.M = old


def gable(m, x0, y0, w, d, h, rise, ridge, mat, tint, wtint, monitor=False, over=.5):
    """Gable roof. ridge: axis the ridge runs along."""
    old = m.M
    if ridge == "x":
        m.M = old @ Matrix.Translation((x0, y0 + d, 0)) @ Matrix.Rotation(-pi / 2, 4, "Z")
        w, d = d, w
    else:
        m.M = old @ Matrix.Translation((x0, y0, 0))
    s = rise / (w / 2)
    for a, b in ((-over, w / 2), (w + over, w / 2)):
        za = h - over * s + .12
        n = max(1, int(d / 24))
        for k in range(n):
            p, q = -over + k * (d + 2 * over) / n, -over + (k + 1) * (d + 2 * over) / n
            m.face([(a, p, za), (a, q, za), (b, q, h + rise + .12), (b, p, h + rise + .12)], mat, jitter(tint, .05))
        m.box((min(a, a - .02), -over, za - .24), (max(a, a + .02), d + over, za), "metal", wtint)
        # skylight sheets
        u = R.uniform(4, 7)
        while u < d - 3:
            f0, f1 = .18, .80
            pa = [a + (b - a) * f for f in (f0, f1)]
            pz = [za + (h + rise + .12 - za) * f + .03 for f in (f0, f1)]
            m.face([(pa[0], u, pz[0]), (pa[0], u + .9, pz[0]), (pa[1], u + .9, pz[1]), (pa[1], u, pz[1])], mat, jitter((0.36, 0.40, 0.36)))
            u += R.uniform(6.5, 8.5)
    for y in (0, d):
        m.face([(0, y, h), (w, y, h), (w / 2, y, h + rise)], "panel", wtint)
    for y in (-over, d + over):
        for a in (-over, w + over):
            za = h - over * s + .12
            m.face([(a, y, za - .26), (w / 2, y, h + rise - .14), (w / 2, y, h + rise + .16), (a, y, za + .04)], "metal", wtint)
    if monitor:
        c = w / 2
        m.box((c - 1.6, 2, h + rise - .5), (c + 1.6, d - 2, h + rise + 1.0), "steel", (0.30, 0.31, 0.32))
        for side in (-1, 1):
            m.face([(c + side * 2.1, 1.6, h + rise + .95), (c + side * 2.1, d - 1.6, h + rise + .95), (c, d - 1.6, h + rise + 1.5), (c, 1.6, h + rise + 1.5)], mat, jitter(tint, .05))
    else:
        m.box((w / 2 - .3, -over, h + rise + .02), (w / 2 + .3, d + over, h + rise + .22), "metal", jitter(tint, .08))
    m.M = old


def sawtooth(m, x0, y0, w, d, h, rise, n, tint, wtint):
    """Sawtooth roof: slopes facing left (sun) and vertical skylights facing right."""
    tw = w / n
    for k in range(n):
        a, b = x0 + k * tw, x0 + (k + 1) * tw
        for j in range(3):
            p, q = y0 - .4 + j * (d + .8) / 3, y0 - .4 + (j + 1) * (d + .8) / 3
            m.face([(a, p, h + .1), (a, q, h + .1), (b + .35, q, h + rise + .15), (b + .35, p, h + rise + .15)], "roof", jitter(tint, .07))
        for y in (y0, y0 + d):
            m.face([(a, y, h), (b, y, h), (b, y, h + rise)], "panel", wtint)
        # sawtooth edge trim and valley gutters
        for y in (y0 - .42,):
            m.face([(a, y, h - .12), (b + .36, y, h + rise - .08), (b + .36, y, h + rise + .20), (a, y, h + .16)], "metal", WHITE)
        m.box((b - .1, y0 - .4, h - .02), (b + .45, y0 + d + .4, h + .22), "steel", GREY)
        wall(m, frame((b, y0, 0), "E"), d, h + rise, "panel", wtint,
             [(u, min(u + 5.6, d - .3), h + .75, h + rise - .35, "win") for u in np.arange(.5, d - 1, 6.0)], z0=h)


def hall(name, x, y, w, d, h, roof, wtint, rtint, ridge="y", rise=None, holes_s=None, holes_e=None, holes_w=None, monitor=False, teeth=6, wmat="panel"):
    m = Mesh()

    def auto(width):
        out, u = [], R.uniform(2, 4)
        while u < width - 7:
            k = R.random()
            if k < .42:
                out.append((u, u + 4.6, 0, 4.8, "shutter"))
            elif k < .55:
                out.append((u, u + 1.0, 0, 2.15, "door"))
            elif k < .85:
                out.append((u, u + 5.0, 1.3, 2.9, "win"))
            u += R.uniform(6, 8)
        if h > 7:
            out += [(u, min(u + 5.0, width - 1), h - 2.0, h - .9, "win") for u in np.arange(1.5, width - 4, 6.5)]
        return out
    for facing, org, width, holes in (("S", (x, y, 0), w, holes_s), ("N", (x, y + d, 0), w, []),
                                      ("E", (x + w, y, 0), d, holes_e), ("W", (x, y, 0), d, holes_w)):
        F = frame(org, facing)
        wall(m, F, width, h, wmat, wtint, auto(width) if holes is None else holes)
        dress(m, F, width, h, wtint)
        openings = [(q[0] - .1, q[1] + .1) for q in (holes or []) if q[2] == 0]
        old, m.M = m.M, F
        u = 0
        for a, b in sorted(openings) + [(width, width)]:
            if a > u and holes is not None:
                m.box((u, -.05, 0), (a, .05, .95), "concrete", (0.36, 0.35, 0.33))
            u = b
        m.M = old
    rise = rise if rise is not None else (w if ridge == "y" else d) * .11
    if roof == "saw":
        sawtooth(m, x, y, w, d, h, rise, teeth, rtint, wtint)
        zf = lambda px, py: h + .1 + ((px - x) % (w / teeth)) / (w / teeth) * rise
    elif roof == "gable":
        gable(m, x, y, w, d, h, rise, ridge, "roof", rtint, wtint, monitor)
        if ridge == "y":
            zf = lambda px, py: h + .1 + rise * (1 - abs(px - x - w / 2) / (w / 2))
        else:
            zf = lambda px, py: h + .1 + rise * (1 - abs(py - y - d / 2) / (d / 2))
    else:
        m.face([(x, y, h - .25), (x + w, y, h - .25), (x + w, y + d, h - .25), (x, y + d, h - .25)], "concrete", (0.12, 0.235, 0.165))
        for lo, hi in (((x, y, h - .3), (x + w, y + .22, h + .75)), ((x, y + d - .22, h - .3), (x + w, y + d, h + .75)),
                       ((x, y, h - .3), (x + .22, y + d, h + .75)), ((x + w - .22, y, h - .3), (x + w, y + d, h + .75))):
            m.box(lo, hi, "concrete", (0.44, 0.43, 0.40))
        zf = lambda px, py: h - .25
    put(m.build(name))
    return zf


# ---------------------------------------------------------------- parts (one mesh, used many times)

def fan_disc(m, x, y, z, r):
    m.tube((x, y, z), (x, y, z + .10), r, "metal", DGREY, n=18)
    m.tube((x, y, z + .10), (x, y, z + .115), r * .86, "dark", n=18)
    for a in range(5):
        c, s = cos(a * 2 * pi / 5), sin(a * 2 * pi / 5)
        m.face([(x + c * .1, y + s * .1, z + .13), (x + c * r * .8 - s * .12, y + s * r * .8 + c * .12, z + .13), (x + c * r * .8 + s * .12, y + s * r * .8 - c * .12, z + .16)], "steel", GREY)
    m.tube((x, y, z + .1), (x, y, z + .18), r * .2, "metal", GREY, n=10)


def p_aircon():
    m = Mesh()
    m.box((-1.35, -.8, .15), (1.35, .8, 1.75), "metal", (0.52, 0.52, 0.49), True)
    for x in (-1.2, 1.0):
        m.box((x, -.85, 0), (x + .2, .85, .15), "steel", GREY, True)
    for y in (-.81, .81):
        for k in range(12):
            m.box((-1.2, y - .015, .35 + k * .1), (1.2, y + .015, .40 + k * .1), "dark")
    m.box((-1.37, -.6, .3), (-1.35, .6, 1.5), "dark")
    fan_disc(m, -.66, 0, 1.75, .52)
    fan_disc(m, .66, 0, 1.75, .52)
    return m.build("aircon")


def p_condenser():
    m = Mesh()
    m.box((-.45, -.18, .12), (.45, .18, .95), "metal", (0.58, 0.57, 0.53), True)
    m.box((-.45, -.2, 0), (-.36, .2, .12), "steel", GREY)
    m.box((.36, -.2, 0), (.45, .2, .12), "steel", GREY)
    m.tube((-.1, -.18, .54), (-.1, -.20, .54), .32, "dark", n=18)
    m.tube((-.1, -.20, .54), (-.1, -.21, .54), .08, "metal", GREY, n=10)
    return m.build("condenser")


def p_turbine():
    m = Mesh()
    m.revolve([(.42, -.6), (.42, .45), (.36, .5)], "steel", STEEL, 16)
    m.revolve([(.34, .5), (.50, .66), (.54, .84), (.42, 1.04), (.10, 1.12)], "steel", STEEL, 16)
    for a in range(16):
        c, s = cos(a * pi / 8), sin(a * pi / 8)
        m.face([(c * .40, s * .40, .54), (c * .58, s * .58, .84), (c * .44, s * .44, 1.03), (c * .50, s * .50, .84)], "steel", GREY)
    return m.build("turbine")


def p_stack():
    m = Mesh()
    m.box((-.55, -.55, -.7), (.55, .55, .35), "metal", GREY)
    m.tube((0, 0, .35), (0, 0, 2.7), .28, "steel", STEEL, n=16)
    m.revolve([(.30, 2.95), (.62, 2.95), (.05, 3.25)], "steel", STEEL, 16)
    for a in range(4):
        c, s = cos(a * pi / 2) * .27, sin(a * pi / 2) * .27
        m.tube((c, s, 2.7), (c, s, 2.97), .02, "steel", GREY, n=4)
    return m.build("stack")


def p_duct():
    m = Mesh()
    m.box((-.5, -3.2, .5), (.5, 3.2, 1.4), "steel", STEEL, True)
    for k in range(6):
        y = -3.2 + k * 1.28
        m.box((-.55, y - .03, .45), (.55, y + .03, 1.45), "steel", GREY, True)
    m.box((-.5, 3.2, -.6), (.5, 4.2, 1.4), "steel", STEEL, True)
    for y in (-2.6, 0, 2.6):
        for x in (-.45, .45):
            m.box((x - .04, y - .04, -.5), (x + .04, y + .04, .5), "steel", GREY)
    m.box((-.8, -4.9, .1), (.8, -3.2, 1.7), "metal", (0.28, 0.36, 0.33), True)
    return m.build("duct")


def p_tank():
    """Sectional water tank for rooftops."""
    m = Mesh()
    for i in range(3):
        for j in range(2):
            for k in range(2):
                m.box((i * 1.0 + .015, j * 1.0 + .015, .4 + k * 1.0 + .015), (i + .985, j + .985, .4 + k + .985), "metal", (0.50, 0.53, 0.50), True)
    m.box((.04, .04, .42), (2.96, 1.96, 2.36), "metal", (0.20, 0.22, 0.21))
    for x in (0, 1.4, 2.8):
        m.box((x, 0, 0), (x + .2, 2, .4), "concrete", (0.4, 0.4, 0.38))
    return m.build("tank")


def p_lamp():
    m = Mesh()
    m.box((-.25, -.25, 0), (.25, .25, .3), "concrete", (0.4, 0.4, 0.38))
    m.tube((0, 0, .3), (0, 0, 8), .085, "metal", (0.40, 0.42, 0.42), .055, 8)
    m.tube((0, 0, 7.9), (1.5, 0, 8.35), .045, "metal", (0.40, 0.42, 0.42), n=8)
    m.box((1.3, -.16, 8.28), (2.05, .16, 8.42), "metal", GREY, True)
    m.face([(1.4, -.12, 8.27), (2.0, -.12, 8.27), (2.0, .12, 8.27), (1.4, .12, 8.27)], "lamp", WARM)
    return m.build("lamp")


def wheel(m, x, y, r, w):
    """Only records where wheels go; vehicle() attaches the real wheels and rolls them."""
    m.axles.append((x, y, r, w))


def p_wheel():
    """Radius 1, width 1. Spokes must be visible for rolling to be visible."""
    m = Mesh()
    ring = lambda r, y: [(r * cos(2 * pi * k / 28), y, r * sin(2 * pi * k / 28)) for k in range(28)]
    m.loft([ring(.70, -.5), ring(.96, -.5), ring(1, -.36), ring(1, .36), ring(.96, .5), ring(.70, .5)], "rubber", caps=False)
    m.tube((0, -.40, 0), (0, .40, 0), .70, "dark", n=28)
    for s in (-1, 1):
        m.loft([ring(.70, s * .46), ring(.60, s * .46)], "steel", (0.42, 0.42, 0.43), caps=False)
        m.tube((0, s * .38, 0), (0, s * .45, 0), .17, "steel", (0.42, 0.42, 0.43), n=10)
        for k in range(5):
            c, d = cos(2 * pi * k / 5), sin(2 * pi * k / 5)
            q = [(.12, -.10), (.64, -.13), (.64, .13), (.12, .10)]
            m.face([(c * u - d * v, s * .44, d * u + c * v) for u, v in q], "steel", (0.42, 0.42, 0.43))
    return m.build("wheel")


# points that define the side profile. top=centre height line, belt=line below the windows, side=side window range, glass=windscreen and rear window range
CARS = {
    "sedan": dict(W=.93, wheels=(1.47, -1.36), r=.335, pillar=(-.32,), side=(.78, -1.42), glass=((1.12, .26), (-1.12, -1.80)),
                  top=((2.46, .60), (2.40, .69), (2.2, .765), (1.7, .86), (1.15, .935), (.24, 1.40), (-.2, 1.46), (-.7, 1.455), (-1.1, 1.39), (-1.85, 1.10), (-2.25, 1.075), (-2.40, 1.0), (-2.46, .88)),
                  belt=((2.46, .57), (2.2, .72), (1.15, .895), (0, .935), (-1.2, .98), (-1.9, 1.02), (-2.3, 1.0), (-2.46, .84))),
    "compact": dict(W=.90, wheels=(1.38, -1.30), r=.32, pillar=(-.22,), side=(.80, -1.30), glass=((1.14, .32), (-.95, -1.72)),
                    top=((2.30, .60), (2.24, .69), (2.05, .76), (1.6, .85), (1.16, .92), (.30, 1.36), (-.1, 1.42), (-.55, 1.41), (-.95, 1.34), (-1.78, 1.06), (-2.12, 1.04), (-2.26, .97), (-2.32, .84)),
                    belt=((2.30, .57), (2.05, .71), (1.16, .88), (0, .92), (-1.2, .97), (-1.8, 1.0), (-2.15, .97), (-2.32, .80))),
    "suv": dict(W=.94, wheels=(1.40, -1.33), r=.365, pillar=(-.30, -1.22), side=(.86, -1.88), glass=((1.18, .46), (-1.86, -2.16)),
                top=((2.34, .74), (2.28, .86), (2.05, .95), (1.6, 1.03), (1.20, 1.08), (.44, 1.60), (0, 1.68), (-1.2, 1.67), (-1.80, 1.61), (-2.18, 1.16), (-2.30, 1.0), (-2.34, .86)),
                belt=((2.34, .70), (2.05, .90), (1.2, 1.03), (0, 1.06), (-1.3, 1.10), (-1.9, 1.13), (-2.2, 1.08), (-2.34, .82))),
    "van": dict(W=.99, wheels=(1.62, -1.62), r=.345, pillar=(.42, -.95), side=(1.36, -2.30), glass=((1.92, 1.20), (-2.36, -2.52)),
                top=((2.60, .82), (2.54, .95), (2.35, 1.03), (1.95, 1.15), (1.16, 1.78), (.6, 1.91), (-.8, 1.95), (-2.25, 1.90), (-2.45, 1.45), (-2.54, 1.05), (-2.60, .90)),
                belt=((2.60, .78), (2.35, .98), (1.9, 1.08), (0, 1.12), (-1.5, 1.13), (-2.3, 1.13), (-2.60, .86))),
}


def p_car(kind):
    """Body and glass as one shell. Wheel arches are really cut into the lower edge. Front is +X."""
    c = CARS[kind]
    W, r, arch = c["W"], c["r"], c["r"] + .05
    front, rear = c["top"][0][0], c["top"][-1][0]
    line = lambda pts, x: float(np.interp(-x, [-p[0] for p in pts], [p[1] for p in pts]))
    soft = lambda pts, x: sum(line(pts, min(front, max(rear, x + d))) for d in (-.08, -.04, 0, .04, .08)) / 5   # round off the creases
    ends = lambda x, a, b, m0=0.0: float(np.interp(x, [rear, rear + .32, rear + .75, front - .65, front - .32, front], [b, b * .45, m0, m0, a * .40, a]))
    (cowl, roof_f), (roof_r, deck) = c["glass"]

    def ring(x):
        b, w = soft(c["belt"], x), W * (1 - ends(x, .10, .09))
        t = max(soft(c["top"], x), b + .015)
        zb = .20 + ends(x, .09, .11)
        for xw in c["wheels"]:
            if abs(x - xw) < arch:
                zb = max(zb, r + math.sqrt(arch ** 2 - (x - xw) ** 2))
        flare = .014 * sum(max(0, 1 - abs(x - xw) / .55) for xw in c["wheels"])
        h, up = t - b, min(1, (t - b) / .25)
        rail = w * .915 - .44 * max(h - .06, 0)
        inner = rail - .02 - .035 * up
        half = [(w * .94, zb), (w * .995 + flare, zb + .05), (w + flare * .6, zb + (b - .10 - zb) * .5), (w * .988, b - .10), (w * .955, b - .018), (w * .915, b + .012),
                (rail, b + .012 + max(h - .07, .003)), (inner, (b + .65 * h) * (1 - up) + (t - .024) * up), (inner * .55, t - .006 - .010 * (1 - up)), (0, t)]
        side = ends(x, .30, -.20)
        bow = float(np.interp(x, [rear, deck, roof_r, 0, roof_f, cowl, front - .5, front], [-.20, -.12, -.06, 0, .09, .15, .10, .30]))
        out = [(x - (side if k < 5 else bow) * min(1, y / w) ** 2, y, z) for k, (y, z) in enumerate(half)]
        return out + [(px, -y, z) for px, y, z in reversed(out[:-1])]
    xs = set(np.arange(rear, front, .055).round(4).tolist()) | {front}
    for xw in c["wheels"]:
        xs |= {round(xw + arch * cos(a * pi / 12), 4) for a in range(13)}
        xs |= {xw + arch + .004, xw - arch - .004}
    xs = sorted(xs, reverse=True)

    def skin(a, b):
        k, x = b if b < 9 else 17 - b, (xs[a] + xs[a + 1]) / 2
        if b == 18:
            return "dark"
        cabin = c["side"][1] < x < c["side"][0]
        if k == 5 and cabin:
            return "dark" if any(abs(x - q) < .055 for q in c["pillar"]) else "carglass"
        if k == 4 and cabin:
            return "dark"
        if k in (7, 8) and (roof_f + .02 < x < cowl - .02 or deck + .03 < x < roof_r - .02):
            return "carglass"
        if k == 0 and kind in ("suv", "van"):
            return "dark"
        return "car"
    m = Mesh()
    m.loft([ring(x) for x in xs], skin, caps="car")

    def on(x, k, off):
        a, f = int(min(k, 8.999)), k - int(min(k, 8.999))
        p, q = Vector(ring(x)[a]), Vector(ring(x)[a + 1])
        v = p.lerp(q, f)
        return v + Vector((off * .6 * (1 if x > 0 else -1) if abs(x) > front - .7 else 0, off, off * .3))

    def patch(x0, x1, k0, k1, mat, tint=(1, 1, 1), off=.008, nx=6, nk=4):
        for s in (1, -1):
            g = [[on(x0 + (x1 - x0) * i / nx, k0 + (k1 - k0) * j / nk, off) for j in range(nk + 1)] for i in range(nx + 1)]
            m.loft([[(p.x, p.y * s, p.z) for p in row] for row in g], mat, tint, caps=False, closed=False)
    # lights: a bright strip on a dark housing
    patch(front - .02, front - .50, 3.05, 4.7, "dark")
    patch(front - .03, front - .44, 3.65, 4.4, "sign", (0.80, 0.82, 0.84), .014)
    patch(rear + .02, rear + .36, 2.95, 4.5, "sign", (0.30, 0.008, 0.008), .010)
    for x in (c["side"][0] + .02, c["pillar"][0], c["pillar"][-1] - .55 if len(c["pillar"]) == 1 else c["pillar"][-1]):   # door seams
        patch(x, x - .016, .8, 4, "dark", off=.004, nx=1)
    for x in (c["pillar"][0] + .20, c["pillar"][-1] - .36):   # handles
        patch(x, x - .17, 3.0, 3.22, "steel", (0.3, 0.3, 0.31), .016, 1, 1)
    face = lambda y: front - .30 * min(1, abs(y) / (W * .9)) ** 2

    def nose(y0, y1, z0, z1, mat, tint=(1, 1, 1), off=.012, back=False):
        n = 8
        for i in range(n):
            a, b = y0 + (y1 - y0) * i / n, y0 + (y1 - y0) * (i + 1) / n
            fx = (lambda y: rear + .20 * min(1, abs(y) / (W * .91)) ** 2 - off) if back else (lambda y: face(y) + off)
            m.face([(fx(a), a, z0), (fx(b), b, z0), (fx(b), b, z1), (fx(a), a, z1)], mat, tint)
    z = line(c["belt"], front)
    nose(-W * .52, W * .52, z - .17, z - .02, "dark")
    nose(-W * .70, W * .70, .30, .37, "dark")
    nose(-.26, .26, z - .16, z - .06, "sign", (0.62, 0.62, 0.60), .02)
    z = line(c["belt"], rear)
    nose(-W * .72, W * .72, .32, .42, "dark", back=True)
    nose(-.26, .26, z - .22, z - .12, "sign", (0.62, 0.62, 0.60), .016, True)
    for xw in c["wheels"]:
        m.box((xw - arch + .02, -W * .90, .22), (xw + arch - .02, W * .90, r + arch - .03), "dark", bottom=True)
        for s in (-1, 1):
            wheel(m, xw, s * (W - .115), r, .225)
    for s in (-1, 1):   # mirrors
        x, y, zz = c["side"][0] - .06, W * .93, line(c["belt"], c["side"][0]) + .07
        m.ball((x, s * (y + .13), zz), .10, "car", n=10, m=6, squash=.72)
        m.tube((x, s * (y - .02), zz - .05), (x, s * (y + .10), zz - .02), .025, "dark", n=5)
    return m.build("car_" + kind)


def truck_cab(m, x, L, W, z0, H, tint, nose=1.0, lamp="sign"):
    """Cab-over cabin. Its front face is at x."""
    prof = [(x - L, z0), (x - L, H - .06), (x - L + .12, H), (x - .62 * nose - .1, H), (x - .40 * nose, H - .08), (x - .10 * nose, z0 + (H - z0) * .47), (x, z0 + (H - z0) * .36), (x, z0)]
    rings = [[(px, y * k, z) for px, z in prof] for y, k in ((-W / 2, .985), (-W / 2 + .06, 1), (W / 2 - .06, 1), (W / 2, .985))]
    m.loft(rings, "car", tint, smooth=False)
    a, b = (x - .10 * nose, z0 + (H - z0) * .49), (x - .38 * nose, H - .12)
    m.face([(a[0] + .03, -W * .44, a[1]), (a[0] + .03, W * .44, a[1]), (b[0] + .03, W * .41, b[1]), (b[0] + .03, -W * .41, b[1])], "carglass")
    for s in (-1, 1):
        y = s * (W / 2 + .004)
        m.face([(x - .28, y, a[1] + .02), (x - L + .35, y, a[1] + .02), (x - L + .35, y, H - .22), (x - .16 - .36 * nose, y, H - .22)], "carglass")
        m.box((x - .1, min(y, y + s * .20), a[1] + .05), (x + .02, max(y, y + s * .20), a[1] + .42), "dark", bottom=True)
        y0, y1 = sorted((s * W * .32, s * W * .47))
        m.box((x - .02, y0, z0 + .16), (x + .02, y1, z0 + .34), lamp, (0.8, 0.8, 0.76), True)
    m.box((x - .02, -W * .28, z0 + .22), (x + .015, W * .28, z0 + .50), "dark", bottom=True)
    m.box((x - .3, -W / 2, z0 - .18), (x + .06, W / 2, z0 + .10), "metal", GREY, True)


def p_truck(kind):
    m = Mesh()
    if kind == "small":        # 1-tonne truck
        truck_cab(m, 2.5, 1.55, 1.70, .60, 1.98, (1, 1, 1), nose=.45)
        m.box((-2.55, -.86, .72), (.88, .86, .84), "worn", DGREY, True)
        for lo, hi in (((-2.55, -.88, .84), (.88, -.84, 1.20)), ((-2.55, .84, .84), (.88, .88, 1.20)), ((-2.58, -.88, .84), (-2.54, .88, 1.20)), ((.84, -.88, .84), (.90, .88, 1.62))):
            m.box(lo, hi, "car", (1, 1, 1), True)
        for x in (1.75, -1.5):
            for s in (-1, 1):
                wheel(m, x, s * .77, .34, .20)
                m.tube((x, s * .70, .36), (x, s * .853, .36), .40, "dark", n=18)
        m.box((-2.4, -.35, .35), (1, .35, .72), "dark", bottom=True)
        for k in range(4):
            m.box((-2.2 + k * .72, -.6, .84), (-1.6 + k * .72, .55, 1.25 + .16 * (k % 2)), "cloth", jitter((0.36, 0.27, 0.17), .3))
    elif kind == "wing":       # wing-body truck
        truck_cab(m, 4.6, 2.0, 2.30, .75, 2.75, (1, 1, 1))
        m.box((-4.6, -1.22, 1.05), (2.45, 1.22, 3.65), "siding", (0.60, 0.61, 0.60), True)
        for lo, hi in (((-4.62, -1.25, 1.0), (2.47, 1.25, 1.12)), ((-4.62, -1.25, 3.58), (2.47, 1.25, 3.68))):
            m.box(lo, hi, "steel", STEEL, True)
        for x in (-4.61, 2.38):
            for s in (-1.25, 1.17):
                m.box((x, s, 1.05), (x + .1, s + .08, 3.65), "steel", STEEL)
        m.box((-4.65, -.015, 1.1), (-4.6, .015, 3.55), "dark")
        m.box((-4.4, -.45, .55), (3.4, .45, 1.0), "dark", bottom=True)
        for x in (3.55, -2.2, -3.25):
            for s in (-1, 1):
                wheel(m, x, s * 1.0, .48, .30)
        for s in (-1.2, 1.15):
            m.box((-1.4, s, .5), (2.3, s + .05, .95), "metal", GREY)
            m.box((-4.68, s * .85 - .1, .78), (-4.62, s * .85 + .2, .95), "sign", (0.45, 0.02, 0.01), True)
    else:                      # container trailer
        truck_cab(m, 8.0, 2.3, 2.45, .85, 3.35, (1, 1, 1), lamp="glow")
        m.box((-7.6, -.5, .85), (7, .5, 1.15), "worn", DGREY, True)
        m.box((-7.6, -1.2, 1.15), (4.6, 1.2, 1.28), "worn", DGREY, True)
        for x in (6.9, 3.9, 2.7, -4.6, -5.8, -7.0):
            for s in (-1, 1):
                wheel(m, x, s * 1.02, .50, .32)
        m.box((5.0, -1.0, 1.15), (5.6, 1.0, 2.6), "dark", bottom=True)
    return m.build("truck_" + kind)


def p_container():
    m = Mesh()
    m.box((-6.05, -1.18, .12), (6.05, 1.18, 2.52), "panel")
    m.box((-6.05, -1.18, .10), (6.05, 1.18, .14), "worn", GREY, True)
    for x in (-6.1, 5.95):
        for y in (-1.22, 1.07):
            m.box((x, y, 0), (x + .15, y + .15, 2.59), "worn", (.9, .9, .9), True)
    for y in (-1.22, 1.10):
        for z in (0, 2.47):
            m.box((-6.1, y, z), (6.1, y + .12, z + .12), "worn", (.9, .9, .9), True)
    for x in (-6.1, 5.98):
        for z in (0, 2.47):
            m.box((x, -1.2, z), (x + .12, 1.2, z + .12), "worn", (.9, .9, .9), True)
    for y in (-.8, -.3, .3, .8):
        m.tube((-6.12, y, .2), (-6.12, y, 2.45), .025, "steel", STEEL, n=6)
    return m.build("container")


def p_forklift():
    m = Mesh()
    m.box((-1.15, -.52, .32), (.45, .52, .82), "worn", YELLOW, True)
    m.loft([[(-1.28, y, .30), (-1.28, y, 1.0), (-1.15, y, 1.12), (-.62, y, 1.12), (-.55, y, .30)] for y in (-.53, .53)], "worn", DGREY, smooth=False)
    m.box((-.45, -.25, .82), (.0, .25, .98), "dark")
    m.box((-.55, -.25, .95), (-.42, .25, 1.5), "dark")
    for y in (-.48, .48):
        m.tube((-.95, y, 1.1), (-.75, y, 2.12), .035, "worn", DGREY, n=6)
        m.tube((.42, y, .8), (.18, y, 2.12), .035, "worn", DGREY, n=6)
    for k in range(6):
        m.box((-.78 + k * .19, -.5, 2.10), (-.74 + k * .19, .5, 2.15), "worn", DGREY, True)
    for y in (-.36, .28):
        m.box((.62, y, .08), (.74, y + .08, 2.25), "steel", (0.14, 0.14, 0.15))
        m.box((.80, y - .02, .06), (1.95, y + .10, .11), "steel", (0.2, 0.2, 0.2), True)
    m.box((.72, -.48, .1), (.80, .48, .75), "steel", (0.14, 0.14, 0.15), True)
    for x, r in ((.32, .33), (-.85, .27)):
        for s in (-1, 1):
            wheel(m, x, s * .44, r, .24)
    m.tube((.05, 0, .85), (.22, 0, 1.18), .02, "dark", n=5)
    return m.build("forklift")


def p_pallet(kind):
    m = Mesh()
    for y in (-.5, -.05, .4):
        m.box((-.6, y, 0), (.6, y + .1, .10), "cloth", (0.30, 0.20, 0.11))
    m.box((-.6, -.5, .10), (.6, .5, .14), "cloth", (0.33, 0.22, 0.12), True)
    if kind == "box":
        for i in range(3):
            for j in range(2):
                for k in range(3):
                    if (i, j, k) != (2, 1, 2):
                        m.box((-.57 + i * .38, -.46 + j * .46, .14 + k * .36), (-.20 + i * .38, -.01 + j * .46, .49 + k * .36), "cloth", jitter((0.36, 0.25, 0.15), .2))
    elif kind == "wrap":
        m.box((-.56, -.46, .14), (.56, .46, 1.35), "car", (0.34, 0.38, 0.40))
    elif kind == "drum":
        for x in (-.3, .3):
            for y in (-.24, .24):
                m.tube((x, y, .14), (x, y, 1.02), .28, "worn", jitter(BLUE, .3), n=14)
                m.tube((x, y, .56), (x, y, .60), .295, "worn", BLUE, n=14)
    else:   # stack of empty pallets
        for k in range(1, R.randint(6, 9)):
            dx = R.uniform(-.03, .03)
            m.box((-.6 + dx, -.5, .04 + k * .14), (.6 + dx, .5, .10 + k * .14), "cloth", jitter((0.32, 0.22, 0.12), .2), True)
    return m.build("pallet_" + kind)


def p_tree(k):
    """Trunk and branches plus thousands of leaf pieces. Leaves cluster at branch ends."""
    r = random.Random(900 + k)
    m = Mesh()
    H = 5.2 + k * .7
    m.tube((0, 0, 0), (0, 0, H * .5), .13, "bark", r1=.08, n=8)
    tips = []
    for i in range(19):
        a, z = i * 2.4 + r.uniform(-.3, .3), H * r.uniform(.28, .5)
        L = H * r.uniform(.20, .36) * (1.1 if i < 12 else .6)
        p = Vector((cos(a) * L, sin(a) * L, z + L * r.uniform(.5, 1.25)))
        m.tube((0, 0, z), p, .045, "bark", r1=.015, n=5, caps=False)
        tips.append((p, r.uniform(.55, .95)))
    tips.append((Vector((0, 0, H * .84)), .9))
    base = [(0.050, 0.075, 0.022), (0.070, 0.078, 0.020), (0.040, 0.066, 0.026)][k]
    for p, rad in tips:
        shade = r.uniform(.7, 1.25)
        for _ in range(230):
            d = Vector((r.gauss(0, 1), r.gauss(0, 1), r.gauss(0, .8))).normalized() * rad * r.random() ** .45
            c, s = p + d, r.uniform(.07, .14)
            u = Vector((r.gauss(0, 1), r.gauss(0, 1), r.gauss(0, 1))).normalized()
            w = u.orthogonal().normalized() * s * .62
            u = u * s
            m.face([c - u, c + w, c + u, c - w], "leaf", tuple(x * shade for x in base))
    return m.build(f"tree{k}")


def p_person():
    """Separate torso, arms and legs so the figure can walk. Front is +X."""
    parts = {}
    for name, vest, hat, cloth in (("lime", (0.48, 0.62, 0.03), (0.72, 0.72, 0.70), (0.045, 0.055, 0.09)),
                                   ("orange", (0.75, 0.17, 0.02), (0.70, 0.47, 0.04), (0.10, 0.11, 0.12)),
                                   ("lime2", (0.48, 0.62, 0.03), (0.70, 0.47, 0.04), (0.09, 0.09, 0.075))):
        m = Mesh()
        ell = lambda z, a, b: [(a * cos(t * pi / 6), b * sin(t * pi / 6), z) for t in range(12)]
        m.loft([ell(.84, .105, .155), ell(.98, .115, .17), ell(1.0, .112, .165)], "cloth", cloth)
        m.loft([ell(.98, .125, .18), ell(1.15, .125, .185), ell(1.36, .128, .205), ell(1.44, .10, .17), ell(1.49, .06, .08)], "hivis", vest)
        for z in (1.10, 1.24):
            m.loft([ell(z, .130, .191), ell(z + .05, .131, .194)], "sign", (0.75, 0.76, 0.76), caps=False)
        m.tube((0, 0, 1.46), (.01, 0, 1.56), .052, "cloth", (0.38, 0.23, 0.16), n=8)
        m.ball((.015, 0, 1.63), .098, "cloth", (0.42, 0.26, 0.18), squash=1.18)
        m.revolve([(.150, 1.665), (.136, 1.69), (.125, 1.75), (.07, 1.80), (.01, 1.81)], "car", hat, 14)
        parts[name] = m.build("torso_" + name)
        m = Mesh()
        m.tube((0, 0, .02), (.01, 0, -.28), .052, "cloth", cloth, .045, 8)
        m.tube((.01, 0, -.28), (.07, 0, -.53), .043, "cloth", cloth, .035, 8)
        m.ball((.08, 0, -.58), .045, "cloth", (0.38, 0.24, 0.16), 8, 4)
        parts[name + "_arm"] = m.build("arm_" + name)
        m = Mesh()
        m.tube((0, 0, .03), (.012, 0, -.40), .085, "cloth", cloth, .062, 8)
        m.tube((.012, 0, -.40), (-.01, 0, -.80), .060, "cloth", cloth, .048, 8)
        m.box((-.07, -.045, -.88), (.19, .045, -.79), "dark", bottom=True)
        parts[name + "_leg"] = m.build("leg_" + name)
    return parts


def p_cone():
    m = Mesh()
    m.box((-.18, -.18, 0), (.18, .18, .04), "rubber")
    m.revolve([(.13, .04), (.085, .32)], "hivis", (0.70, 0.12, 0.02), 12)
    m.revolve([(.087, .32), (.065, .46)], "sign", (0.75, 0.75, 0.73), 12)
    m.revolve([(.066, .46), (.025, .72)], "hivis", (0.70, 0.12, 0.02), 12)
    return m.build("cone")


# ---------------------------------------------------------------- site layout

MOVERS = []   # (object, time t -> transform)
SHUTTER = .5   # the shutter is open for half the frame interval


def person(parts, kind, x, y, rot, speed=0.0, pose=(.1, -.1), scale=1.0, z=.012):
    phase = R.uniform(0, 2 * pi)
    arm = [R.uniform(-.25, .5), R.uniform(-.25, .5)]
    specs = [(parts[kind], 0, 0, 0)] + [(parts[kind + "_leg"], s * .09, .88, s) for s in (-1, 1)] + [(parts[kind + "_arm"], s * .235, 1.40, s) for s in (-1, 1)]
    for i, (me, oy, oz, s) in enumerate(specs):
        def where(t, oy=oy, oz=oz, s=s, i=i):
            root = at(x + cos(rot) * speed * t, y + sin(rot) * speed * t, z, rot, scale)
            if speed:
                sw = sin(2 * pi * speed / 1.435 * t + phase) * .42 * s * (1 if i in (1, 2) else -.8)
            else:
                sw = 0 if i == 0 else pose[(s + 1) // 2] if i in (1, 2) else -arm[(s + 1) // 2]
            return root @ Matrix.Translation((0, oy, oz)) @ Matrix.Rotation(sw if i else 0, 4, "Y") @ Matrix.Rotation(-s * .10 if i > 2 else 0, 4, "X")
        ob = put(me, where(0))
        if speed:
            MOVERS.append((ob, where))


def vehicle(P, kind, x, y, rot, color=(1, 1, 1), speed=0.0, z=.012):
    """Body plus wheels. When it moves, wheels roll by the distance travelled. Returns the body's position function."""
    root = lambda t: at(x + cos(rot) * speed * t, y + sin(rot) * speed * t, z, rot)
    specs = [(P[kind], lambda t: root(t), color)]
    for ax, ay, r, w in AXLES[P[kind].name]:
        phase, size = R.uniform(0, 6.28), Matrix.Diagonal((r, w, r, 1))
        specs.append((P["wheel"], lambda t, ax=ax, ay=ay, r=r, size=size, phase=phase:
                      root(t) @ Matrix.Translation((ax, ay, r)) @ Matrix.Rotation(phase + speed * t / r, 4, "Y") @ size, (1, 1, 1)))
    for mesh, fn, c in specs:
        ob = put(mesh, fn(0), c)
        if speed:
            MOVERS.append((ob, fn))
    return root


def ground():
    m = Mesh()
    rect = lambda x0, y0, x1, y1, z, mat, tint=(1, 1, 1): m.face([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], mat, tint)
    rect(-9000, -200, 9000, 12000, -.12, "soil")
    rect(-17, 20, 3, 900, .012, "asphalt")                              # inner road
    rect(-130, 20, -17, 121, .010, "asphalt", (1.12, 1.10, 1.06))
    rect(3, 20, 290, 900, .006, "yard")
    rect(-240, 121, -17, 900, .004, "yard", (0.8, 0.8, 0.8))
    for _ in range(26):   # patched areas
        x, y, w, h = R.uniform(-15, 0), R.uniform(70, 260), R.uniform(1.2, 4), R.uniform(2, 9)
        rect(x, y, min(x + w, 2.6), y + h, .0135, "asphalt", (R.uniform(.70, .90),) * 3)
    for x0, x1 in ((-17.5, -17.2), (3.2, 3.5)):   # kerbs
        m.box((x0, 20, 0), (x1, 560, .16), "concrete", (0.42, 0.41, 0.39))
    m.box((3.9, 20, 0), (4.5, 143, .022), "dark")                       # drain and covers
    for i in range(300):
        m.box((3.88, 50 + i * .31, .022), (4.52, 50.2 + i * .31, .036), "steel", DGREY)
    put(m.build("ground"))
    k = Mesh()
    W_, Y_ = (0.50, 0.50, 0.47), (0.52, 0.30, 0.03)
    mark = lambda x0, y0, x1, y1, c=W_, z=.0155: k.face([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], "mark", c)
    for i in range(30):
        mark(-7.08, 60 + i * 14, -6.94, 69 + i * 14, Y_)
    for x in (-16.6, 2.5):
        mark(x, 40, x + .13, 560)
    for i in range(7):
        mark(-16 + i * 2.7, 112, -14.6 + i * 2.7, 115.5)
    for x, y in ((-3.4, 84), (-12.6, 97), (-2.2, 133), (13, 131)):
        k.tube((x, y, .0), (x, y, .034), .36, "worn", (0.10, 0.10, 0.10), n=20)
    for a, b, c, d in ((12, 110.8, 24.4, 110.95), (12, 124, 24.4, 124.15), (12, 110.8, 12.15, 124), (24.25, 110.8, 24.4, 124)):   # storage bays
        mark(a, b, c, d, Y_)
    put(k.build("marks"))


def rail(m, pts, tint=GREY, r=.045, post_gap=2.7):
    """Handrail through a list of points."""
    for a, b in zip(pts, pts[1:]):
        a, b = Vector(a), Vector(b)
        for h in (.55, 1.1):
            m.tube(a + Vector((0, 0, h)), b + Vector((0, 0, h)), r, "steel", tint, n=5, caps=False)
        n = max(1, round((b - a).length / post_gap))
        for i in range(n + 1):
            p = a.lerp(b, i / n)
            m.tube(p, p + Vector((0, 0, 1.1)), r, "steel", tint, n=5, caps=False)


def vessel(m, r, z0, z1, tint, n=28):
    """Vertical pressure vessel: domed ends, stiffening bands, legs."""
    m.revolve([(.2, z0 - r * .5), (r * .7, z0 - r * .32), (r, z0), (r, z1), (r * .7, z1 + r * .32), (.2, z1 + r * .5)], "metal", tint, n)
    for z in np.arange(z0 + 1.5, z1, 3.1):
        m.revolve([(r + .02, z), (r + .09, z), (r + .09, z + .16), (r + .02, z + .16)], "steel", GREY, n)


def hero():
    """The hero plant: open steel process tower on the left where sun leaks through, boiler house with the sign on the right, chimney behind."""
    dark = (0.10, 0.13, 0.15)
    x0, y0, bx, by, zs = 8.0, 144.0, 5.4, 6.0, [0, 6, 11.5, 17, 22.5, 28, 33.5, 39]
    x1, y1 = x0 + 3 * bx, y0 + 3 * by
    m = Mesh()
    for i in range(4):
        for j in range(4):
            top = zs[-1] if i else zs[-2]
            m.box((x0 + i * bx - .22, y0 + j * by - .22, 0), (x0 + i * bx + .22, y0 + j * by + .22, top), "worn", dark)
    for k, z in enumerate(zs[1:], 1):
        first = 1 if k == len(zs) - 1 else 0
        for j in range(4):
            m.box((x0 + first * bx, y0 + j * by - .15, z - .45), (x1, y0 + j * by + .15, z), "worn", dark, True)
        for i in range(first, 4):
            m.box((x0 + i * bx - .15, y0, z - .45), (x0 + i * bx + .15, y1, z), "worn", dark, True)
        for i in range(first, 3):      # decks: left open in places so the sun leaks through
            for j in range(3):
                if R.random() < (.42 if i else .22):
                    m.box((x0 + i * bx, y0 + j * by, z), (x0 + (i + 1) * bx, y0 + (j + 1) * by, z + .06), "steel", DGREY, True)
        a = x0 + first * bx
        rail(m, [(a, y0, z), (x1, y0, z)], YELLOW if k % 2 else GREY)
        rail(m, [(a, y1, z), (a, y0, z)], GREY)
        for u in (a + 1.2, x1 - 3.0):
            m.box((u, y0 + .4, z - .62), (u + .5, y0 + .55, z - .50), "lamp", (1.0, 0.70, 0.40), True)
        for i in range(first, 3):      # bracing
            if (i + k) % 3 != 1:
                lo, hi = zs[k - 1], z
                p, q = x0 + i * bx, x0 + (i + 1) * bx
                yy = y0 + 3 * by * ((i + k) % 2)
                m.tube((p, yy, lo), (q, yy, hi), .10, "worn", dark, n=6)
                m.tube((q, yy, lo), (p, yy, hi), .10, "worn", dark, n=6)
    for x, y, r, a, b, c in ((x0 + 8.1, y0 + 8.6, 1.75, 7, 44, (0.42, 0.44, 0.45)), (x0 + 13.4, y0 + 5.5, 1.5, 13, 26.5, (0.36, 0.40, 0.42)), (x0 + 13.2, y0 + 13, 1.7, 7, 36, (0.40, 0.42, 0.42))):
        m.M = at(x, y)
        vessel(m, r, a, b, c)
    m.M = Matrix.Identity(4)
    for x, y, z, L, r in ((x0 + 6.2, y0 + 2.2, 13.0, 4.0, .95), (x0 + 11.6, y0 + 1.9, 24.0, 4.2, .85), (x0 + .8, y0 + 3.0, 18.2, 3.6, .75), (x0 + 6.4, y0 + 3.2, 30.0, 3.8, .9)):
        m.tube((x, y, z), (x + L, y, z), r, "metal", jitter((0.44, 0.45, 0.45)), n=20)       # horizontal drums
        for q in (.6, L - .8):
            m.box((x + q, y - r * .7, z - r - .5), (x + q + .25, y + r * .7, z - r * .5), "worn", dark)
    pipes = (STEEL, STEEL, (0.42, 0.43, 0.42), (0.40, 0.28, 0.08), (0.07, 0.22, 0.13), (0.34, 0.06, 0.04))
    for _ in range(34):                 # pipes that bend between floors
        r = R.choice((.08, .11, .15, .22, .30))
        c = R.choice(pipes)
        p = Vector((R.uniform(x0 + .4, x1 - .4), R.choice((y0 + R.uniform(.5, 2.4), R.uniform(y0, y1))), R.choice(zs[:4]) + R.uniform(.5, 2)))
        for step_ in range(R.randint(3, 6)):
            q = p.copy()
            if step_ % 2 == 0:
                q.z = min(38.0, p.z + R.uniform(4, 13))
            elif R.random() < .7:
                q.x = R.uniform(x0 + .4, x1 + 3)
            else:
                q.y = R.uniform(y0 + .5, y1)
            m.tube(p, q, r, "steel" if c is STEEL else "metal", jitter(c), n=8)
            m.ball(q, r * 1.08, "metal", c, 8, 4)
            p = q
    for k in range(len(zs) - 2):        # outer stairs on the left
        lo, hi, a, b = zs[k], zs[k + 1], y0 + 2, y0 + 11
        if k % 2:
            a, b = b, a
        for x in (x0 - 1.7, x0 - .7):
            m.tube((x, a, lo), (x, b, hi), .09, "worn", YELLOW, n=5)
            m.tube((x, a, lo + 1.05), (x, b, hi + 1.05), .045, "steel", YELLOW, n=5)
            for q in (0, .25, .5, .75, 1):
                p = Vector((x, a, lo)).lerp(Vector((x, b, hi)), q)
                m.tube(p, p + Vector((0, 0, 1.05)), .04, "steel", YELLOW, n=5)
        for q in range(20):
            p = Vector((0, a, lo)).lerp(Vector((0, b, hi)), (q + .5) / 20)
            m.box((x0 - 1.7, p.y - .13, p.z), (x0 - .7, p.y + .13, p.z + .04), "steel", GREY, True)
        m.box((x0 - 1.9, min(b, b + .1) - .9, hi - .1), (x0, b + .9, hi), "steel", GREY, True)
    m.tube((x0 + 13.2, y0 + 13, 37), (x0 + 13.2, y0 + 13, 50), .55, "steel", STEEL, n=14)      # exhaust stacks
    m.tube((x0 + 15.0, y0 + 14, 34), (x0 + 15.0, y0 + 14, 46), .38, "steel", STEEL, n=14)
    m.tube((x0 + 8.1, y0 + 8.6, 44.5), (x0 + 8.1, y0 + 8.6, 48), .16, "steel", STEEL, n=8)
    m.tube((x0 + 6, y0 + 3, 39), (x0 + 6, y0 + 3, 43), .18, "worn", YELLOW, n=8)      # jib crane
    m.tube((x0 + 9, y0 + 3, 42.8), (x0 + 2.4, y0 + 3, 43.2), .16, "worn", YELLOW, n=8)
    put(m.build("process_tower"))

    x, y, w, d, h = 27.0, 146.0, 32.0, 30.0, 29.0
    holes = [(3.0, 9.4, 0, 6.2, "open"), (12.4, 18.8, 0, 6.2, "open"), (22.5, 28.0, 0, 5.4, "shutter"), (29.6, 30.7, 0, 2.2, "door")]
    holes += [(u, u + 4.6, 9.4, 10.9, "win") for u in (2.2, 8.4, 14.6, 20.8)] + [(u, u + 4.6, 13.8, 15.3, "win") for u in (2.2, 8.4, 14.6, 20.8)]
    hall("boiler", x, y, w, d, h, "flat", (0.27, 0.33, 0.37), (0, 0, 0), holes_s=holes, holes_e=[], holes_w=[(3 + k * 7, 8 + k * 7, z, z + 1.6, "win") for k in range(3) for z in (9.4, 13.8, 24.0)])
    m = Mesh()
    m.face([(x, y, .02), (x + w, y, .02), (x + w, y + 13, .02), (x, y + 13, .02)], "yard", (1.2, 1.2, 1.15))
    m.box((x + .3, y + 13, 0), (x + w - .3, y + 13.2, 9), "panel", (0.35, 0.36, 0.34))
    m.box((x + .3, y + .3, 8.6), (x + w - .3, y + 13, 8.8), "dark", bottom=True)
    for i in range(6):       # machinery and columns inside
        a, b = x + 2 + i * 4.6, y + R.uniform(6, 10)
        c = jitter(R.choice(((0.04, 0.075, 0.06), (0.09, 0.09, 0.09), (0.04, 0.07, 0.10))))
        m.box((a, b, 0), (a + 2.6, b + 1.9, 1.9), "metal", c)
        m.box((a + .3, b + .3, 1.9), (a + 1.5, b + 1.5, 3.4), "metal", c)
        m.box((a, y + 4, 0), (a + .3, y + 4.3, 8.6), "metal", (0.20, 0.28, 0.33))
    m.box((x + 1.8, y - 2.8, 6.7), (x + 20.2, y, 6.86), "metal", BLUE, True)      # canopy
    for u in (2.0, 11, 20):
        m.tube((x + u, y - 2.6, 6.8), (x + u, y - .05, 8.6), .05, "steel", GREY, n=6)
    # roof: plant room, dust cyclones, ducts, handrails
    m.box((x + 3, y + 8, h), (x + 17, y + 25, h + 7.5), "panel", (0.24, 0.29, 0.33))
    m.box((x + 2.7, y + 7.7, h + 7.4), (x + 17.3, y + 25.3, h + 7.8), "metal", DGREY, True)
    rail(m, [(x + 3, y + 8, h + 7.8), (x + 17, y + 8, h + 7.8)])
    rail(m, [(x + .2, y + 14, h + .7), (x + .2, y + .2, h + .7), (x + w - .2, y + .2, h + .7)])
    for u in (20.5, 24.6, 28.7):
        m.M = at(x + u, y + 9)
        m.revolve([(.35, h + 1.2), (1.6, h + 4.6), (1.6, h + 8.2), (.7, h + 8.6), (.7, h + 9.6)], "steel", jitter(STEEL), 20)
        for a in range(4):
            c, s = cos(a * pi / 2 + .78) * 1.7, sin(a * pi / 2 + .78) * 1.7
            m.tube((c, s, h - .2), (c, s, h + 5), .09, "worn", dark, n=5)
    m.M = Matrix.Identity(4)
    m.tube((x + 17, y + 9, h + 9.4), (x + 29.6, y + 9, h + 9.4), .8, "steel", STEEL, n=16)
    for u in (6, 9.5, 13):
        m.tube((x + u, y + 5, h - .2), (x + u, y + 5, h + 3.4), .35, "steel", STEEL, n=12)
    # duct climbing the front and pipes crossing to the process tower
    m.tube((x + 30.0, y - 1.0, 5.6), (x + 30.0, y - 1.0, h + 2), .85, "steel", STEEL, n=18)
    m.tube((x + 30.0, y - 1.0, h + 2), (x + 30.0, y + 6, h + 2), .85, "steel", STEEL, n=18)
    for z in np.arange(7, h, 4.4):
        m.box((x + 29.0, y - 1.95, z), (x + 31.0, y, z + .18), "worn", dark, True)
    for z, r in ((12.4, .35), (13.4, .2), (18.0, .45), (22.0, .28), (26.4, .5), (31, .3)):
        yy = y0 + R.uniform(3, 9)
        m.tube((x1 - 1, yy, z), (x + 3 if z > h else x + .1, yy, z), r, "steel", jitter(STEEL), n=12)
    # floor bands, downpipes, service balconies and wall lamps on the front
    for z in (8.9, 17.0, 26.6):
        m.box((x - .1, y - .16, z), (x + w - 2.6, y - .02, z + .32), "metal", (0.13, 0.16, 0.18), True)
    for u in (1.2, 2.1, 25.0, 25.5, 26.2):
        m.tube((x + u, y - .35, 7.2 if u < 20 else .3), (x + u, y - .35, h - .6), R.choice((.07, .11, .16)), "steel", jitter(STEEL), n=8)
    for z in (12.0, 16.4):
        m.box((x + 1.6, y - 1.5, z), (x + 26.8, y, z + .10), "steel", DGREY, True)
        rail(m, [(x + 1.6, y - 1.45, z + .1), (x + 26.8, y - 1.45, z + .1)], GREY, .04, 1.8)
        for u in np.arange(2, 27, 3.1):
            m.tube((x + u, y - 1.4, z), (x + u, y - .05, z - 1.1), .05, "worn", dark, n=5)
    m.tube((x + 26.4, y - 1.2, 12.1), (x + 23.4, y - 1.2, 16.4), .07, "worn", YELLOW, n=5)
    for u, z in ((3.4, 8.3), (10.9, 8.3), (17.6, 8.3), (25.4, 8.3), (6.0, 26.2), (14.0, 26.2), (22.0, 26.2)):
        m.box((x + u, y - .62, z), (x + u + .55, y - .2, z + .12), "lamp", (1.0, 0.66, 0.34), True)
    for u0, z0 in ((23.5, 20.5), (6, 28.2)):
        m.box((x + u0, y - .5, z0), (x + u0 + 2.2, y, z0 + 1.5 if u0 > 20 else z0 + .3), "metal", GREY, True)
    # flue to the chimney
    m.tube((x + 19, y + d - .5, 22), (x + 19, y + d + 18, 26), 1.7, "steel", jitter(STEEL), n=20)
    m.box((4.0 + x, y - .20, 18.2), (24.0 + x, y - .02, 25.4), "steel", DGREY, True)
    m.box((4.2 + x, y - .26, 18.4), (23.8 + x, y - .20, 25.2), "sign", (0.018, 0.045, 0.10), True)
    put(m.build("boiler_parts"))
    text(SIGN["hero"], on_wall(frame((x, y - .26, 0), "S"), 14.0, 21.8, .03), 4.5, "neon", (1.0, 0.90, 0.74), 18, .05)
    for u in (4.5, 8.0, 14.0, 17.4):
        L = bpy.data.lights.new("bay", "AREA")
        L.energy, L.color, L.size, L.size_y, L.shape = 3400, (1.0, 0.62, 0.30), 4.0, 2.0, "RECTANGLE"
        ob = bpy.data.objects.new("bay", L)
        ob.matrix_world = Matrix.Translation((x + u, y + 2.2, 7.6)) @ Matrix.Rotation(radians(-28), 4, "X")
        WORLD.objects.link(ob)

    m = Mesh()
    m.M = at(46, 196)       # chimney
    zs = [0, 16, 28, 38, 45, 52, 59, 66]
    r = lambda z: 3.1 - z * .020
    for i in range(7):
        m.revolve([(r(zs[i]), zs[i]), (r(zs[i + 1]), zs[i + 1])], "concrete", (0.46, 0.44, 0.41) if i < 3 else ((0.46, 0.06, 0.04), (0.58, 0.57, 0.54))[i % 2], 32)
    m.revolve([(1.8, 65.6), (1.95, 66.3), (1.4, 66.3), (1.4, 64)], "concrete", (0.12, 0.11, 0.10), 32)
    for z in (41, 58.0):
        q = r(z)
        m.revolve([(q, z), (q + 1.1, z), (q + 1.1, z + .12), (q, z + .12)], "steel", GREY, 28)
        rail(m, [((q + 1.05) * Vector((cos(a * pi / 9), sin(a * pi / 9), 0))) + Vector((0, 0, z)) for a in range(19)], GREY, .055, 1.2)
    for s in (-.25, .25):
        m.tube((s, -3.25, 2), (s, -1.95, 65), .07, "steel", GREY, n=4)
    put(m.build("chimney"))


def rack(m, p0, p1, zs_, width, bridge=False):
    """Pipe rack. With bridge, columns stand only at both ends and a truss between the two tiers carries the middle."""
    p0, p1 = Vector(p0), Vector(p1)
    L, ang = (p1 - p0).length, math.atan2(p1.y - p0.y, p1.x - p0.x)
    m.M = at(p0.x, p0.y, 0, ang)
    n = max(1, round(L / 7))
    for i in range(n + 1):
        u = L * i / n
        post = not bridge or i in (0, n)
        for s in (0, width):
            m.box((u - .15, s - .15, 0 if post else zs_[0] - .26), (u + .15, s + .15, zs_[-1] + .3), "worn", (0.15, 0.21, 0.25))
            if post:
                m.box((u - .4, s - .4, 0), (u + .4, s + .4, .35), "concrete", (0.4, 0.4, 0.38))
        for z in zs_:
            m.box((u - .11, -.35, z - .26), (u + .11, width + .35, z), "worn", (0.15, 0.21, 0.25), True)
        if bridge and i < n:
            for s in (0, width):
                a, b = (zs_[0] - .1, zs_[-1] - .1) if i < n / 2 else (zs_[-1] - .1, zs_[0] - .1)
                m.tube((u, s, b), (u + L / n, s, a), .07, "worn", (0.15, 0.21, 0.25), n=6)
        elif i < n and i % 2 == 0:
            for s in (0, width):
                m.tube((u, s, .4), (u + L / n, s, zs_[0] - .3), .05, "worn", (0.15, 0.21, 0.25), n=5)
    for z in zs_:
        for s in (0, width):
            m.box((0, s - .08, z - .24), (L, s + .08, z - .04), "worn", (0.15, 0.21, 0.25), True)
        s = .25
        while s < width - .2:
            r = R.choice((.07, .09, .13, .19, .25))
            c = R.choice((STEEL, STEEL, STEEL, (0.42, 0.43, 0.42), (0.40, 0.26, 0.06), (0.07, 0.22, 0.13), (0.34, 0.05, 0.03), (0.13, 0.17, 0.21)))
            k = 0.0
            while k < L:      # insulation colour varies slightly at each joint
                e = min(L, k + 5.8)
                m.tube((k, s + r, z + r + .02), (e, s + r, z + r + .02), r, "steel" if c is STEEL else "metal", jitter(c, .10), n=12, caps=False)
                m.tube((e - .1, s + r, z + r + .02), (e, s + r, z + r + .02), r * 1.25, "steel", GREY, n=12)
                k = e
            s += 2 * r + R.uniform(.06, .16)
    m.M = Matrix.Identity(4)


def utilities():
    """Things that lead to the hero: pipe racks, the inclined conveyor rising from the silos, the water tower."""
    m = Mesh()
    rack(m, (9.6, 62, 0), (9.6, 144, 0), (5.2, 6.8), 3.4)
    rack(m, (-19.2, 130, 0), (5.0, 130, 0), (6.6, 8.4), 2.4, bridge=True)
    for i, (sx, sy, rr, hh) in enumerate(((-66, 204, 4.4, 24), (-55.5, 204, 4.4, 24), (-45, 204, 4.4, 24), (-35.5, 207, 3.4, 17))):
        m.M = at(sx, sy)
        c = jitter((0.50, 0.50, 0.47), .10)
        for a in range(8):
            q, s = cos(a * pi / 4) * rr * .92, sin(a * pi / 4) * rr * .92
            m.box((q - .15, s - .15, 0), (q + .15, s + .15, 4), "worn", GREY)
        m.revolve([(.5, 1.6), (rr, 4.6)], "steel", c, 28)
        for z in np.arange(4.6, hh, 1.5):
            m.revolve([(rr, z), (rr, min(z + 1.46, hh))], "metal", jitter(c, .06), 28)
            m.revolve([(rr + .05, z + 1.42), (rr + .05, z + 1.5)], "steel", GREY, 28)
        m.revolve([(rr + .1, hh), (.6, hh + 1.7), (.6, hh + 2.3), (.1, hh + 2.4)], "metal", c, 28)
        rail(m, [Vector((rr * cos(a * pi / 9), rr * sin(a * pi / 9), hh)) for a in range(19)], GREY, .05, 1.6)
    m.M = Matrix.Identity(4)
    a, b = Vector((-52, 198, 25.5)), Vector((29, 160, 38.5))      # inclined conveyor gallery
    L, head = (b - a).length, math.atan2(b.y - a.y, b.x - a.x)
    m.M = Matrix.Translation(a) @ Matrix.Rotation(head, 4, "Z") @ Matrix.Rotation(-math.asin((b.z - a.z) / L), 4, "Y")
    m.box((0, -1.5, 0), (L, 1.5, 2.9), "siding", (0.30, 0.35, 0.37), True)
    m.box((0, -1.75, 2.9), (L, 1.75, 3.05), "metal", DGREY, True)
    for s in (-1.55, 1.55):
        for z in (-1.9, -.1):
            m.box((0, s - .09, z - .1), (L, s + .09, z + .1), "worn", (0.13, 0.16, 0.18), True)
        n = 24
        for i in range(n):
            u, v = L * i / n, L * (i + 1) / n
            m.tube((u, s, -1.9 if i % 2 else -.1), (v, s, -.1 if i % 2 else -1.9), .07, "worn", (0.13, 0.16, 0.18), n=5)
        for i in range(14):
            m.box((3 + i * 6.1, s * .975 - .02, 1.1), (5.2 + i * 6.1, s * .975 + .02, 2.0), "glass")
    m.M = Matrix.Identity(4)
    for f in (.02, .335, .685):        # support legs: only outside the road
        p = a.lerp(b, f)
        for q in (-1, 1):
            for e in (-1, 1):
                m.tube((p.x + q * 2.4, p.y + e * 2.6, 0), (p.x + q * .8, p.y + e * 1.4, p.z - 1.8), .20, "worn", (0.15, 0.18, 0.20), n=8)
        for z in np.arange(4, p.z - 4, 5.0):
            t = z / p.z
            u, v = 2.4 - 1.6 * t, 2.6 - 1.2 * t
            for e in (-1, 1):
                m.tube((p.x - u, p.y + e * v, z), (p.x + u, p.y + e * v, z), .09, "worn", (0.15, 0.18, 0.20), n=5)
                m.tube((p.x - u, p.y + e * v, z), (p.x + u * .9, p.y + e * v * .95, z + 4.6), .06, "worn", (0.15, 0.18, 0.20), n=5)
    m.box((-56, 194, 0), (-49, 203, 29), "panel", (0.30, 0.34, 0.35))
    m.M = at(-31, 262)       # water tower
    for a in range(6):
        q, s = cos(a * pi / 3), sin(a * pi / 3)
        m.tube((q * 3.4, s * 3.4, 0), (q * 2.6, s * 2.6, 26), .17, "worn", (0.38, 0.42, 0.42), n=8)
        q2, s2 = cos((a + 1) * pi / 3), sin((a + 1) * pi / 3)
        for z in (2, 8.5, 15):
            r0, r1 = 3.4 - z * .031, 3.4 - (z + 6.5) * .031
            m.tube((q * r0, s * r0, z), (q2 * r1, s2 * r1, z + 6.5), .06, "steel", GREY, n=5)
            m.tube((q * r0, s * r0, z), (q2 * r0, s2 * r0, z), .06, "steel", GREY, n=5)
    m.revolve([(.6, 24.6), (2.6, 25.6), (3.5, 26.8), (3.5, 31.2), (3.2, 31.8), (.3, 33.0)], "metal", (0.38, 0.46, 0.50), 28)
    m.tube((0, 0, 0), (0, 0, 24.7), .32, "metal", STEEL, n=12)
    m.M = Matrix.Identity(4)
    # front right: chemical tanks with bund wall, pump house
    for tx, ty, rr, hh in ((31, 121, 3.3, 8.6), (39.2, 121, 3.3, 8.6), (47.4, 121, 3.3, 7.4)):
        m.M = at(tx, ty)
        c = jitter((0.48, 0.49, 0.48), .08)
        m.revolve([(rr, .2), (rr, hh), (.4, hh + 1.0)], "metal", c, 32)
        for z in np.arange(1.8, hh, 1.8):
            m.revolve([(rr + .01, z), (rr + .05, z), (rr + .05, z + .09), (rr + .01, z + .09)], "steel", GREY, 32)
        rail(m, [Vector((rr * cos(a * pi / 9), rr * sin(a * pi / 9), hh)) for a in range(19)], YELLOW, .035, 1.4)
        for s in (-.25, .25):
            m.tube((s, -rr - .15, .1), (s, -rr - .15, hh + 1.1), .035, "steel", YELLOW, n=5)
        for k in range(24):
            m.tube((-.25, -rr - .15, .4 + k * .35), (.25, -rr - .15, .4 + k * .35), .02, "steel", YELLOW, n=4)
    m.M = Matrix.Identity(4)
    for lo, hi in (((26.6, 116.2, 0), (52, 116.45, 1.0)), ((26.6, 125.6, 0), (52, 125.85, 1.0)), ((26.6, 116.2, 0), (26.85, 125.8, 1.0))):
        m.box(lo, hi, "concrete", (0.42, 0.41, 0.38))
    for ty in (118.2, 119.0):
        m.tube((13, ty, 5.4), (28, ty, 5.4), .13, "steel", STEEL, n=10)
        m.tube((28, ty, 5.4), (28, ty, .8), .13, "steel", STEEL, n=10)
    for px in (18, 23.2):
        m.box((px, 117.9, 0), (px + .2, 119.3, 5.3), "worn", GREY)
    put(m.build("utilities"))


def surroundings():
    """Warehouse on the left, sawtooth factory on the right, a complex that fades with distance, apartments, pylons, mountains."""
    roofs = [hall("left", -78, 122, 57, 58, 11, "gable", (0.33, 0.40, 0.42), (0.06, 0.15, 0.16), ridge="x", rise=5.0, monitor=True,
                  holes_s=[(4 + k * 7.4, 8.4 + k * 7.4, .9, 5.0, "shutter") for k in range(5)] + [(43, 44.1, 0, 2.2, "door"), (46.5, 54.5, 1.3, 3.0, "dim"), (46.5, 54.5, 5.0, 6.4, "dim")]
                  + [(3 + k * 6.6, 8 + k * 6.6, 7.6, 8.9, "dim") for k in range(7)]),
             hall("saw", 61, 148, 62, 52, 10.5, "saw", (0.50, 0.51, 0.49), (0.32, 0.35, 0.36), rise=3.6, teeth=7)]
    m = Mesh()
    m.box((-76, 118.6, 0), (-37, 122, .9), "concrete", (0.42, 0.41, 0.38))       # loading docks
    m.box((-76.5, 118.0, 5.75), (-36.5, 122, 5.92), "metal", TEAL, True)
    put(m.build("dock"))
    colors = [(0.52, 0.51, 0.46), (0.26, 0.36, 0.44), (0.56, 0.47, 0.31), (0.28, 0.33, 0.34), (0.30, 0.40, 0.35)]
    rcol = [(0.055, 0.12, 0.24), (0.30, 0.32, 0.33), (0.06, 0.17, 0.16), (0.22, 0.12, 0.08), (0.34, 0.33, 0.31), (0.10, 0.17, 0.26)]
    hall("rear_left", -96, 226, 58, 40, 13, "saw", (0.44, 0.46, 0.46), rcol[4], rise=3.4, teeth=6)
    hall("rear_right", 19, 216, 34, 34, 15, "flat", colors[3], rcol[1])
    q = Mesh()                          # roadside pipe bundles and small tanks: break up the shadow edge on the road
    rack(q, (6.4, 178, 0), (6.4, 262, 0), (5.0, 7.2), 2.2)
    for tx, ty, rr, hh in ((13, 196, 2.2, 13), (12.5, 204, 1.3, 19), (14, 224, 2.6, 9), (12, 238, 1.5, 15), (13, 252, 2.4, 11)):
        q.M = at(tx, ty)
        vessel(q, rr, 2.5, hh, jitter((0.44, 0.45, 0.45)))
        for a in range(4):
            q.tube((rr * .8 * cos(a * pi / 2), rr * .8 * sin(a * pi / 2), 0), (rr * .8 * cos(a * pi / 2), rr * .8 * sin(a * pi / 2), 3), .12, "worn", GREY, n=6)
    q.M = Matrix.Identity(4)
    put(q.build("roadside"))
    hall("side", 138, 150, 60, 70, 13, "gable", colors[1], rcol[5], ridge="y", monitor=True, holes_e=[])
    y, row = 272.0, 0
    s = Mesh()
    while y < 1000:                     # offset, height, spacing and roof differ per building
        for side in (-1, 1):
            x = R.uniform(8, 20) if side > 0 else R.uniform(-44, -24)
            while abs(x) < 150 + row * 60:
                w, dd, hh = R.uniform(16, 74), R.uniform(22, 60), R.choice((7, 8, 9, 11, 13, 17, 24)) * R.uniform(.85, 1.2)
                x0, yy = x if side > 0 else x - w, y + R.uniform(-14, 26)
                if R.random() < .74:
                    kind = R.choice(("gable", "gable", "saw", "flat", "flat")) if hh < 15 else "flat"
                    hall(f"far{row}_{int(x)}", x0, yy, w, dd, hh, kind, jitter(R.choice(colors)), jitter(R.choice(rcol), .2), ridge=R.choice("xy"), monitor=R.random() < .4,
                         teeth=max(3, int(w / 9)), rise=3.2 if kind == "saw" else None, holes_e=[], holes_w=[],
                         holes_s=None if row < 2 else [(k, k + 5, hh - 2.4, hh - 1.0, "win") for k in np.arange(2, w - 6, 7.5)])
                    if kind == "flat":
                        for _ in range(R.randint(1, 4)):
                            a, b, c = x0 + R.uniform(1, w - 7), yy + R.uniform(1, dd - 7), R.uniform(2, 6)
                            s.box((a, b, hh - .3), (a + R.uniform(2, 6), b + R.uniform(2, 6), hh + R.uniform(1.5, 5)), "panel", jitter(GREY))
                elif R.random() < .75:  # outdoor plant: groups of tanks, towers and chimneys
                    for _ in range(R.randint(2, 6)):
                        s.M = at(x0 + R.uniform(2, max(3, w - 2)), yy + R.uniform(0, 18))
                        rr = R.choice((.45, .7, 1.4, 2.6, 5.0))
                        top = R.uniform(12, 32) if rr < 2 else R.uniform(8, 18)
                        s.revolve([(rr, 0), (rr * (.9 if rr < 2 else 1), top), (.1, top + rr * .3)], "concrete", jitter((0.40, 0.40, 0.39), .2), 14)
                    s.M = Matrix.Identity(4)
                x += side * (w + R.choice((3, 6, 10, 18, 30)))
        y += R.uniform(48, 84)
        row += 1
    for x, y, r0, hh in ((-112, 330, 1.7, 52), (-128, 338, 1.4, 44), (-74, 470, 1.5, 58), (96, 420, 1.9, 62), (-210, 560, 2.2, 74), (-28, 700, 1.7, 60), (250, 700, 2.4, 84)):
        s.M = at(x, y)
        s.revolve([(r0 * 1.35, 0), (r0, hh)], "concrete", (0.46, 0.45, 0.43), 18)
        for q in (.80, .90):
            s.revolve([(r0 * 1.08, hh * q), (r0 * 1.05, hh * (q + .05))], "concrete", (0.44, 0.06, 0.04), 18)
    s.M = Matrix.Identity(4)
    put(s.build("far_plant"))
    a = Mesh()                # distant apartments
    for cx, cy, n in ((-820, 1500, 6), (620, 1750, 6), (-330, 1950, 5)):
        for i in range(n):
            x, y = cx + i * R.uniform(48, 76), cy + R.uniform(-90, 90)
            H, w = R.choice((36, 45, 60, 72)), R.uniform(24, 46)
            a.box((x, y, 0), (x + w, y + 13, H), "concrete", jitter((0.52, 0.51, 0.48), .08))
            a.box((x + w * .45, y + 3, H), (x + w * .58, y + 10, H + 5), "concrete", (0.46, 0.45, 0.43))
    put(a.build("apartments"))
    t = Mesh()                # pylons
    for x, y in ((-300, 760), (-150, 1010), (40, 1290), (260, 1580)):
        t.M = at(x, y, 0, radians(42))
        for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            t.tube((sx * 4, sy * 4, 0), (sx * .8, sy * .8, 34), .16, "steel", GREY, n=4)
            t.tube((sx * .8, sy * .8, 34), (0, 0, 50), .12, "steel", GREY, n=4)
            for k in range(7):
                z0, z1 = k * 4.8, (k + 1) * 4.8
                r0, r1 = 4 - z0 * .094, 4 - z1 * .094
                t.tube((sx * r0, sy * r0, z0), (-sy * r1, sx * r1, z1), .07, "steel", GREY, n=4)
        for z, w in ((32, 8), (38, 6.5), (44, 5)):
            t.tube((-w, 0, z), (w, 0, z), .14, "steel", GREY, n=4)
            for q in (-1, 1):
                t.tube((q * w, 0, z), (0, 0, z + 3), .08, "steel", GREY, n=4)
    put(t.build("pylons"))
    for i, (y0, y1, H, half) in enumerate(((2300, 3400, 190, 3800), (3900, 5400, 380, 5600), (6600, 8800, 640, 8400))):
        mountain(f"ridge{i}", y0, y1, H, half, i)
    return roofs


def foreground(P):
    """Rooftop at front left: a dark area for the title. Equipment gathers at the far end and edges."""
    x, y, w, d, h = -62, 34, 46, 56, 9.25
    hall("office", x, y, w, d, h, "flat", (0.40, 0.38, 0.34), (0, 0, 0), holes_s=[], holes_w=[], wmat="concrete",
         holes_e=[(2 + k * 4.4, 5 + k * 4.4, z, z + 1.7, "win") for k in range(12) for z in (1.2, 5.2)])
    z = h - .25
    for px, py, part, r in ((-20.2, 84.5, "aircon", .02), (-24.0, 84.7, "aircon", -.02), (-28.2, 84.4, "aircon", .03), (-31.8, 86.0, "stack", 0), (-34, 86.4, "stack", 0), (-42, 82, "tank", 0),
                            (-18.0, 71.6, "condenser", 1.57), (-18.0, 73.1, "condenser", 1.57), (-18.0, 74.6, "condenser", 1.57), (-18.0, 76.1, "condenser", 1.57),
                            (-37, 74, "turbine", 0), (-31, 74, "turbine", 0)):
        put(P[part], at(px, py, z + (.5 if part in ("duct", "turbine") else 0), r), jitter((.8, .8, .8), .08))
    m = Mesh()
    m.box((-54, 78, z), (-47, 86, z + 3.0), "concrete", (0.40, 0.38, 0.34))
    m.box((-54.3, 77.7, z + 3.0), (-46.7, 86.3, z + 3.2), "concrete", (0.36, 0.35, 0.33))
    for k, r in enumerate((.09, .07, .11, .06)):        # pipe following the inside of the parapet
        m.tube((-17.0 - k * .30, 40, z + .28), (-17.0 - k * .30, 83, z + .28), r, "steel", STEEL if k % 2 else GREY, n=8)
    for i in range(15):
        m.box((-18.1, 41 + i * 3, z), (-16.7, 41.2 + i * 3, z + .18), "concrete", (0.4, 0.4, 0.37))
    rail(m, [(-16.15, 40, h + .70), (-16.15, 90, h + .70), (-40, 90, h + .70)], GREY, .035, 2.0)
    m.tube((-29.5, 88.6, z), (-29.5, 88.6, z + 7.5), .06, "steel", GREY, n=6)       # antenna mast
    for q in (.0, .7, 1.3):
        m.tube((-30.3, 88.6, z + 5.6 + q), (-28.7, 88.6, z + 5.6 + q), .025, "steel", GREY, n=4)
    put(m.build("office_roof"))
    # pump house (bottom right)
    hall("pump", 17, 90, 17, 13, 5.0, "flat", (0.36, 0.40, 0.42), (0, 0, 0), holes_s=[(1.5, 4.7, 0, 3.6, "shutter"), (6.5, 7.6, 0, 2.2, "door"), (9.5, 15, 1.4, 2.8, "win")], holes_e=[], holes_w=[(2, 6, 1.4, 2.8, "win"), (8, 11, 1.4, 2.8, "louver")])
    for px, py, part, r in ((20.5, 94.5, "aircon", 0), (24.4, 94.6, "aircon", .02), (30.2, 96, "duct", 0), (20, 100.4, "stack", 0), (22.4, 100.4, "stack", 0), (26, 100, "turbine", 0)):
        put(P[part], at(px, py, 4.75 + (.5 if part in ("duct", "turbine") else 0), r), jitter((1, 1, 1), .08))


def dressing(P, roofs):
    """Place vehicles, people, goods, street lamps, trees and rooftop units. Weak models go into shade and distance."""
    for kind, x, y, rot, c in (("sedan", -26.5, 113.4, pi / 2, (0.045, 0.047, 0.052)), ("suv", -29.3, 113.2, -pi / 2, (0.34, 0.35, 0.36)), ("compact", -34.6, 113.5, pi / 2 + .05, (0.15, 0.155, 0.165)),
                               ("van", -37.4, 113.0, pi / 2, (0.42, 0.42, 0.41)), ("small", -43, 113.4, -pi / 2, (0.05, 0.10, 0.20))):
        vehicle(P, kind, x, y, rot, jitter(c))
    vehicle(P, "wing", 33.2, 138.4, -pi / 2 + .02, (0.40, 0.41, 0.41))
    vehicle(P, "wing", -60, 113.2, -pi / 2, (0.05, 0.12, 0.10))
    root = vehicle(P, "trailer", -11.6, 158, -pi / 2, (0.30, 0.31, 0.32), 3.4)
    MOVERS.append((put(P["container"], color=(0.22, 0.07, 0.04)), lambda t: root(t) @ Matrix.Translation((-1.5, 0, 1.268))))
    lift = vehicle(P, "forklift", 22, 132.5, 2.9, speed=1.1)
    MOVERS.append((put(P["p_wrap"]), lambda t: lift(t) @ Matrix.Translation((1.42, 0, .10))))
    kinds = ("box", "wrap", "drum", "empty")
    for a in range(8):
        for b in range(7):
            if R.random() < .72:
                k = kinds[(a // 2 + (R.random() < .2)) % 4]
                M = at(12.9 + a * 1.5, 111.8 + b * 1.8, .012, R.uniform(-.07, .07))
                put(P["p_" + k], M, jitter((1, 1, 1), .2))
                if k in ("box", "wrap") and R.random() < .45:
                    put(P["p_" + k], M @ Matrix.Translation((0, 0, 1.38)), jitter((1, 1, 1), .2))
    ccol = [(0.22, 0.05, 0.03), (0.04, 0.10, 0.20), (0.05, 0.16, 0.10), (0.33, 0.34, 0.33)]
    for i in range(4):
        for lvl in range((2, 3, 2, 1)[i]):
            put(P["container"], at(63 + R.uniform(-.1, .1), 126 + i * 2.75, lvl * 2.6 + .012, R.uniform(-.006, .006)), jitter(R.choice(ccol), .2))
    for kind, x, y, rot, v in (("lime", 1.8, 121.5, 2.95, 1.1), ("orange", 2.9, 120.7, 2.95, 1.1), ("lime2", 6.9, 122.0, pi / 2, 1.2), ("orange", 26.4, 134.6, .3, 0), ("lime", 27.6, 135.2, -2.7, 0),
                               ("lime2", -21, 108.5, .2, 1.1), ("lime", 11.0, 107.4, 1.2, 0)):
        person(P, kind, x, y, rot, v, scale=R.uniform(.95, 1.04))
    for x, y in ((29.6, 131.5), (36.8, 131.6), (5.3, 108), (5.3, 111)):
        put(P["cone"], at(x, y, .012))
    for y in range(98, 420, 27):
        put(P["lamp"], at(-18.4, y, 0, 0))
        if not 120 < y < 215:
            put(P["lamp"], at(5.6, y + 13, 0, pi))

    def tree(x, y, s):
        put(P[f"tree{R.randrange(3)}"], at(x, y, 0, R.uniform(0, 6.28), s * R.uniform(.8, 1.25)), jitter(R.choice(((1, 1, 1), (1.25, 1.05, .8), (.8, .95, .9))), .18))
    for y in np.arange(188, 330, 8.5):
        tree(-20.6 + R.uniform(-.6, .6), y, 1.0)
    for _ in range(620):
        y = R.uniform(900, 1900)
        tree(R.uniform(-.75, .75) * y, y, 2.6)
    left, saw = roofs
    for k in range(9):
        x = -74 + k * 6.1
        put(P["turbine"], at(x, 131 + R.uniform(-1, 1), left(x, 131) + .1), jitter((1, 1, 1), .15))
    m = Mesh()                          # equipment stands on pitched roofs: legs reach the roof
    for x0 in (-33.5, -62):
        top = left(x0, 131) + .35
        m.box((x0, 126, top - .2), (x0 + 8, 130.6, top), "steel", DGREY, True)
        for x in (x0 + .1, x0 + 4, x0 + 7.8):
            for y in (126.1, 130.5):
                m.box((x - .08, y - .08, left(x, y) - .1), (x + .08, y + .08, top), "worn", GREY)
        rail(m, [(x0, 130.6, top), (x0, 126, top), (x0 + 8, 126, top), (x0 + 8, 130.6, top)], GREY, .035, 2)
        for x in (x0 + 1.9, x0 + 5.6):
            put(P["aircon"], at(x, 128.6, top), jitter((.8, .8, .8), .1))
    put(m.build("roof_deck"))
    for x in (-68, -51, -33):
        put(P["stack"], at(x, 140, left(x, 140) + .5), jitter((1, 1, 1), .1))
    for k in range(7):
        for y in (154, 170, 186):
            x = 61 + (k + .55) * 8.86
            put(P["turbine"], at(x, y + R.uniform(-2, 2), saw(x, y) + .1), jitter((1, 1, 1), .15))


def mountain(name, y0, y1, H, half, seed):
    nx, ny = 260, 44
    verts, m = [], Mesh()
    rows = []
    for j in range(ny + 1):
        v = j / ny
        row = []
        for i in range(nx + 1):
            x, y = -half + 2 * half * i / nx, y0 + (y1 - y0) * v
            q = Vector((x / (H * 7.5) + seed * 17.3, y / (H * 7.5), seed * 3.1))
            z = noise.ridged_multi_fractal(q, 1.0, 2.1, 6, 1.0, 2.0) * .42
            big = .55 + .75 * (noise.noise(Vector((x / (H * 13) + seed * 5.1, seed * 9.7, 0))) + .35)
            row.append((x, y, max(-3.0, H * z * big * sin(pi * min(1, v * .85 + .02)) ** 1.1 - 3)))
        rows.append(row)
    m.loft(rows, "forest", smooth=True, closed=False)
    put(m.build(name))


def assemble():
    global MAT, WORLD, FONT
    for block in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for item in list(block):
            block.remove(item)
    WORLD = bpy.data.collections.new("plant")
    bpy.context.scene.collection.children.link(WORLD)
    MAT = materials.build_materials(CFG["render"]["clay"])
    FONT = bpy.data.fonts.load(os.path.join(HERE, CFG["font"]))
    P = {"aircon": p_aircon(), "condenser": p_condenser(), "turbine": p_turbine(), "stack": p_stack(), "duct": p_duct(), "tank": p_tank(),
         "lamp": p_lamp(), "container": p_container(), "wheel": p_wheel(), "forklift": p_forklift(), "cone": p_cone(),
         **{k: p_car(k) for k in CARS}, **{k: p_truck(k) for k in ("small", "wing", "trailer")},
         **{"p_" + k: p_pallet(k) for k in ("box", "wrap", "drum", "empty")}, **{f"tree{k}": p_tree(k) for k in range(3)}, **p_person()}
    ground()
    hero()
    utilities()
    roofs = surroundings()
    foreground(P)
    dressing(P, roofs)


# ---------------------------------------------------------------- camera and render

def sun_vector():
    a, e = radians(CFG["sun"]["azimuth_left_deg"]), radians(CFG["sun"]["elevation_deg"])
    return Vector((-sin(a) * cos(e), cos(a) * cos(e), sin(e)))


def camera_at(t):
    c = CFG["camera"]
    k = min(1.0, max(0.0, t / CFG["render"]["seconds"]))
    mixv = lambda key: Vector(c["start"][key]).lerp(Vector(c["end"][key]), k)
    s = c["sway_m"]
    pos = mixv("position") + Vector((sin(t * 1.1) + .4 * sin(t * 2.7), .3 * sin(t * .9), .7 * sin(t * 1.5 + 1))) * s
    aim = mixv("target") + Vector((sin(t * .8 + 2), 0, .6 * sin(t * 1.3))) * s * 1.5
    return Matrix.Translation(pos) @ (aim - pos).to_track_quat("-Z", "Y").to_matrix().to_4x4()


def use_gpu():
    pref = bpy.context.preferences.addons["cycles"].preferences
    pref.compute_device_type = "METAL"
    pref.get_devices()
    gpus = [d for d in pref.devices if d.type == "METAL"]
    if not gpus:
        raise RuntimeError("no METAL GPU found")
    for d in pref.devices:
        d.use = d.type == "METAL"


def make_scene(name, w, h, samples):
    sc = bpy.data.scenes.new(name)
    sc.collection.children.link(WORLD)
    sc.render.engine = "CYCLES"
    sc.cycles.device = "GPU"
    r = sc.render
    r.resolution_x, r.resolution_y, r.resolution_percentage = w, h, 100
    r.use_persistent_data = True
    r.use_compositing = r.use_sequencer = False
    r.film_transparent = False
    sc.cycles.samples = samples
    sc.view_settings.view_transform = "Raw"
    cam = bpy.data.objects.new(name + "_cam", bpy.data.cameras.new(name + "_cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.clip_start, cam.data.clip_end = .5, 20000
    return sc


def make_scenes():
    rc = CFG["render"]
    main = make_scene("color", rc["width"], rc["height"], rc["samples"])
    c = main.cycles
    c.use_adaptive_sampling, c.adaptive_threshold, c.adaptive_min_samples = True, rc["noise_threshold"], 16
    c.use_denoising, c.denoiser, c.denoising_use_gpu = True, "OPENIMAGEDENOISE", True
    c.denoising_input_passes, c.denoising_prefilter = "RGB_ALBEDO_NORMAL", "ACCURATE"
    c.max_bounces, c.diffuse_bounces, c.glossy_bounces, c.transmission_bounces = 5, 2, 3, 2
    c.caustics_reflective = c.caustics_refractive = False
    c.sample_clamp_direct, c.sample_clamp_indirect = 40.0, 6.0
    c.filter_width = 1.4
    c.seed = CFG["seed"]
    main.render.image_settings.file_format = "OPEN_EXR"
    main.render.image_settings.color_mode = "RGB"
    main.render.image_settings.color_depth = "16"
    s = CFG["sun"]
    world = bpy.data.worlds.new("sky")
    materials.build_world(world, sun_vector(), s)
    main.world = world
    L = bpy.data.lights.new("sun", "SUN")
    L.energy, L.color, L.angle = s["strength"], s["color"], radians(s["angular_size_deg"])
    ob = bpy.data.objects.new("sun", L)
    ob.matrix_world = sun_vector().to_track_quat("Z", "Y").to_matrix().to_4x4()
    main.collection.objects.link(ob)
    main.camera.data.lens = CFG["camera"]["lens_mm"]

    main.render.use_motion_blur, main.render.motion_blur_shutter = True, SHUTTER
    # depth only: pixel-centre rays, no lighting
    depth = make_scene("depth", rc["width"], rc["height"], 1)
    depth.camera.data.lens = CFG["camera"]["lens_mm"]
    sun = make_scene("sunmap", 4096, 4096, 1)
    cam = sun.camera
    cam.data.type, cam.data.ortho_scale = "ORTHO", 460
    cam.matrix_world = Matrix.Translation(Vector((5, 170, 0)) + sun_vector() * 1500) @ ob.matrix_world
    for sc in (depth, sun):
        sc.cycles.use_adaptive_sampling = sc.cycles.use_denoising = False
        sc.cycles.max_bounces = 0
        sc.cycles.filter_width = .01
        sc.view_layers[0].use_pass_z = True
        i = sc.render.image_settings
        if hasattr(i, "media_type"):
            i.media_type = "MULTI_LAYER_IMAGE"
        i.file_format, i.color_depth, i.exr_codec = "OPEN_EXR_MULTILAYER", "32" if sc is sun else "16", "ZIP"
    return main, depth, sun


def shoot(sc, path):
    tmp = path[:-4] + ".part.exr"
    sc.render.filepath = tmp
    bpy.ops.render.render(write_still=True, scene=sc.name)
    if not os.path.isfile(tmp):
        raise RuntimeError("render output was not written: " + tmp)
    os.replace(tmp, path)


class Motion:
    """Key only the shutter-open and shutter-close poses of each moving thing. Values are swapped per frame."""

    def __init__(self, cams):
        self.items = [(ob, fn) for ob, fn in MOVERS] + [(c, camera_at) for c in cams]
        self.curves = []
        for ob, _ in self.items:
            ob.rotation_mode = "QUATERNION"
            for f in (1 - SHUTTER / 2, 1 + SHUTTER / 2):
                ob.keyframe_insert("location", frame=f)
                ob.keyframe_insert("rotation_quaternion", frame=f)
            anim = ob.animation_data
            bag = anim.action.layers[0].strips[0].channelbag(anim.action_slot)
            table = {(c.data_path, c.array_index): c for c in bag.fcurves}
            self.curves.append([table["location", i] for i in range(3)] + [table["rotation_quaternion", i] for i in range(4)])
            for c in self.curves[-1]:
                for k in c.keyframe_points:
                    k.interpolation = "LINEAR"

    def pose(self, t0, t1):
        for (ob, fn), curves in zip(self.items, self.curves):
            a, b = fn(t0), fn(t1)
            qa, qb = a.to_quaternion(), b.to_quaternion()
            if qa.dot(qb) < 0:
                qb.negate()
            for c, u, v in zip(curves, (*a.translation, *qa), (*b.translation, *qb)):
                c.keyframe_points[0].co[1], c.keyframe_points[1].co[1] = u, v
                c.update()
            ob.animation_data.action.update_tag()
            ob.scale = a.to_scale()


def render_layers(scenes, motion, t, folder, seed=0):
    """Colour blurs while the shutter is open; depth samples four moments of the same interval at four positions in the pixel."""
    main, depth, sun = scenes
    half = SHUTTER / 2 / CFG["render"]["fps"]
    os.makedirs(folder, exist_ok=True)
    a = time.time()
    main.cycles.seed = CFG["seed"] + seed
    motion.pose(t - half, t + half)
    main.frame_set(1)
    shoot(main, os.path.join(folder, "color.exr"))
    b = time.time()
    for k, (dx, dy) in enumerate(((-.25, -.25), (.25, .25), (-.25, .25), (.25, -.25))):
        when = t + half * (k - 1.5) / 2
        motion.pose(when, when)
        depth.camera.data.shift_x, depth.camera.data.shift_y = dx / depth.render.resolution_x, dy / depth.render.resolution_x
        depth.frame_set(1)
        shoot(depth, os.path.join(folder, f"depth{k}.exr"))
    meta = {"key": post.render_key(CFG), "time": t, "camera": [list(r) for r in camera_at(t)],
            "tan_x": 18 / CFG["camera"]["lens_mm"], "sun": list(sun_vector()),
            "sun_camera": [list(r) for r in sun.camera.matrix_world], "sun_scale": sun.camera.data.ortho_scale}
    post.write_json(os.path.join(folder, "meta.json"), meta)
    print(f"[film] t={t:.3f} color {b - a:.1f}s depth {time.time() - b:.1f}s", flush=True)


def main():
    mode = sys.argv[sys.argv.index("--") + 1]
    t0 = time.time()
    use_gpu()
    assemble()
    scenes = make_scenes()
    motion = Motion([scenes[0].camera, scenes[1].camera])
    print(f"[film] built in {time.time() - t0:.1f}s, objects {len(WORLD.objects)}, meshes {len(bpy.data.meshes)}, faces {sum(len(m.polygons) for m in bpy.data.meshes)}", flush=True)
    work = post.work_dir(mode)
    os.makedirs(work, exist_ok=True)
    if mode == "still":
        shoot(scenes[2], os.path.join(work, "sunmap.exr"))
        render_layers(scenes, motion, CFG["still_time"], work)
        return
    # video: render only unfinished frames; grading runs alongside on the CPU
    todo = post.pending_frames(CFG, work)
    print(f"[film] frames left {len(todo)}/{post.frame_count(CFG)}", flush=True)
    if not todo:
        return
    shoot(scenes[2], os.path.join(work, "sunmap.exr"))
    jobs = []

    def reap(limit):
        while len(jobs) > limit:
            if jobs.pop(0).wait() != 0:
                raise RuntimeError("grading failed")
    try:
        for i in todo:
            folder = os.path.join(work, f"layers_{i:04d}")
            if post.layer_key(folder) != post.render_key(CFG):
                render_layers(scenes, motion, i / CFG["render"]["fps"], folder, i)
            jobs.append(subprocess.Popen([post.python_path(), "-B", os.path.join(HERE, "post.py"), "frame", str(i)]))
            reap(2)
        reap(0)
    finally:
        for j in jobs:
            j.wait()


if __name__ == "__main__":
    main()
