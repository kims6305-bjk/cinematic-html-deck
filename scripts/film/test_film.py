"""Checks that need no GPU render. Run with the Python bundled in Blender:
  /Applications/Blender.app/Contents/Resources/5.3/python/bin/python3.13 -B test_film.py
"""
import contextlib
import copy
import io
import json
import os
import shutil
import subprocess
import tempfile
import unittest

import numpy as np

import post

CFG = post.load_config()
ROOT = post.HERE
IDENT = np.eye(4).tolist()


def sh(*args, **env):
    return subprocess.run([os.path.join(ROOT, "film.sh"), *args], capture_output=True, text=True, env={**os.environ, **env})


class Temp(unittest.TestCase):
    def setUp(self):
        os.makedirs(os.path.join(ROOT, "tmp"), exist_ok=True)
        self.d = tempfile.mkdtemp(dir=os.path.join(ROOT, "tmp"))
        self.addCleanup(shutil.rmtree, self.d)

    def frames(self, n=8, level=.4, size=(36, 64)):
        x = np.linspace(.8, 1.2, size[1])[None, :, None]
        for i in range(n):
            post.write_png(os.path.join(self.d, f"frame_{i:04d}.png"), np.broadcast_to(x * (level + i * .001), (*size, 3)))

    def put(self, i, img):
        post.write_png(os.path.join(self.d, f"frame_{i:04d}.png"), img)

    def assertBad(self, word):
        bad = post.check(self.d)
        self.assertTrue(any(word in b for b in bad), bad)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertNotEqual(post.main(["check", self.d]), 0)


