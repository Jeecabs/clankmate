"""The block that carries an agent's name and the letters that spell ours. Only the live page has them."""
import re
import xml.etree.ElementTree as ET

from studio import *


def block(body, light, panel):
    """A block with a flat panel for a name.

    The page fits it to its name by sliding the left half left and the right half right, so between
    x = -.5 and x = .5 there is room for straight edges but not for corners.
    """
    outline = notched(2, 1, .19, .032, 1.14, .3)
    walls = body.mill(
        outline, (.05, -.28), (0, -.23, lapped), (0, -.17, steel), (.02, -.15, edge), (.02, -.1, graphite), (0, -.08, edge),
        (0, .2775, alloy), (.04, .3175, lapped), leave=[(5, side) for side in (2, 8, 14, 20)])
    for i, (frame, wall) in enumerate(walls):
        if i % 2:
            contacts = [body.relief(shift(pad(.045, .15), x, 0), (.008, .04, edge), top=edge, frame=raised(-.06, frame))
                        for x in (-.08, 0, .08)]
            cut = body.relief(disc(.155, 8, OCTAGON), (.02, -.02, edge), (.02, -.06, graphite), top=black, frame=frame,
                              holes=contacts)
        else:
            cut = body.relief(rect(1.08, .09, .02), (.018, -.018, edge), (.018, -.06, graphite), top=black, frame=frame)
        body.cap(wall, 0, alloy, frame, [cut])
    bezel = inset(rect(2, 1, .19), .082)
    body.cap(inset(outline, .04), .3175, alloy, holes=[bezel])
    body.mill(bezel, (0, .3175), (.012, .3055, edge), (.012, .28, black), (.018, .28, black), (.018, .303, light),
              (.046, .303, light), (.046, .268, black), (.065, .268, black))
    body.cap(rect(1.706, .706, .105), .268, panel)
    rear = raised(.28, BACK)
    cover = rect(1.7, .7, .16)
    body.cap(inset(mirror(outline), .05), 0, steel, rear, [cover])
    body.mill(cover, (0, 0), (.02, -.02, edge), (.02, -.06, graphite), (.055, -.06, black), (.055, 0, graphite), (.13, .03, lapped),
              frame=rear)
    top = raised(.03, rear)
    body.cap(inset(cover, .13), 0, alloy, top, [body.screw(x, y, .05, top) for x in (-.62, .62) for y in (-.135, .135)])


def outlines(path):
    for section in path.rstrip('Z').split('Z'):
        contour = []
        for op, args in re.findall(r'([MLHV])([\d. ]+)', section):
            values = list(map(float, args.split()))
            if op == 'H':
                x, = values
            elif op == 'V':
                y, = values
            else:
                x, y = values
            contour.append((x, y))
        yield contour


def through(path):
    """The same cut for a hole, taken from the front to the back."""
    steps = path[::-1]
    return [(-steps[0][0], steps[0][1]), *((-a, z, last[2]) for last, (a, z, *_) in zip(steps, steps[1:]))]


def letters(light):
    """Yield each letter of the wordmark with its name and how far along the word it stands."""
    svg = ET.parse(ROOT.parent/'electric'/'wordmark.svg').getroot()
    length, height = map(float, svg.get('viewBox').split()[2:])
    unit = 2/height
    path = [(.045, -.35), (0, -.305, lapped), (0, -.1, steel), (.022, -.078, edge), (.03, -.078, black), (.03, .022, light),
            (.022, .022, black), (0, .044, edge), (0, .282, alloy), (.03, .312, edge), (.095, .35, lapped)]
    for i, glyph in enumerate(svg.findall('.//{*}path')):
        start = float(re.fullmatch(r'translate\(([\d.]+) 0\)', glyph.get('transform'))[1])
        loops = list(outlines(glyph.get('d')))
        middle = (min(x for x, _ in loops[0])+max(x for x, _ in loops[0]))/2
        outer, *counters = ([((x-middle)*unit, (height-y)*unit) for x, y in loop] for loop in loops)
        outer = outer[::-1]
        with Billet() as body:
            body.mill(outer, *path)
            for counter in counters:
                body.mill(counter, *through(path))
            (back, *_), (front, *_) = path[0], path[-1]
            body.cap(inset(outer, front), .35, alloy, holes=[inset(counter, -front) for counter in counters])
            body.cap(mirror(inset(outer, back)), .35, steel, BACK, [mirror(inset(counter, -back)) for counter in counters])
        yield f'letter{i}', body.obj, round((start+middle-length/2)*unit, 7)
