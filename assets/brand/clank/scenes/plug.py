from studio import *

SCREEN = 4.23, 2.7
PINS = [(i*.222, 0) for i in range(-6, 7)]


def heatsink(body, x, frame):
    """A bank of fins standing in a pocket, just below the face around it."""
    w, h, floor = 1.92, 2.44, -.22
    well = shift(rect(w, h, .22), x, 0)
    body.mill(well, (0, 0), (.035, -.035, edge), (.035, floor, graphite), frame=frame)
    section = [(-w/2+.035, floor, black)]
    for i in range(7):
        middle = (i-3)*.27
        section += [(middle-.065, floor, black), (middle-.045, -.035, steel), (middle+.045, -.035, edge),
                    (middle+.065, floor, steel)]
    section.append((w/2-.035, floor, black))
    body.rack([(x+u, *rest) for u, *rest in section], -h/2+.035, h/2-.035, frame)
    return well


def slot(body, frame, outline):
    """The cartridge's way in: a collar clamped over the housing, a polished funnel and sprung contacts."""
    collar, mouth = rect(3.72, .86, .16), rect(3.3, .56, .08)
    body.cap(outline, 0, alloy, frame, [shift(mouth, 0, .04)])
    top = frame @ Matrix.Translation((0, .04, 0))
    inner = [.15, .198, .21, .198]*2
    body.mill(collar, (.07, -.2), (0, -.13, alloy), (0, .08, alloy), (.035, .115, edge), (.065, .115, alloy),
              (inner, .01, edge), (inner, -.6, graphite), frame=top)
    body.cap(mouth, -.6, black, top)
    # The back wall of the well faces the viewer, who looks down into it from the front.
    wall = top @ Matrix(((-1, 0, 0, 0), (0, 0, 1, -.28), (0, 1, 0, -.27), (0, 0, 0, 1)))
    for x, _ in PINS:
        body.relief(shift(pad(.11, .46), x, 0), (.02, .055, edge), top=edge, frame=wall)


def housing(parent, f, hit):
    level = ease((f-22)/3)
    front = rect(5.56, 3.7, .43)
    outline = notched(5.56, 3.7, .43, .05, 3.86, 2.02)
    inner = inset(front, .16)
    # From the inner frame's outline to the picture: top and bottom, corners, sides.
    reach = [.34, .487, .505, .487]*2
    less = lambda amount: [r-amount for r in reach]
    with Billet(parent) as body:
        walls = body.mill(
            outline, (.1, -.755), (0, -.655, steel), (0, -.5, steel), (.03, -.47, edge), (.11, -.47, graphite),
            (.11, -.39, black), (.03, -.39, graphite), (0, -.36, edge), (0, .28, alloy), (.08, .36, alloy),
            leave=[(7, side) for side in (2, 8, 14, 20)])
        body.cap(inset(outline, .08), .36, alloy, holes=[inner])
        facets = body.mill(
            inner, (0, .36), (.012, .348, edge), (.012, .29, graphite), (.05, .29, black), (.05, .37, graphite),
            (.07, .39, edge), (less(.08), .495, alloy), (less(.062), .513, edge), (less(.025), .513, edge),
            (reach, .488, edge), (reach, .442, black), leave=[(5, side) for side in (1, 3, 5, 7)])
        body.cap(rect(*SCREEN, .18), .442, black)
        for frame, corner in facets:
            body.cap(corner, 0, alloy, frame, [body.screw(0, 0, .09, frame)])
        bottom, right, top, left = walls
        for frame, side in (right, left):
            body.cap(side, 0, alloy, frame, body.slots(6, .3, .42, frame))
        slot(body, *top)
        frame, side = bottom
        dock = body.relief(rect(2.4, .36, .1), (.03, -.03, edge), (.03, -.13, graphite), top=black, frame=frame)
        for x, _ in PINS:
            body.relief(shift(pad(.11, .2), x*.75, 0), (.02, .06, edge), top=edge, frame=raised(-.13, frame))
        body.cap(side, 0, alloy, frame, [dock, *(body.screw(x, 0, .1, frame) for x in (-1.55, 1.55))])
        rear = raised(.755, BACK)
        holes = [heatsink(body, x, rear) for x in (-1.21, 1.21)]
        holes += [body.screw(x, y, .09, rear) for x in (-2.42, 2.42) for y in (-1.1, 1.1)]
        holes += [body.screw(0, y, .1, rear) for y in (-1.02, 1.02)]
        body.cap(inset(mirror(outline), .1), 0, steel, rear, holes)
        # What the page draws until the real one arrives.
        for i, length in enumerate((1.09, .71, 1.01, .83, .61)):
            line = glow(electric, ease((f-22-i*.68)/2)*(2.44-.21*i+hit), 3)
            bar = shift(rect(length, .176, .05), -1.8+length/2, .84-.417*i)
            body.relief(bar, (0, .03, line), (.012, .042, line), top=line, frame=raised(.44))
        plate = glow(violet, .34*level+hit*.34, 4)
        body.relief(shift(rect(2.2, 1.99, .11), .71, 0), (0, .03, plate), (.012, .042, plate), top=plate, frame=raised(.442))
        for i in range(10):
            row = glow(violet, (.63+2.4*(i/9)**1.7)*level, 4)
            body.relief(shift(rect(2.08, .114, .03), .71, .865-.192*i), (0, .013, row), top=row, frame=raised(.484))


