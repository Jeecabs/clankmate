"""Build the indexed, part-local meshes for the live Clankmate shot."""
import gzip
import json
import math
import os
from pathlib import Path
import struct
import sys

import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import studio

MEDIA = studio.ROOT.parents[2] / 'site' / 'media'
SURFACES = ['Bead blasted', 'Polished', 'Satin', 'Graphite', 'Gasket',
            'Lap polished', 'Electric', 'Violet', 'Name panel']
VERTEX = struct.Struct('<3h2B3bB')
vertices = bytearray()
indices = bytearray()
parts = {}
rest = {}


def glow(colour, power, signal=2):
    mat = bpy.data.materials.new('Violet' if colour == studio.violet else 'Electric')
    mat['strength'], mat['signal'] = round(power, 5), signal
    return mat


def initialise():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for key, name in zip(('alloy', 'edge', 'steel', 'graphite', 'black', 'lapped'), SURFACES):
        setattr(studio, key, bpy.data.materials.new(name))
    # The scenes import these by value, so they have to be in place before the first import.
    studio.glow = glow
    studio.flash = lambda *args: 0


def triples(v):
    return [round(x, 6) for x in v]


def assembly(scene, travel, nodes):
    poses = {}
    frames = {None: Matrix.Identity(4)}
    owners = {}
    for name, root, parent in nodes:
        if root is None:
            frame = Matrix.Identity(4)
        elif name == 'cursor':
            tip = max(root.data.vertices, key=lambda v: v.co.y)
            frame = Matrix.Translation(root.matrix_world @ tip.co.xy.to_3d())
        else:
            frame = root.matrix_world.copy()
        frames[name] = frame
        local = frames[parent].inverted() @ frame
        poses[name] = dict(parent=parent, position=triples(local.translation),
                           rotation=[round(math.degrees(a), 4) for a in local.to_euler('XYZ')])
        if name != 'port':
            owners[root] = name
    rest[scene] = dict(parts=poses, travel=travel)
    objects = {name: [] for name in owners.values()}
    for obj in studio.scene.objects:
        if obj.type != 'MESH':
            continue
        group = obj
        while group is not None and group not in owners:
            group = group.parent
        objects[owners[group]].append(obj)
    for name, meshes in objects.items():
        export(name, meshes, frames[name])


def scenes():
    from scenes import mark, plug, skills, pinned, sealed, names

    def build(module):
        for obj in list(bpy.data.objects):
            bpy.data.objects.remove(obj, do_unlink=True)
        module.build(31, module.__name__.split('.')[-1])
        bpy.context.view_layer.update()
        return [obj for obj in studio.scene.objects if obj.type == 'EMPTY' and not obj.parent]

    left, right = build(mark)
    assembly('mark', dict(halfElectric=[-.87, .53, 0], halfViolet=[.87, -.53, 0]),
             [('halfElectric', left, None), ('halfViolet', right, None)])

    chassis, = build(plug)
    cartridge, = [obj for obj in chassis.children if obj.type == 'EMPTY' and obj.location.y > 1.9]
    assembly('plug', dict(cartridge=[0, 2.02, 0]),
             [('chassis', chassis, None), ('cartridge', cartridge, 'chassis')])

    hub, = build(skills)
    axes = sorted((obj for obj in hub.children if obj.type == 'EMPTY'), key=lambda o: o.rotation_euler.z)
    arms = [(tool.__name__, axis, 'hub') for tool, axis in
            zip((skills.hammer, skills.jaw, skills.ring, skills.cutter), axes, strict=True)]
    assembly('skills', dict(arm=[1.38, 0, 0]), [('hub', hub, None), *arms])

    groups = build(pinned)
    tab, = [g for g in groups if any(c.type == 'EMPTY' for c in g.children)]
    bolt, = [obj for obj in tab.children if obj.type == 'EMPTY']
    cursor, = [obj for obj in studio.scene.objects if obj.type == 'MESH' and obj.scale.x < .9]
    assembly('pinned', dict(tab=[0, .72, 0], bolt=[0, 0, 2.55], boltTurn=275.4,
                            boltDrop=.42, boltDegreesPerUnit=108),
             [('window', None, None), ('tab', tab, 'window'), ('bolt', bolt, 'tab'),
              ('cursor', cursor, 'window')])

    groups = build(sealed)
    dial, = [g for g in groups if g.location.z > 1]
    port, = [g for g in groups if g.location.x > 2]
    shutter, = [obj for obj in port.children if obj.type == 'EMPTY']
    # Frame 31 has already ejected the cable. Take one full-power link at the socket.
    sealed.cable(port, 0)
    ferrule, = [obj for obj in port.children if obj.type == 'EMPTY' and obj != shutter]
    link = studio.group((0, 0, 1.14), ferrule)
    for obj in list(ferrule.children):
        if obj.type == 'MESH' and obj.location.z > 1.1:
            if obj.location.z > 1.15:
                bpy.data.objects.remove(obj, do_unlink=True)
            else:
                obj.parent = link
                obj.location.zero()
    bpy.context.view_layer.update()
    assembly('sealed', dict(dialTurn=45, shutter=[0, 1.392, 0], ferrule=[0, 0, 1.48],
                            fall=[0, -5.9, .23], fallTurn=35, linkPitch=.182, links=35),
             [('vault', None, None), ('dial', dial, 'vault'), ('port', port, 'vault'),
              ('shutter', shutter, 'port'), ('ferrule', ferrule, 'port'), ('link', link, 'ferrule')])

    with studio.Billet() as body:
        names.block(body, glow(studio.electric, 1.8, 11), bpy.data.materials.new('Name panel'))
    export('block', [body.obj], Matrix.Identity(4), stretches)
    for name, obj, x in names.letters(glow(studio.electric, 2, 12)):
        export(name, [obj], Matrix.Identity(4), x=x)