class Check(Temp):
    def test_good_sequence_passes(self):
        self.frames()
        self.assertEqual(post.check(self.d), [])

    def test_slow_fade_passes(self):
        for i in range(12):
            self.put(i, np.full((36, 64, 3), .2 + i * .02))
        self.assertEqual(post.check(self.d), [])

    def test_empty_and_missing_folder_fail(self):
        self.assertBad("0 frames")
        self.assertTrue(post.check(os.path.join(self.d, "none")))

    def test_gap_fails(self):
        self.frames()
        os.remove(os.path.join(self.d, "frame_0003.png"))
        self.assertBad("missing")

    def test_missing_tail_fails_with_manifest(self):
        self.frames()
        post.write_json(os.path.join(self.d, "manifest.json"), {"count": 10, "width": 64, "height": 36})
        self.assertBad("missing 2")

    def test_truncated_file_fails(self):
        self.frames()
        p = os.path.join(self.d, "frame_0004.png")
        with open(p, "rb") as f:
            data = f.read()
        with open(p, "wb") as f:
            f.write(data[:len(data) // 2])
        self.assertBad("cannot read")

    def test_wrong_size_fails(self):
        self.frames()
        self.put(5, np.full((36, 60, 3), .4))
        self.assertBad("size")

    def test_magenta_patch_fails(self):
        self.frames()
        img = np.full((36, 64, 3), .4)
        img[4:8, 4:8] = (1, 0, 1)
        self.put(2, img)
        self.assertBad("magenta")

    def test_black_frame_fails(self):
        self.frames()
        self.put(6, np.zeros((36, 64, 3)))
        self.assertBad("black")

    def test_single_flash_fails_anywhere(self):
        for i in (0, 3, 7):
            self.frames()
            self.put(i, np.full((36, 64, 3), .45))
            bad = post.check(self.d)
            self.assertEqual(len(bad), 1, (i, bad))
            self.assertIn(f"frame {i}:", bad[0])


class Keys(Temp):
    def config(self, **changes):
        c = copy.deepcopy(CFG)
        for k, v in changes.items():
            a, b = k.split("__")
            c[a][b] = v
        return c

    def test_keys_split_render_from_grade(self):
        fog = self.config(fog__haze_density=.5)
        self.assertEqual(post.render_key(fog), post.render_key(CFG))
        self.assertNotEqual(post.grade_key(fog), post.grade_key(CFG))
        for change in ({"sun__elevation_deg": 30}, {"signs__hero": "Plant 9"}, {"camera__lens_mm": 50}, {"render__samples": 1}):
            self.assertNotEqual(post.render_key(self.config(**change)), post.render_key(CFG), change)

    def test_code_change_changes_key(self):
        real, before = post._bytes, post.grade_key(CFG)
        self.addCleanup(setattr, post, "_bytes", real)
        for name in ("scene.py", "materials.py", "post.py"):
            post._bytes = lambda n, name=name: real(n) + (b"#" if n == name else b"")
            self.assertNotEqual(post.grade_key(CFG), before, name)

    def test_resume_skips_done_and_drops_stale(self):
        c = self.config(render__width=64, render__height=36, render__seconds=.2)
        self.assertEqual(post.pending_frames(c, self.d), list(range(6)))
        for i in (0, 1, 3):
            post.write_png(post.frame_path(self.d, i), np.full((36, 64, 3), .4))
        self.assertEqual(post.pending_frames(c, self.d), [2, 4, 5])
        with open(post.frame_path(self.d, 1), "wb") as f:   # broken frames are rendered again
            f.write(b"broken")
        self.assertEqual(post.pending_frames(c, self.d), [1, 2, 4, 5])
        c["fog"]["haze_density"] *= 2
        self.assertEqual(post.pending_frames(c, self.d), list(range(6)))
        self.assertFalse(os.path.exists(post.frame_path(self.d, 0)))

    def test_stale_layers_removed_matching_kept(self):
        c = self.config(render__seconds=.2)
        for i, key in enumerate((post.render_key(c), "old")):
            os.makedirs(os.path.join(self.d, f"layers_{i:04d}"))
            post.write_json(os.path.join(self.d, f"layers_{i:04d}", "meta.json"), {"key": key})
        post.pending_frames(c, self.d)
        self.assertTrue(os.path.isdir(os.path.join(self.d, "layers_0000")))
        self.assertFalse(os.path.isdir(os.path.join(self.d, "layers_0001")))


class Air(unittest.TestCase):
    """Tests fog alone: the camera sits at the origin looking down -Z, the sun is toward +X."""
    W, H = 80, 50

    def meta(self, time=0.0):
        cam = np.eye(4)
        cam[2, 3] = 100.0
        sun = np.array([[0, 0, 1, 500], [0, 1, 0, 0], [-1, 0, 0, 0], [0, 0, 0, 1]], float)   # looks from +X toward -X
        return {"camera": cam.tolist(), "tan_x": .64, "sun": [1, 0, 0], "sun_camera": sun.tolist(), "sun_scale": 400, "time": time}

    def cfg(self, **fog):
        c = copy.deepcopy(CFG)
        c["fog"].update(steam=[], mist_density=0.0, haze_density=.004, haze_height_m=1e9)
        c["fog"].update(fog)
        return c

    def run_fog(self, depth, sunmap=None, cfg=None, color=.5, time=0.0):
        img = np.full((self.H, self.W, 3), color, np.float32)
        sunmap = np.full((256, 256), 1e10, np.float32) if sunmap is None else sunmap
        return post.apply_fog(cfg or self.cfg(), img, depth.astype(np.float32), sunmap, self.meta(time))

    def flat(self, z):
        return np.full((self.H, self.W, 4), z, np.float32)

    def test_transmittance_matches_formula(self):
        out = self.run_fog(self.flat(80.0), cfg=self.cfg(sun_strength=0.0, ambient_strength=0.0))
        px = (np.arange(self.W) + .5) / self.W * 2 - 1
        py = 1 - (np.arange(self.H) + .5) / self.H * 2
        path = 80 * np.sqrt(1 + (px[None] * .64) ** 2 + (py[:, None] * .64 * self.H / self.W) ** 2)
        np.testing.assert_allclose(out[..., 0], .5 * np.exp(-.004 * path), rtol=.004)

    def test_near_object_gets_no_background_haze(self):
        """Where a near object meets a far background, values inside the object equal those with the object alone."""
        d = self.flat(400.0)
        d[:, 40:] = 20.0
        out, alone = self.run_fog(d), self.run_fog(self.flat(20.0))
        np.testing.assert_allclose(out[:, 40:], alone[:, 40:], atol=1e-6)
        far = self.run_fog(self.flat(400.0))
        np.testing.assert_allclose(out[:, :40], far[:, :40], atol=1e-6)

    def test_edge_pixel_is_blend(self):
        d = self.flat(400.0)
        d[:, 41:] = 20.0
        d[:, 40, 2:] = 20.0       # in pixel 40 only two of the four samples hit the object
        out, a, b = self.run_fog(d), self.run_fog(self.flat(20.0)), self.run_fog(self.flat(400.0))
        np.testing.assert_allclose(out[:, 40], (a[:, 40] + b[:, 40]) / 2, atol=1e-5)

    def test_occluder_darkens_fog(self):
        blocked = np.full((256, 256), 10.0, np.float32)
        lit, dark = self.run_fog(self.flat(150.0)), self.run_fog(self.flat(150.0), blocked)
        self.assertLess(dark.mean(), lit.mean() * .8)

    def test_fog_only_grows_with_distance(self):
        """Even with shade in between, something far can never receive less fog than something near."""
        stripes = np.where(np.arange(256)[None, :] // 24 % 2, 10.0, 1e10) * np.ones((256, 1))
        last = -1.0
        for z in (15, 30, 60, 90, 140, 250, 600):
            now = self.run_fog(self.flat(z), stripes.astype(np.float32), color=0.0)
            self.assertGreaterEqual((now - last).min(), -1e-6, z)
            last = now

    def test_deterministic_and_steady_over_time(self):
        c = self.cfg()
        c["fog"].update(mist_density=.004, mist_height_m=60)
        a, b = self.run_fog(self.flat(90.0), cfg=c), self.run_fog(self.flat(90.0), cfg=c)
        np.testing.assert_array_equal(a, b)
        nxt = self.run_fog(self.flat(90.0), cfg=c, time=1 / 30)
        self.assertLess(np.abs(nxt - a).max(), .004)

    def test_wrong_depth_size_rejected(self):
        with self.assertRaises(ValueError):
            self.run_fog(np.ones((self.H, self.W)))

    def test_film_is_monotonic_and_bounded(self):
        c = copy.deepcopy(CFG)
        c["grade"].update(grain=0.0, vignette=0.0, bloom=0.0, halation=0.0)
        v = [post.film(c, np.full((128, 128, 3), x, np.float32), 0).mean() for x in (0, .01, .1, .5, 2, 20)]
        self.assertTrue(all(a < b for a, b in zip(v, v[1:])), v)
        self.assertTrue(0 <= v[0] < .05 and .9 < v[-1] < 1.05, v)


class Shell(Temp):
    def test_exit_codes(self):
        self.assertNotEqual(sh().returncode, 0)
        self.assertNotEqual(sh("nonsense", "x").returncode, 0)
        self.assertNotEqual(sh("check", self.d).returncode, 0)
        self.frames()
        self.assertEqual(sh("check", self.d).returncode, 0)

    def test_regrade_without_layers_fails(self):
        path = os.path.join(self.d, "nolayers.json")
        shutil.copy(os.path.join(ROOT, "film.json"), path)
        out = os.path.join(self.d, "x.png")
        self.assertNotEqual(sh("regrade", out, FILM_CONFIG=path).returncode, 0)
        self.assertFalse(os.path.exists(out))

    def test_broken_config_fails(self):
        path = os.path.join(self.d, "bad.json")
        with open(path, "w") as f:
            f.write("{")
        self.assertNotEqual(sh("regrade", os.path.join(self.d, "x.png"), FILM_CONFIG=path).returncode, 0)

    def test_encode_refuses_bad_frames_then_writes_all(self):
        c = copy.deepcopy(CFG)
        c["render"].update(width=64, height=36, seconds=.2)
        path = os.path.join(self.d, "enc.json")
        with open(path, "w") as f:
            json.dump(c, f)
        old = os.environ.get("FILM_CONFIG")
        os.environ["FILM_CONFIG"] = path
        self.addCleanup(lambda: os.environ.pop("FILM_CONFIG") if old is None else os.environ.update(FILM_CONFIG=old))
        work = post.work_dir("video")
        self.addCleanup(shutil.rmtree, work, True)
        out = os.path.join(self.d, "o.mp4")
        todo = post.pending_frames(c, work)
        for i in todo[:-1]:
            post.write_png(post.frame_path(work, i), np.full((36, 64, 3), .4))
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertNotEqual(post.main(["encode", out]), 0)
            self.assertFalse(os.path.exists(out))
            post.write_png(post.frame_path(work, todo[-1]), np.full((36, 64, 3), .4))
            self.assertEqual(post.main(["encode", out]), 0)
        n = subprocess.run(["ffprobe", "-v", "error", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", out], capture_output=True, text=True, check=True)
        self.assertEqual(n.stdout.strip(), "6")


if __name__ == "__main__":
    unittest.main()
