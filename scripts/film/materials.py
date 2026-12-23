"""Procedural materials. Colour, wear and wetness come from noise and a face attribute (tint) only; no external images.

Every mesh carries a 'tint' face attribute and UVs in metres (walls: u=across, v=height / roofs: u=along the ridge, v=slope).
Final base colour = tint x object colour x noise. Each object has its own random value, so copies of one mesh look different.
"""
import warnings

import bpy

warnings.filterwarnings("ignore", category=DeprecationWarning)


class Graph:
    """Smallest helper that lets node links read like formulas."""

    def __init__(self, tree):
        self.t = tree
        tree.nodes.clear()

    def node(self, kind, inputs=None, **props):
        n = self.t.nodes.new("ShaderNode" + kind)
        for k, v in props.items():
            setattr(n, k, v)
        for k, v in (inputs or {}).items():
            if isinstance(v, bpy.types.NodeSocket):
                self.t.links.new(v, n.inputs[k])
            else:
                n.inputs[k].default_value = v
        return n

    def math(self, op, a, b=0.0, c=0.0, clamp=False):
        return self.node("Math", {0: a, 1: b, 2: c}, operation=op, use_clamp=clamp).outputs[0]

    def mul(self, a, b):
        return self.math("MULTIPLY", a, b)

    def add(self, a, b):
        return self.math("ADD", a, b)

    def step(self, x, lo, hi, a=0.0, b=1.0):
        """Smoothly map lo..hi to a..b."""
        return self.node("MapRange", {0: x, 1: lo, 2: hi, 3: a, 4: b},
                         interpolation_type="SMOOTHSTEP").outputs[0]

    def mix(self, f, a, b, blend="MIX"):
        a, b = [(*x, 1.0) if isinstance(x, tuple) and len(x) == 3 else x for x in (a, b)]
        return self.node("Mix", {0: f, 6: a, 7: b}, data_type="RGBA", blend_type=blend).outputs[2]

    def gain(self, color, k):
        """Multiply a colour by a scalar."""
        color = color[:3] if isinstance(color, tuple) else color
        return self.node("VectorMath", {0: color, 3: k}, operation="SCALE").outputs[0]

    def vec(self, v, scale):
        return self.node("VectorMath", {0: v, 1: scale}, operation="MULTIPLY").outputs[0]

    def vadd(self, a, b):
        return self.node("VectorMath", {0: a, 1: b}, operation="ADD").outputs[0]

    def noise(self, v, scale, detail=3.0, rough=0.55, distort=0.0):
        return self.node("TexNoise", {"Vector": v, "Scale": scale, "Detail": detail,
                                      "Roughness": rough, "Distortion": distort}).outputs[0]

    def cell(self, v):
        """One random value per integer cell."""
        return self.node("TexWhiteNoise", {0: self.node("VectorMath", {0: v}, operation="FLOOR").outputs[0]},
                         noise_dimensions="3D").outputs[0]

    def split(self, v):
        return self.node("SeparateXYZ", {0: v}).outputs

    def join(self, x, y, z=0.0):
        return self.node("CombineXYZ", {0: x, 1: y, 2: z}).outputs[0]

    def bump(self, h, strength=1.0, dist=1.0, normal=None):
        i = {"Height": h, "Strength": strength, "Distance": dist}
        if normal is not None:
            i["Normal"] = normal
        return self.node("Bump", i).outputs[0]


def _new(name, build):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    g = Graph(m.node_tree)
    g.pos = g.node("NewGeometry").outputs["Position"]
    info = g.node("ObjectInfo")
    g.rnd = info.outputs["Random"]
    g.uv = g.node("UVMap", uv_map="uv").outputs[0]
    # offset local coordinates by a random value so the pattern differs per instance
    obj = g.node("TexCoord").outputs["Object"]
    g.obj = g.vadd(obj, g.join(g.mul(g.rnd, 91.0), g.mul(g.rnd, 37.0), g.mul(g.rnd, 11.0)))
    tint = g.node("Attribute", attribute_name="tint").outputs["Color"]
    g.tint = g.mix(1.0, tint, info.outputs["Color"], "MULTIPLY")
    out = build(g)
    if isinstance(out, dict):
        out = g.node("BsdfPrincipled", out).outputs[0]
    g.node("OutputMaterial", {0: out})
    m.cycles.emission_sampling = "NONE"
    return m