def geometry(meshes, frame):
    """A part's corners and triangles in its own space. Corners with the same place, normal and finish are one."""
    inverse = frame.inverted()
    points, faces, lights = [], [], []
    for obj in meshes:
        mesh = obj.data
        transform = inverse @ obj.matrix_world
        rotation = transform.to_3x3().inverted().transposed()
        for slot, mat in enumerate(mesh.materials):
            surface, signal = SURFACES.index(mat.name.split('.')[0]), mat.get('signal', 0)
            first = len(points)
            lookup = {}

            def vertex(loop):
                place = mesh.vertices[mesh.loops[loop].vertex_index].co
                normal = (rotation @ mesh.corner_normals[loop].vector).normalized()
                key = (*place, *(round(x*127) for x in normal))
                if key not in lookup:
                    lookup[key] = len(points)
                    points.append((transform @ place, normal, surface, signal))
                return lookup[key]

            faces.extend(tuple(map(vertex, tri.loops)) for tri in mesh.loop_triangles if tri.material_index == slot)
            if signal:
                lights.append(dict(vertex=first, vertices=len(points)-first, signal=signal, strength=mat['strength']))
    return points, faces, lights


def hemisphere(samples):
    for i in range(samples):
        t = (i+.5)/samples
        angle = i*math.pi*(3-math.sqrt(5))
        yield Vector((math.sqrt(t)*math.cos(angle), math.sqrt(t)*math.sin(angle), math.sqrt(1-t)))


# How far the light a blended shade lets through may stray from the truth, and the smallest side or area worth splitting for it.
TOLERANCE = .07
SPAN = .15
RAYS = list(hemisphere(int(os.environ.get('RAYS', 128))))
REACH = 1.2


def openness(tree, point, normal, towards):
    """How much of the room a point sees, from 0 to 1. Starting a touch inside its own faces keeps it off the walls they meet."""
    orient = normal.to_track_quat('Z', 'Y')
    origin = point + normal*.002 + (towards-normal*towards.dot(normal))*.005
    shadow = 0
    for ray in RAYS:
        distance = tree.ray_cast(origin, orient @ ray, REACH)[3]
        if distance is not None:
            shadow += (1-distance/REACH)**2
    return 1-shadow/len(RAYS)


def strays(shade, blend):
    """The page's shader squares a shade before it dims the light, so a slip shows most where a face is bright."""
    return abs(shade**2-blend**2) > TOLERANCE


