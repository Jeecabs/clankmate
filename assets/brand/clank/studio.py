"""Machined profiles in the XY plane. Front faces point along positive Z."""
from itertools import accumulate
import math
from math import cos, sin, pi, radians
from pathlib import Path
import sys
import importlib

import bpy
import numpy as np
from mathutils import Vector, Euler, Matrix
from mathutils.geometry import delaunay_2d_cdt

ROOT = Path(__file__).resolve().parent
WORK = Path('/private/tmp/clank-render')
WORK.mkdir(exist_ok=True, parents=True)
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True
scene = bpy.context.scene
electric = (0, 1, 0)
violet = (0, 0, 1)
# Turns an eight-sided disc so that flats, not corners, face along x and y.
OCTAGON = 22.5


def link(name, data, at, parent=None, angles=(0, 0, 0)):
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    obj.parent = parent
    obj.location = at
    obj.rotation_euler = Euler(tuple(map(radians, angles)))
    return obj


def group(at=(0, 0, 0), parent=None, angles=(0, 0, 0)):
    return link("Assembly", None, at, parent, angles)


def material(name, grey=.46, rough=.29, metal=.88, colour=None, power=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    shader = tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (grey, grey, grey, 1)
    shader.inputs["Metallic"].default_value = metal
    if colour:
        shader.inputs["Emission Color"].default_value = (*colour, 1)
        shader.inputs["Emission Strength"].default_value = power
        shader.inputs["Roughness"].default_value = rough
    else:
        noise = tree.nodes.new("ShaderNodeTexNoise")
        coord = tree.nodes.new("ShaderNodeTexCoord")
        tree.links.new(coord.outputs["Object"], noise.inputs["Vector"])
        noise.inputs["Scale"].default_value = 28
        noise.inputs["Detail"].default_value = 2
        spread = tree.nodes.new("ShaderNodeMapRange")
        spread.inputs["To Min"].default_value = rough - .102
        spread.inputs["To Max"].default_value = rough + .102
        tree.links.new(noise.outputs["Fac"], spread.inputs["Value"])
        tree.links.new(spread.outputs[0], shader.inputs["Roughness"])
    return mat


def glow(colour, power, signal=2):
    """A light pipe. The live page dims and drives it by its signal, which film.js names."""
    return material("Fibre", .035, .35, .2, colour, power)


def rect(w, h, cut=.1):
    x, y = w/2, h/2
    c = min(cut, x*.99, y*.99)
    return [(-x+c,-y), (x-c,-y), (x,-y+c), (x,y-c),
            (x-c,y), (-x+c,y), (-x,y-c), (-x,-y+c)]


def pad(w, h):
    """A square-cornered outline, for contacts too small to need their corners cut."""
    return [(-w/2, -h/2), (w/2, -h/2), (w/2, h/2), (-w/2, h/2)]


def polar(radius, degrees):
    return radius*cos(radians(degrees)), radius*sin(radians(degrees))


def disc(radius, n=48, angle=0):
    return [polar(radius, i*360/n+angle) for i in range(n)]


def inset(poly, amount):
    """Move the sides of a counter-clockwise outline inwards by one distance, or by one each.

    A side that runs out closes to a point, so every result still has one corner per corner.
    """
    n = len(poly)
    amounts = amount if isinstance(amount, (list, tuple)) else [amount]*n
    corners = [Vector(p) for p in poly]
    ways = [(corners[(i+1) % n]-corners[i]).normalized() for i in range(n)]
    starts = [p + Vector((-way.y, way.x))*d for p, way, d in zip(corners, ways, amounts)]

    def meet(i, j):
        turn = ways[i].cross(ways[j])
        if abs(turn) < 1e-7:
            return starts[j]
        return starts[i] + ways[i]*((starts[j]-starts[i]).cross(ways[j])/turn)

    live = list(range(n))
    while len(live) > 3:
        begins = [meet(live[k-1], side) for k, side in enumerate(live)]
        spans = [(begins[(k+1) % len(live)]-begins[k]).dot(ways[side]) for k, side in enumerate(live)]
        if min(spans) > -1e-6:
            break
        live.pop(spans.index(min(spans)))
    return [tuple(meet(max((s for s in live if s < i), default=live[-1]),
                       min((s for s in live if s >= i), default=live[0]))) for i in range(n)]


def shift(poly, x, y):
    return [(a+x, b+y) for a, b in poly]


def mirror(poly):
    """An outline as it reads from behind."""
    return [(-x, y) for x, y in reversed(poly)]


FRONT = Matrix.Identity(4)
BACK = Matrix.Rotation(pi, 4, 'Y')
UP = Matrix.Rotation(-pi/2, 4, 'X')
DOWN = Matrix.Rotation(pi/2, 4, 'X')
ALONG = Matrix.Rotation(pi/2, 4, 'Y')
QUARTER = Matrix.Rotation(pi/2, 4, 'Z')


def raised(height, frame=FRONT):
    """The same frame, further out."""
    return frame @ Matrix.Translation((0, 0, height))


def notched(w, h, cut, step, long, tall):
    """A rect whose four sides step in along their middles, which leaves a shoulder at every corner."""
    x, y, a, b = w/2, h/2, long/2, tall/2
    side = [(-x+cut, -y), (-a-step, -y), (-a, -y+step), (a, -y+step), (a+step, -y), (x-cut, -y),
            (x, -y+cut), (x, -b-step), (x-step, -b), (x-step, b), (x, b+step), (x, y-cut)]
    return side + [(-u, -v) for u, v in side]


class Billet:
    """One solid piece. Every cut adds faces with the finish and the normals the tool leaves.

    Outlines run counter-clockwise and heights are measured out of the frame being cut.
    """

    def __init__(self, parent=None, at=(0, 0, 0), angles=(0, 0, 0)):
        self.place = at, parent, angles
        self.faces, self.normals, self.finishes = [], [], []

    def __enter__(self):
        return self

    def __exit__(self, failed, *_):
        if failed:
            return
        finishes = list(dict.fromkeys(self.finishes))
        mesh = bpy.data.meshes.new("Billet")
        starts = [0, *accumulate(map(len, self.faces))]
        mesh.from_pydata([p for face in self.faces for p in face], [],
                         [range(a, b) for a, b in zip(starts, starts[1:])], shade_flat=False)
        for finish in finishes:
            mesh.materials.append(finish)
        for poly, finish in zip(mesh.polygons, self.finishes, strict=True):
            poly.material_index = finishes.index(finish)
        mesh.normals_split_custom_set([n for normals in self.normals for n in normals])
        mesh.update()
        self.obj = link("Billet", mesh, *self.place)

    def face(self, corners, normals, finish, frame=FRONT):
        kept = [i for i, p in enumerate(corners) if (p-corners[i-1]).length > 1e-5]
        if len(kept) < 3:
            return
        turn = frame.to_3x3()
        self.faces.append([frame @ corners[i] for i in kept])
        self.normals.append([(turn @ normals[i]).normalized() for i in kept])
        self.finishes.append(finish)

    def mill(self, poly, *path, frame=FRONT, round=False, leave=()):
        """Carry an outline through (inset, height, finish) steps, from the outside in.

        The first step only says where to start. Insets and finishes can be one value or one per side.
        `round` shades the outline as a curve. `leave` lists (step, side) faces to leave open, and each
        comes back as a frame and an outline, to cut into and close with `cap`.
        """
        rings = [[Vector((*p, step[1])) for p in inset(poly, step[0])] for step in path]
        return self.skin(rings, [step[2] for step in path[1:]], frame, round, leave)

    def skin(self, rings, finishes, frame=FRONT, round=False, leave=()):
        """Join a run of outlines in space, each with as many corners as the last."""
        left = []
        for k, (low, high, finish) in enumerate(zip(rings[:-1], rings[1:], finishes, strict=True)):
            n = len(low)
            quads = [(low[i], low[(i+1) % n], high[(i+1) % n], high[i]) for i in range(n)]
            sides = [((b-a).cross(c-b) + (d-c).cross(a-d)).normalized() for a, b, c, d in quads]
            corners = [(sides[i-1]+sides[i]).normalized() for i in range(n)]
            for i, quad in enumerate(quads):
                if (k, i) in leave:
                    x, z, centre = (quad[1]-quad[0]).normalized(), sides[i], sum(quad, Vector())/4
                    y = z.cross(x)
                    left.append((frame @ Matrix(((x.x, y.x, z.x, centre.x), (x.y, y.y, z.y, centre.y),
                                                 (x.z, y.z, z.z, centre.z), (0, 0, 0, 1))),
                                 [((p-centre).dot(x), (p-centre).dot(y)) for p in quad]))
                    continue
                j = (i+1) % n
                self.face(quad, [corners[i], corners[j], corners[j], corners[i]] if round else [sides[i]]*4,
                          finish[i] if isinstance(finish, (list, tuple)) else finish, frame)
        return left

    def cap(self, poly, height, finish, frame=FRONT, holes=()):
        """Face an outline off flat, around whatever has been cut through it."""
        loops = [poly, *holes]
        points = [Vector(p) for loop in loops for p in loop]
        starts = [0, *accumulate(map(len, loops))]
        edges = [(a+i, a+(i+1) % (b-a)) for a, b in zip(starts, starts[1:]) for i in range(b-a)]
        flat, _, triangles, *_ = delaunay_2d_cdt(points, edges, [], 1, 1e-6)
        up = [Vector((0, 0, 1))]*3
        for tri in triangles:
            corners = [flat[i] for i in tri]
            middle = sum(corners, Vector((0, 0)))/3
            if within(poly, middle) and not any(within(hole, middle) for hole in holes):
                self.face([Vector((*p, height)) for p in corners], up, finish, frame)
        return self

    def relief(self, poly, *path, top, frame=FRONT, holes=(), **options):
        """A pocket, or a boss if its path climbs. Returns its outline, to leave open in the face around it."""
        self.mill(poly, (0, 0), *path, frame=frame, **options)
        amount, height = path[-1][:2]
        self.cap(inset(poly, amount), height, top, frame, holes)
        return poly

    def rack(self, section, start, stop, frame=FRONT, round=False):
        """Draw a ridged (x, height, finish) section from y = start to y = stop."""
        points = [Vector((x, 0, z)) for x, z, *_ in section]
        normals = [Vector((a.z-b.z, 0, b.x-a.x)).normalized() for a, b in zip(points, points[1:])]
        near, far = Vector((0, start, 0)), Vector((0, stop, 0))
        for i, (a, b) in enumerate(zip(points, points[1:])):
            low = high = normals[i]
            if round:
                low = low + normals[max(i-1, 0)]
                high = high + normals[min(i+1, len(normals)-1)]
            self.face([a+near, b+near, b+far, a+far], [low, high, high, low], section[i+1][2], frame)
        return self

    def slots(self, count, pitch, length, frame=FRONT, width=.12, depth=.13, at=(0, 0)):
        """A row of end-milled slots, side by side along x. Returns their outlines."""
        x, y = at
        row = [shift(rect(width, length, width*.45), x+(i-(count-1)/2)*pitch, y) for i in range(count)]
        for slot in row:
            self.relief(slot, (.025, -.025, edge), (.025, -depth, graphite), top=black, frame=frame)
        return row

    def rail(self, x, length, frame=FRONT):
        """A long recess with a bar lying in it. Returns the recess's outline."""
        bar = self.relief(shift(rect(length-.26, .1, .05), x, 0), (0, .08, alloy), (.025, .105, edge), top=edge,
                          frame=raised(-.13, frame))
        return self.relief(shift(rect(length, .36, .12), x, 0), (.04, -.04, edge), (.04, -.13, graphite), top=steel,
                           frame=frame, holes=[bar])

    def nut(self, radius, low, high, frame=FRONT, wide=.15, deep=.07):
        """Eight flats with a notch across each for a hook spanner, running out through both chamfers."""
        flat, half = polar(radius, OCTAGON)
        side = [(flat, -half), (flat, -wide/2), (flat-deep, -wide/2), (flat-deep, wide/2), (flat, wide/2)]
        outline = [tuple(Matrix.Rotation(i*pi/4, 2) @ Vector(p)) for i in range(8) for p in side]
        level = [deep, 0, 0, 0, deep]*8
        chamfer, wall = ([flat, steel, graphite, steel, flat]*8 for flat in (edge, alloy))
        self.mill(outline, (level, low), (0, low+deep, chamfer), (0, high-deep, wall), (level, high, chamfer), frame=frame)

    def screw(self, x, y, radius=.115, frame=FRONT, turn=0, sunk=.03):
        """A socket head sitting in a counterbore. Returns the counterbore's outline."""
        head, gap, lip = -sunk, radius*.42, min(.02, radius*.2)
        bore = shift(disc(radius*1.42, 12), x, y)
        self.mill(bore, (0, 0), (lip, -lip, edge), (gap*.8, head-.07, black), (gap, head-lip, steel), (gap+lip, head, edge),
                  frame=frame, round=True)
        socket = shift(disc(radius*.55, 6, turn), x, y)
        self.cap(inset(bore, gap+lip), head, edge, frame, [socket])
        self.relief(socket, (0, -.05, black), top=black, frame=raised(head, frame))
        return bore


def within(poly, point):
    """Whether an outline holds a point."""
    odd = False
    for (ax, ay), (bx, by) in zip(poly, [*poly[1:], poly[0]]):
        if (ay > point[1]) != (by > point[1]) and point[0] < ax+(point[1]-ay)*(bx-ax)/(by-ay):
            odd = not odd
    return odd


def area(at, size, power, colour, target=(0,0,0), roll=0):
    data = bpy.data.lights.new("Softbox","AREA")
    data.shape = 'RECTANGLE'
    data.size, data.size_y = size
    data.energy = power
    data.color = colour
    light = link("Strip",data,at)
    light.rotation_euler = (Vector(target)-Vector(at)).to_track_quat('-Z','Y').to_euler()
    light.rotation_euler.rotate_axis('Z',radians(roll))
    return light


def rig():
    area((-5,4,5), (1.8,8), 420, electric, roll=-32)
    area((2,-3,5), (2,7), 270, violet, roll=-32)
    area((-1,6,-2), (9,.65), 1050, electric)
    area((5,2,-3), (1.1,7), 820, violet)
    area((-6,-2,-1), (1,7), 660, electric)
    area((0,-6,-2), (8,.7), 640, violet)
    for side, colour in [(-1,electric),(1,violet)]:
        with Billet(at=(side*6,0,1), angles=(0,-side*90,0)) as body:
            body.cap([(-1,-4), (1,-4), (1,4), (-1,4)], 0, glow(colour,1.7))
        card = body.obj
        card.visible_camera = card.visible_shadow = card.visible_diffuse = False


def camera(width, direction, target=(0,0,0), lens=85, roll=0, shift=0):
    data = bpy.data.cameras.new("Prime")
    data.lens = lens
    data.sensor_fit = 'HORIZONTAL'
    data.shift_x = shift
    offset = Vector(direction).normalized() * (width*lens/36)
    cam = link("Camera", data, Vector(target)+offset)
    cam.rotation_euler = (-offset).to_track_quat('-Z','Y').to_euler()
    cam.rotation_euler.rotate_axis('Z',radians(roll))
    scene.camera = cam


def ease(t):
    t = min(max(t,0),1)
    return t*t*(3-2*t)


def stroke(f, start=0, end=23):
    t = (f-start)/(end-start)
    if t <= 1:
        return max(0,t)**2.55
    return 1 - .036*sin((f-end)*pi/5)*max(0,1-(f-end)/5)**1.5


def flash(f, end=23):
    return math.exp(-((f-end)/1.55)**2)


def setup():
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    if sys.platform == "darwin":
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for device in prefs.devices:
            device.use = device.type == "METAL"
        if any(d.use for d in prefs.devices):
            scene.cycles.device = "GPU"
    scene.render.film_transparent = True
    scene.render.resolution_percentage = 100
    scene.world.use_nodes = False
    scene.world.color = (0,0,0)
    scene.cycles.max_bounces = 5
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.sample_clamp_indirect = 8
    scene.render.image_settings.file_format = 'OPEN_EXR'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.filepath = str(WORK/'linear.exr')
    scene.render.dither_intensity = 0


def render(name, frame, samples):
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)
    global alloy, edge, graphite, black, steel, lapped
    alloy = material("Bead blasted")
    edge = material("Polished",.72,.178,.94)
    steel = material("Satin",.32,.365,.78)
    graphite = material("Graphite",.11,.32,.74)
    black = material("Gasket",.022,.41,.42)
    lapped = material("Lap polished",.47,.247,.91)
    w,h = {'wide':(1600,900),'square':(1024,1024),'wall':(960,540),
           'icon':(256,256)}.get(name,(480,360))
    scene.render.resolution_x, scene.render.resolution_y = w,h
    scene.cycles.samples = samples
    rig()
    module = 'mark' if name in ('wide','square','wall','icon') else name
    scene_module = importlib.import_module('scenes.'+module)
    importlib.reload(scene_module).build(frame,name)
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(scene.render.filepath)
    pixels = np.empty((h,w,4),np.float32)
    image.pixels.foreach_get(pixels.ravel())
    np.save(WORK/f"{name}-{frame}.npy", pixels[::-1,:,1:])
    bpy.data.images.remove(image)


if __name__ == "__main__":
    sys.modules['studio'] = sys.modules[__name__]
    names, frames, samples = sys.argv[sys.argv.index('--')+1:]
    setup()
    for name in names.split(','):
        for frame in range(32) if frames == 'all' else map(int,frames.split(',')):
            render(name,frame,int(samples))