def _near(g, full, gone):
    """Fade out fine bumps with distance to avoid stair-stepping and moire."""
    return g.step(g.node("CameraData").outputs["View Distance"], full, gone, 1.0, 0.0)


def _asphalt(paint=False, concrete=False):
    """Ground wet from night rain. Film thickness varies broadly and only roughness follows it; there are no puddle edges."""
    def build(g):
        x, y, _ = g.split(g.uv)
        big = g.noise(g.pos, 0.035, 4)
        mid = g.noise(g.pos, 0.35, 5, 0.6)
        fine = g.noise(g.pos, 9.0, 3, 0.7)
        # wheel tracks: stains stretched along the driving direction (y); water is pushed away, so they shine less
        track = g.noise(g.join(g.mul(x, 1.1), g.mul(y, 0.022)), 1.0, 3)
        film = g.noise(g.join(g.mul(x, 0.16), g.mul(y, 0.045)), 1.0, 3.0, 0.5)
        wet = g.add(g.add(g.mul(film, 0.62), g.mul(mid, 0.20)), g.mul(track, 0.18))
        wet = g.step(wet, 0.36, 0.66)
        crack = g.node("TexVoronoi", {"Vector": g.vadd(g.pos, g.gain(g.node("TexNoise", {"Vector": g.pos, "Scale": 0.7, "Detail": 3.0}).outputs[1], 1.6)),
                                      "Scale": 0.16 if not concrete else 0.09}, feature="DISTANCE_TO_EDGE").outputs[0]
        crack = g.mul(g.step(crack, 0.0, 0.010, 1.0, 0.0), g.step(big, 0.45, 0.62))
        v = g.add(g.add(0.36, g.mul(mid, 0.60)), g.mul(fine, 0.68))
        v = g.mul(v, g.step(track, 0.3, 0.72, 1.24, 0.68))
        v = g.mul(v, g.step(big, 0.3, 0.7, 0.82, 1.18))
        joint = 1.0
        if concrete:   # concrete yard with joints
            joint = g.math("MINIMUM", g.math("PINGPONG", x, 2.5), g.math("PINGPONG", y, 2.5))
            v = g.mul(v, g.step(joint, 0.02, 0.07, 0.45, 1.0))
            slab = g.cell(g.join(g.mul(g.add(x, 2.5), 0.2), g.mul(g.add(y, 2.5), 0.2)))
            v = g.mul(v, g.add(0.86, g.mul(slab, 0.28)))
        v = g.mul(v, g.add(1.0, g.mul(crack, -0.55)))
        base = (0.120, 0.118, 0.115) if concrete else (0.050, 0.051, 0.054)
        col = g.gain(g.mix(1.0, base, g.tint, "MULTIPLY") if not paint else g.gain((*base, ), 1.0), v)
        if paint:
            wear = g.add(g.mul(g.noise(g.pos, 2.2, 5, 0.75), 0.75), g.mul(track, 0.35))
            wear = g.step(wear, 0.42, 0.66, 0.93, 0.18)
            col = g.mix(wear, col, g.gain(g.tint, g.step(mid, 0.2, 0.8, 0.95, 0.62)))
        col = g.gain(col, g.step(wet, 0.0, 1.0, 1.0, 0.62))
        rough = g.add(g.step(wet, 0.0, 1.0, 0.60, 0.25), g.mul(fine, 0.10))
        if concrete:
            rough = g.mul(rough, g.step(joint, 0.0, 0.10, 1.5, 1.0))
        h = g.add(g.mul(fine, 0.006), g.mul(g.noise(g.pos, 1.4, 3), 0.02))
        n = g.bump(h, g.mul(g.step(wet, 0.0, 1.0, 1.0, 0.35), _near(g, 60.0, 220.0)))
        return {"Base Color": col, "Roughness": rough, "Normal": n, "IOR": 1.33}
    return build