def cartridge(parent, hit):
    pins, ring, strip = glow(electric, 1.2, 13), glow(electric, .18+3*hit), glow(electric, 1.73+hit*2)
    with Billet(parent) as body:
        (frame, front), (behind, back) = body.mill(
            rect(3.17, .48, .1), (.09, -1.06), (0, -.97, edge), (0, .03, steel), frame=UP, leave=[(1, 0), (1, 4)])
        body.cap(inset(rect(3.17, .48, .1), .09), 1.06, steel, DOWN)
        bed = shift(rect(2.93, .72, .08), 0, -.17)
        body.relief(bed, (.02, -.03, edge), top=black, frame=frame)
        for x, y in PINS:
            body.relief(shift(rect(.128, .567, .03), x, y-.19), (0, .03, pins), top=pins, frame=raised(-.03, frame))
        body.cap(front, 0, steel, frame, [bed])
        guides = body.slots(2, 2.76, .72, behind)
        body.cap(back, 0, steel, behind, [*guides, body.relief(rect(2.3, .56, .1), (.03, -.03, edge), top=graphite, frame=behind)])
        body.mill(rect(3.5, .79, .16), (.2, .015), (.02, .015, edge), (0, .035, edge), (0, .1, ring), (.02, .12, edge),
                  (.08, .12, steel), frame=UP)
        walls = body.mill(
            rect(3.42, .74, .14), (.05, .12), (0, .17, edge), (0, .72, alloy), (.05, .72, graphite), (.05, .79, black),
            frame=UP, leave=[(1, side) for side in (0, 2, 4, 6)])
        for i, (frame, side) in enumerate(walls):
            if i % 2:
                latch = body.relief(rect(.2, .32, .05), (0, .05, alloy), (.03, .08, edge), top=edge, frame=raised(-.06, frame))
                holes = [body.relief(rect(.3, .42, .08), (.02, -.02, edge), (.02, -.06, black), top=black, frame=frame,
                                     holes=[latch])]
            else:
                holes = body.slots(9, .24, .38, frame) + [body.screw(x, 0, .1, frame) for x in (-1.36, 1.36)]
            body.cap(side, 0, alloy, frame, holes)
        cap = rect(3.55, .82, .17)
        body.mill(cap, (.09, .79), (.03, .79, edge), (0, .82, edge), (0, .95, alloy), (.14, 1.09, alloy), frame=UP)
        light = rect(2.54, .128, .03)
        body.relief(light, (0, .05, strip), (.012, .062, strip), top=strip, frame=raised(1.045, UP))
        groove = body.relief(rect(2.66, .25, .06), (.02, -.02, edge), (.02, -.045, black), top=black, frame=raised(1.09, UP),
                             holes=[light])
        body.cap(inset(cap, .14), 1.09, alloy, UP, [groove])


def build(f, name):
    lift = 2.02*(1-stroke(f))
    hit = flash(f)
    camera(7.8+1.28*lift, (.46, .59, 1), target=(.09, .21+lift*.57, 0), roll=-139)
    area((-1.6, -.72, 4.3), (.58, 4), 62, electric, roll=42)
    area((-3.3, -2.8, 5), (1, 6), 180, electric, roll=-30)
    chassis = group((0, -.34, 0))
    housing(chassis, f, hit)
    cartridge(group((0, 1.95+lift, 0), chassis), hit)