def shaded(points, faces, fits):
    """Shade every corner, and split faces until straight blends between corners match what is really there.

    `fits` says whether a part can take a new corner at a point.
    """
    positions = [p[0] for p in points]
    tree = BVHTree.FromPolygons(positions, faces, all_triangles=True)

    def sample(corners, normal, *around):
        spot = sum((points[i][0] for i in corners), Vector())/len(corners)
        towards = sum(((sum((points[i][0] for i in face), Vector())/3-spot).normalized() for face in around), Vector())
        return openness(tree, spot, normal, towards/len(around))

    around = [[] for _ in points]
    for face in faces:
        for i in face:
            around[i].append(face)
    shades = [1 if p[3] else sample([i], p[1], *around[i]) for i, p in enumerate(points)]
    settled = {}

    def add(corners, normal, value):
        spot = sum((points[i][0] for i in corners), Vector())/len(corners)
        points.append((spot, normal, *points[corners[0]][2:]))
        shades.append(value)
        return len(points)-1

    for _ in range(4):
        sides = {}
        for face in faces:
            if points[face[0]][3]:
                continue
            for i in range(3):
                key = tuple(sorted((face[i-1], face[i])))
                sides.setdefault(key, []).append(face)
        changed = False
        for key, owners in sides.items():
            if key in settled:
                continue
            settled[key] = None
            a, b = (points[i] for i in key)
            if (a[0]-b[0]).length < SPAN or not fits((a[0]+b[0])/2):
                continue
            normal = (a[1]+b[1]).normalized()
            value = sample(key, normal, *owners)
            if strays(value, (shades[key[0]]+shades[key[1]])/2):
                settled[key] = add(key, normal, value)
        result = []
        for face in faces:
            middles = [settled.get(tuple(sorted((face[i], face[(i+1) % 3])))) for i in range(3)]
            count = 3-middles.count(None)
            changed = changed or count > 0
            a, b, c = face
            ab, bc, ca = middles
            if count == 0:
                corners = [points[i] for i in face]
                area = (corners[1][0]-corners[0][0]).cross(corners[2][0]-corners[0][0]).length/2
                if area > SPAN and not corners[0][3] and face not in settled and fits(sum((p[0] for p in corners), Vector())/3):
                    settled[face] = None
                    normal = sum((p[1] for p in corners), Vector()).normalized()
                    value = sample(face, normal, face)
                    if strays(value, sum(shades[i] for i in face)/3):
                        middle = add(face, normal, value)
                        changed = True
                        result += [(a, b, middle), (b, c, middle), (c, a, middle)]
                        continue
                result.append(face)
            elif count == 3:
                result += [(a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca)]
            elif count == 1:
                turn = next(i for i in range(3) if middles[i] is not None)
                a, b, c = face[turn], face[(turn+1) % 3], face[(turn+2) % 3]
                result += [(a, middles[turn], c), (middles[turn], b, c)]
            else:
                turn = middles.index(None)
                # The side from a to b is whole and the other two are split.
                a, b, c = face[turn], face[(turn+1) % 3], face[(turn+2) % 3]
                bc, ca = middles[(turn+1) % 3], middles[(turn+2) % 3]
                result += [(a, b, bc), (a, bc, ca), (ca, bc, c)]
        faces = result
        if not changed:
            break
    return points, faces, shades


def stretches(point):
    """The page widens a block by moving its two halves apart, which would tear a corner near the middle."""
    return abs(point.x) > .5 or abs(point.x) < 1e-6


def export(name, meshes, frame, fits=lambda point: True, **extra):
    points, faces, lights = geometry(meshes, frame)
    points, faces, shades = shaded(points, faces, fits)
    assert 0 < len(points) <= 65535
    positions = [p[0] for p in points]
    assert all(map(fits, positions))
    axes = list(zip(*positions))
    scale = max(max(map(abs, values)) for values in axes)
    parts[name] = dict(vertex=len(vertices)//VERTEX.size, vertices=len(points), index=len(indices)//2,
                       indices=len(faces)*3, scale=scale, min=triples(map(min, axes)),
                       max=triples(map(max, axes)), glow=lights, **extra)
    for (pos, normal, surface, signal), shade in zip(points, shades, strict=True):
        assert normal.length > .99
        vertices.extend(VERTEX.pack(*(round(v/scale*32767) for v in pos), surface, signal,
                                    *(round(v*127) for v in normal), round(shade*63)*4))
    for face in faces:
        indices.extend(struct.pack('<3H', *face))
    print(name, len(points), len(faces), flush=True)


def main():
    initialise()
    scenes()
    data = gzip.compress(vertices+indices, mtime=0)
    triangles = len(indices)//6
    print(triangles, 'triangles,', len(data), 'bytes')
    assert triangles < 120000 and len(data) < 800000
    manifest = dict(vertexBytes=VERTEX.size, parts=parts, rest=rest)
    (MEDIA / 'machine.bin.gz').write_bytes(data)
    (MEDIA / 'machine.json').write_text(json.dumps(manifest, separators=(',', ':'))+'\n')


if __name__ == '__main__':
    main()