def _sheet(period, depth, seam, metal, rough, horizontal=False, roof=False):
    """Corrugated steel: ribs, sheet joints, per-sheet colour, run-off dirt, rust."""
    def build(g):
        x, y, _ = g.split(g.uv)
        u, w = (y, x) if horizontal else (x, y)
        rib = g.mul(g.math("PINGPONG", u, period / 2), 2 / period)
        rib = g.step(rib, 0.50, 0.78)
        pan = g.cell(g.join(g.mul(u, 1 / seam), g.mul(w, 0.11 if roof else 0.0), g.mul(g.rnd, 50.0)))
        edge = g.step(g.math("PINGPONG", u, seam / 2), 0.0, 0.035, 0.72, 1.0)
        lap = g.step(g.math("PINGPONG", w, 4.55), 0.0, 0.05, 0.70, 1.0) if roof else 1.0
        streak = g.noise(g.join(g.mul(u, 2.6), g.mul(w, 0.13), g.mul(g.rnd, 30)), 1.0, 5, 0.65)
        blot = g.noise(g.pos, 0.16, 5, 0.62)
        grime = g.step(g.add(g.mul(streak, 0.50), g.mul(blot, 0.75)), 0.52, 0.80)
        v = g.add(0.78, g.mul(pan, 0.34))
        v = g.mul(g.mul(v, edge), g.mul(lap, g.add(0.80, g.mul(rib, 0.20))))
        col = g.gain(g.tint, v)
        col = g.mix(g.mul(grime, 0.55), col, (0.075, 0.066, 0.055))
        if not roof and not horizontal:   # mud splashed on the foot of the wall
            splash = g.mul(g.step(w, 0.2, 2.2, 1.0, 0.0), g.step(blot, 0.3, 0.7, 0.25, 0.8))
            col = g.mix(splash, col, (0.10, 0.083, 0.064))
        # rust spreads along sheet edges and ribs
        rust = g.noise(g.join(g.mul(u, 1.1), g.mul(w, 0.33), g.mul(g.rnd, 70)), 1.0, 7, 0.72)
        rust = g.mul(g.step(rust, 0.60, 0.70), g.step(g.add(blot, g.mul(g.rnd, 0.12)), 0.50, 0.66))
        col = g.mix(g.mul(rust, 0.85), col, g.mix(streak, (0.17, 0.055, 0.02), (0.06, 0.026, 0.014)))
        r = g.add(rough, g.mul(g.add(grime, rust), 0.22))
        wob = g.noise(g.pos, 0.8, 2)   # waviness of thin sheet
        h = g.add(g.mul(rib, depth), g.mul(wob, 0.02))
        n = g.bump(h, _near(g, 90.0, 260.0))
        met = g.mul(g.math("SUBTRACT", 1.0, g.math("MAXIMUM", rust, g.mul(grime, 0.7))), metal)
        return {"Base Color": col, "Roughness": r, "Metallic": met, "Normal": n}
    return build


def _concrete(g):
    x, y, _ = g.split(g.uv)
    a = g.noise(g.pos, 0.5, 6, 0.65)
    streak = g.noise(g.join(g.mul(x, 1.9), g.mul(y, 0.16), g.mul(g.rnd, 9)), 1.0, 5, 0.65)
    v = g.add(0.55, g.add(g.mul(a, 0.55), g.mul(g.noise(g.pos, 7.0, 3, 0.7), 0.25)))
    v = g.mul(v, g.step(g.add(g.mul(streak, 0.7), g.mul(g.noise(g.pos, 0.11, 3), 0.6)), 0.52, 0.86, 1.10, 0.50))
    v = g.mul(v, g.step(g.math("PINGPONG", x, 1.5), 0.0, 0.03, 0.75, 1.0))
    col = g.mix(g.step(y, 0.0, 0.9, 0.55, 0.0), g.gain(g.tint, v), (0.05, 0.05, 0.04))
    return {"Base Color": col, "Roughness": 0.82, "Normal": g.bump(g.mul(a, 0.03), _near(g, 50.0, 200.0))}


