import re
import xml.etree.ElementTree as ET

from studio import *

# Sides 1 to 4 of each outline face the other half: a long diagonal, the two of the step, a short diagonal.
SEAM = range(1, 5)


def outlines():
    path = ET.parse(ROOT.parent/'electric'/'mark.svg').getroot().find('{*}path').get('d')
    for section in path.strip('Z').split('Z'):
        pairs = re.findall(r'[ML]([\d.]+) ([\d.]+)', section)
        yield [((float(x)-16)/5, (16-float(y))/5) for x, y in reversed(pairs)]


def seam(facing, outside=0):
    """One value for the sides that face the other half and one for the rest."""
    return [facing if side in SEAM else outside for side in range(9)]


def half(parent, poly, colour, hit):
    lip = glow(colour, 1.95+hit*12, 1)
    line = glow(colour, 3+hit*14, 1)
    ring = glow(colour, 1+hit*3, 1)
    top = seam(.395, .55)
    with Billet(parent) as body:
        walls = body.mill(
            poly, (.08, -.6), (0, -.52, steel), (0, -.33, steel),
            (.03, -.3, edge), (.075, -.3, graphite), (.075, -.235, ring), (.03, -.235, graphite), (0, -.205, edge),
            (0, .335, alloy), (seam(.055), .39, seam(line, alloy)), (seam(.055), .47, alloy),
            (seam(.155, .1), .57, alloy), (seam(.185, .135), .57, alloy),
            (seam(.2, .15), .555, edge), (seam(.2, .15), .5, graphite), (seam(.255, .205), .5, graphite),
            (seam(.255, .205), .57, graphite), (seam(.282, .235), .597, edge), (top, .71, seam(edge, alloy)),
            leave=[(7, side) for side in (0, *SEAM, 7, 8)])
        body.cap(inset(poly, top), .71, lapped)
        # A light pipe fills the channel along the seam.
        near, far = (inset(poly, seam(a, b))[1:6] for a, b in ((.2, .15), (.255, .205)))
        pipe = [*near, *reversed(far)]
        body.mill(pipe, (0, .5), (0, .555, lip))
        body.cap(pipe, .555, lip)
        for side, (frame, outline) in zip((0, *SEAM, 7, 8), walls, strict=True):
            if side in SEAM:
                holes = body.slots((6, 2, 2, 4)[side-1], .36, .37, frame)
            elif side == 8:
                holes = [body.rail(0, 1.96, frame)]
            else:
                holes = [body.screw(0, 0, .13, frame)]
            body.cap(outline, 0, alloy, frame, holes)
        back = mirror(poly)
        pocket = body.relief(inset(back, .36), (.03, -.03, edge), (.03, -.1, steel), top=graphite,
                             frame=raised(.6, BACK))
        body.cap(inset(back, .08), .6, steel, BACK, [pocket])


def build(f, name):
    travel = 1-stroke(f)
    hit = flash(f)
    framing = {
        'mark': (7.98+1.35*travel, -37, 0),
        'square': (8.84, -37, 0),
        'wide': (14, -37, -.265),
        'wall': (12.2, -29, -.12),
        'icon': (8.72, -37, 0),
    }
    width, roll, shift = framing[name]
    camera(width, (.34, -.44, 1), roll=roll, shift=shift)
    area((-2.55, 3.25, 5.4), (.78, 6), 86, electric, roll=-41)
    area((-.58, 1.42, 5.4), (.92, 7), 185, violet, roll=-42)
    if hit > .001:
        area((0, 0, 1.25), (.2, 5), hit*32, electric, roll=-45)
    for side, poly, colour in zip((-1, 1), outlines(), (electric, violet)):
        half(group((side*.87*travel, -side*.53*travel, 0)), poly, colour, hit)