def _paint(rough, metal, chips, coat=0.0):
    """Painted metal. Larger chips expose more rust."""
    def build(g):
        a = g.noise(g.obj, 1.3, 6, 0.7)
        dirt = g.step(g.noise(g.obj, 0.7, 5, 0.65), 0.45, 0.75)
        col = g.gain(g.tint, g.add(0.82, g.mul(g.rnd, 0.32)))
        col = g.mix(g.mul(dirt, 0.42), col, (0.085, 0.072, 0.058))
        rust = g.step(a, 0.74 - chips * 0.3, 0.80 - chips * 0.3)
        col = g.mix(rust, col, g.mix(dirt, (0.19, 0.065, 0.022), (0.075, 0.03, 0.016)))
        r = g.add(rough, g.mul(g.add(dirt, rust), 0.25))
        met = g.mul(g.math("SUBTRACT", 1.0, rust), metal)
        return {"Base Color": col, "Roughness": r, "Metallic": met, "Coat Weight": coat, "Coat Roughness": 0.06}
    return build


def _glass(lit):
    def build(g):
        x, y, _ = g.split(g.uv)
        pane = g.cell(g.join(g.mul(x, 0.8), g.mul(y, 0.7), g.mul(g.rnd, 40)))
        # each pane sits at a slightly different angle, so reflections do not join into one sheet
        tilt = g.mul(g.noise(g.vadd(g.pos, g.gain(g.join(pane, pane, pane), 40.0)), 0.7, 2), 0.05)
        dust = g.step(g.noise(g.pos, 1.1, 5, 0.7), 0.4, 0.75)
        out = {"Base Color": g.mix(dust, (0.018, 0.022, 0.024), (0.075, 0.075, 0.07)),
               "Roughness": g.add(0.04, g.mul(dust, 0.16)), "IOR": 1.52, "Normal": g.bump(tilt, 0.6)}
        if lit:
            inside = g.noise(g.vec(g.pos, (1.0, 1.0, 2.2)), 0.55, 4, 0.6)
            k = g.mul(g.step(inside, 0.34, 0.68, 0.10, 1.0), g.step(pane, 0.25, 0.8, 0.12, 1.0))
            out["Emission Color"] = g.tint
            out["Emission Strength"] = g.mul(k, 2.6)
        return out
    return build


def _soil(g):
    a = g.noise(g.pos, 0.22, 6, 0.65)
    b = g.noise(g.pos, 3.0, 4, 0.7)
    grass = g.step(g.noise(g.pos, 0.12, 4), 0.42, 0.58)
    col = g.mix(grass, (0.085, 0.066, 0.045), (0.043, 0.056, 0.020))
    col = g.gain(col, g.add(0.35, g.add(g.mul(a, 0.7), g.mul(b, 0.6))))
    return {"Base Color": g.mix(1.0, col, g.tint, "MULTIPLY"), "Roughness": 0.9,
            "Normal": g.bump(g.mul(b, 0.10), _near(g, 60, 250))}


def _forest(g):
    a = g.noise(g.pos, 0.020, 7, 0.68)
    b = g.noise(g.pos, 0.0035, 5, 0.6)
    col = g.mix(g.step(b, 0.35, 0.65), (0.018, 0.028, 0.013), (0.050, 0.046, 0.020))
    return {"Base Color": g.gain(col, g.step(a, 0.3, 0.7, 0.35, 1.5)), "Roughness": 1.0,
            "Normal": g.bump(a, 1.0, 26.0)}


def _leaf(g):
    r = g.cell(g.vec(g.obj, (3.1, 3.1, 3.1)))
    col = g.gain(g.tint, g.add(0.45, g.mul(r, 0.9)))
    d = g.node("BsdfDiffuse", {0: col}).outputs[0]
    t = g.node("BsdfTranslucent", {0: g.mix(1.0, col, (1.25, 1.2, 0.5), "MULTIPLY")}).outputs[0]
    return g.node("MixShader", {0: 0.38, 1: d, 2: t}).outputs[0]


def _glow(strength):
    return lambda g: g.node("Emission", {0: g.tint, 1: strength}).outputs[0]


def build_materials(clay=False):
    if clay:
        one = _new("clay", lambda g: {"Base Color": (0.35, 0.35, 0.35, 1), "Roughness": 0.8})
        return {k: one for k in RECIPES}
    return {k: _new(k, f) for k, f in RECIPES.items()}


RECIPES = {
    "asphalt": _asphalt(),
    "yard": _asphalt(concrete=True),
    "mark": _asphalt(paint=True),
    "panel": _sheet(0.25, 0.028, 1.0, 0.0, 0.42),
    "siding": _sheet(0.50, 0.012, 1.0, 0.0, 0.38),
    "roof": _sheet(0.45, 0.05, 0.9, 0.25, 0.36, roof=True),
    "shutter": _sheet(0.12, 0.018, 3.0, 0.2, 0.40, horizontal=True),
    "concrete": _concrete,
    "metal": _paint(0.42, 0.0, 0.18),
    "worn": _paint(0.55, 0.0, 0.62),
    "steel": _paint(0.36, 0.75, 0.10),
    "car": _paint(0.24, 0.0, 0.0, 1.0),
    "cloth": lambda g: {"Base Color": g.tint, "Roughness": 0.88},
    "hivis": lambda g: {"Base Color": g.tint, "Roughness": 0.7, "Emission Color": g.tint, "Emission Strength": 0.10},
    "rubber": lambda g: {"Base Color": (0.018, 0.018, 0.018, 1), "Roughness": 0.7},
    "dark": lambda g: {"Base Color": (0.012, 0.013, 0.015, 1), "Roughness": 0.5},
    "carglass": lambda g: {"Base Color": (0.012, 0.015, 0.017, 1), "Roughness": 0.05, "IOR": 1.5},
    "glass": _glass(False),
    "glass_lit": _glass(True),
    "soil": _soil,
    "forest": _forest,
    "leaf": _leaf,
    "bark": lambda g: {"Base Color": g.gain((0.10, 0.075, 0.055, 1), g.add(0.5, g.noise(g.obj, 6.0, 4))), "Roughness": 0.95},
    "sign": lambda g: {"Base Color": g.gain(g.tint, g.step(g.noise(g.pos, 1.2, 5, 0.7), 0.35, 0.75, 1.0, 0.72)), "Roughness": 0.45},
    "glow": _glow(6.0),
    "lamp": _glow(13.0),
    "neon": _glow(1.0),
}


def build_world(world, sun_dir, cfg_sun):
    """Physical sky plus thin clouds that glow toward the sun."""
    from math import atan2, radians
    world.use_nodes = True
    g = Graph(world.node_tree)
    d = g.node("TexCoord").outputs["Generated"]
    sky = g.node("TexSky", sky_type="MULTIPLE_SCATTERING", sun_disc=False,
                 sun_elevation=radians(cfg_sun["elevation_deg"]),
                 sun_rotation=atan2(sun_dir[0], sun_dir[1]),
                 air_density=1.3, aerosol_density=0.8, ozone_density=1.4).outputs[0]
    x, y, z = g.split(d)
    up = g.add(g.math("MAXIMUM", z, 0.0), 0.075)
    p = g.join(g.math("DIVIDE", x, up), g.math("DIVIDE", y, up))
    band = g.noise(g.vadd(g.vec(p, (0.34, 0.75, 1.0)), (3.7, 1.3, 0.0)), 0.55, 8, 0.60, 0.7)
    wisp = g.noise(g.vec(p, (0.9, 2.6, 1.0)), 0.9, 7, 0.66, 1.2)
    mask = g.step(g.add(g.mul(band, 0.72), g.mul(wisp, 0.30)), 0.47, 0.68)
    mask = g.mul(mask, g.step(z, 0.01, 0.09))
    toward = g.node("VectorMath", {0: d, 1: tuple(sun_dir)}, operation="DOT_PRODUCT").outputs["Value"]
    glow = g.step(toward, 0.1, 1.0)
    cloud = g.mix(glow, g.gain(sky, 1.55), g.mix(1.0, g.gain(sky, 2.3), (1.25, 0.92, 0.74), "MULTIPLY"))
    col = g.mix(g.mul(mask, 0.80), sky, cloud)
    # the sun disc is visible to the camera only; the sun light handles ground reflections and shadows
    disc = g.node("VectorMath", {0: d, 1: tuple(sun_dir)}, operation="DISTANCE").outputs["Value"]
    disc = g.mul(g.step(disc, 0.0065, 0.0095, 1.0, 0.0), g.node("LightPath").outputs["Is Camera Ray"])
    col = g.mix(disc, col, tuple(c * cfg_sun["disc"] / cfg_sun["sky_strength"] for c in cfg_sun["color"]))
    bg = g.node("Background", {0: col, 1: cfg_sun["sky_strength"]}).outputs[0]
    g.node("OutputWorld", {0: bg})
