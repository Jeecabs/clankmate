from studio import *


def both(body, outline, half, finish, cut):
    """Face a plate off on both sides. `cut` makes the holes in one of them, given its frame and which way x runs."""
    for frame, sign, poly in ((raised(half), 1, outline), (raised(half, BACK), -1, mirror(outline))):
        body.cap(poly, 0, finish, frame, cut(frame, sign))


def centre(parent, hit):
    with Billet(parent) as body:
        outline = disc(.948, 8, OCTAGON)
        band, ring, lens = (glow(electric, power) for power in (1.25+hit*7, 2.93+hit*4, 2.26+hit*3))
        flats = body.mill(
            outline, (.1, -.585), (0, -.485, steel), (.045, -.44, edge), (.045, -.365, band), (0, -.32, edge),
            (0, .36, alloy), (.09, .45, edge), (.16, .45, alloy), (.175, .435, edge), (.245, .435, ring),
            (.245, .5, graphite), (.275, .53, edge), (.45, .64, lapped), (.465, .625, edge), (.465, .54, graphite),
            (.52, .54, black), (.52, .73, steel), (.565, .775, edge), (.62, .775, alloy), (.65, .745, edge),
            (.69, .745, graphite), (.69, .81, lens), (.74, .86, lens), leave=[(4, side) for side in range(8)])
        body.cap(inset(outline, .74), .86, lens)
        # Eight ports, one on every flat, so the arms can lock on at any eighth of a turn.
        for frame, flat in flats:
            contacts = [body.relief(shift(pad(.065, .26), i*.13, 0), (.015, .06, edge), top=edge, frame=raised(-.15, frame))
                        for i in (-1, 0, 1)]
            port = body.relief(disc(.29, 8, OCTAGON), (.04, -.04, edge), (.04, -.15, graphite), top=black, frame=frame,
                               holes=contacts)
            body.cap(flat, 0, alloy, frame, [port])
        rear = raised(.585, BACK)
        boss = body.relief(disc(.2, 8, OCTAGON), (0, .06, alloy), (.03, .09, edge), top=edge, frame=raised(-.1, rear))
        dish = body.relief(disc(.46, 8, OCTAGON), (.04, -.04, edge), (.04, -.1, graphite), top=steel, frame=rear, holes=[boss])
        body.cap(inset(outline, .1), 0, steel, rear,
                 [dish, *(body.screw(*polar(.65, i*90+45), .08, rear) for i in range(4))])


def collar(body, light):
    """What every arm shares: a spigot for the port, a light ring and a nut to lock it."""
    spigot, ring = disc(.27, 8, OCTAGON), disc(.557, 8, OCTAGON)
    body.mill(spigot, (.03, .77), (0, .8, edge), (0, .88, steel), frame=ALONG)
    # The slots in its end take the contacts in the port.
    end = raised(-.77, Matrix.Rotation(-pi/2, 4, 'Y') @ QUARTER)
    body.cap(inset(spigot, .03), 0, steel, end, body.slots(3, .13, .29, end, width=.08, depth=.05))
    body.mill(ring, (.27, .87), (.12, .87, steel), (.09, .9, edge), (.09, .98, alloy), (.12, 1.01, edge), (.12, 1.1, light),
              (.07, 1.1, black), frame=ALONG)
    body.nut(.557, 1.1, 1.49, ALONG)
    body.mill(ring, (.07, 1.49), (.3, 1.49, steel), frame=ALONG)


def neck(body, stop, wide=.62, deep=.52):
    body.mill(rect(deep, wide, .13), (.04, 1.47), (.04, 1.52, graphite), (0, 1.56, edge), (0, stop, alloy), frame=ALONG)


def ring(body):
    neck(body, 1.9)
    rim, hole = shift(disc(.79, 32), 2.4, 0), shift([polar((.5, .425)[i % 2], i*15) for i in range(24)], 2.4, 0)
    body.mill(rim, (.11, -.345), (0, -.235, lapped), (0, -.06, alloy), (.04, -.02, edge), (.04, .02, graphite),
              (0, .06, edge), (0, .235, alloy), (.11, .345, lapped), round=True)
    body.mill(hole, (-.06, .32), (0, .26, edge), (0, -.26, edge), (-.06, -.32, edge))

    def groove(frame, sign):
        at = sign*2.4
        lip = shift(disc(.6, 32), at, 0)
        inner = inset(hole if sign > 0 else mirror(hole), -.06)
        body.mill(lip, (0, 0), (.025, -.025, edge), frame=frame, round=True)
        body.cap(inset(lip, .025), -.025, steel, frame, [inner])
        return [lip]

    both(body, inset(rim, .11), .345, alloy, groove)


def jaw(body):
    neck(body, 1.75)
    outline = [(1.6, -.42), (2.05, -.91), (2.68, -.91), (3.17, -.52), (3.17, -.385), (2.4, -.385), (2.12, -.12),
               (2.12, .12), (2.4, .385), (3.17, .385), (3.17, .52), (2.68, .91), (2.05, .91), (1.6, .42)]
    grips = body.mill(
        outline, (.11, -.345), (0, -.235, lapped), (0, .235, [edge if 3 < side < 9 else alloy for side in range(14)]),
        (.11, .345, lapped), leave=[(1, 4), (1, 8)])
    for frame, face in grips:
        body.cap(face, 0, edge, frame, body.slots(3, .2, .34, frame, width=.09, depth=.07))

    def cheek(frame, sign):
        bars = [body.relief(shift(rect(.62, .16, .07), sign*2.45, y), (.025, -.025, edge), (.025, -.08, graphite), top=steel,
                            frame=frame) for y in (-.64, .64)]
        slot = body.relief(shift(rect(.34, .15, .06), sign*1.84, 0), (.025, -.025, edge), (.025, -.08, graphite), top=black,
                           frame=frame)
        return [*bars, slot]

    both(body, inset(outline, .11), .345, alloy, cheek)


def cutter(body):
    x, teeth = 2.45, 12
    body.mill(rect(.66, .74, .13), (.04, 1.47), (.04, 1.52, graphite), (0, 1.56, edge), (0, 1.58, alloy), frame=ALONG)
    blade = shift([polar(r, (k+at)*360/teeth) for k in range(teeth)
                   for at, r in ((0, .868), (.2, .868), (.72, .7), (.9, .68))], x, 0)
    body.mill(blade, (.06, -.17), (0, -.11, edge), (0, .11, alloy), (.06, .17, edge))

    def face(frame, sign):
        rim = shift(disc(.62, 12, 15), sign*x, 0)
        facets = body.mill(rim, (0, 0), (.03, -.03, edge), (.03, -.11, graphite), (.24, .03, lapped), frame=frame,
                           leave=[(2, side) for side in range(12)])
        for i, (slope, facet) in enumerate(facets):
            body.cap(facet, 0, lapped, slope, body.slots(1, 0, .16, slope, width=.09, depth=.06) if i % 2 else [])
        return [rim]

    both(body, inset(blade, .06), .17, lapped, face)
    # The blade turns on a pin held by an arm on either side of it.
    arm = [(1.5, -.3), (2.12, -.3), *(shift([polar(.39, a) for a in (-112.5, -67.5, -22.5, 22.5, 67.5, 112.5)], x, 0)),
           (2.12, .3), (1.5, .3)]
    for frame, sign, poly in ((FRONT, 1, arm), (BACK, -1, mirror(arm))):
        body.mill(poly, (.02, .2), (0, .22, steel), (0, .24, alloy), (.13, .37, lapped), frame=frame)
        nut = shift(disc(.21, 6), sign*x, 0)
        socket = shift(disc(.11, 6, 30), sign*x, 0)
        top = raised(.37, frame)
        body.mill(nut, (0, 0), (0, .06, steel), (.05, .11, edge), frame=top)
        body.cap(inset(nut, .05), .11, edge, top, [socket])
        body.relief(socket, (0, -.1, black), top=black, frame=raised(.11, top))
        slot = body.relief(shift(rect(.34, .15, .06), sign*1.84, 0), (.025, -.025, edge), (.025, -.08, graphite), top=black, frame=top)
        body.cap(inset(poly, .13), 0, lapped, top, [nut, slot])


def hammer(body):
    x = 2.75
    body.mill(disc(.29, 8, OCTAGON), (.05, 1.47), (.05, 1.54, graphite), (0, 1.59, edge), (0, 1.86, alloy), (.04, 1.9, edge),
              (.04, 1.96, graphite), (0, 2., edge), (0, 2.4, alloy), frame=ALONG)
    upright = Matrix.Translation((x, 0, 0)) @ UP
    # The striking end, its neck and the block the handle runs through.
    poll = disc(.5, 8, OCTAGON)
    body.mill(poll, (.09, -1.24), (0, -1.15, edge), (0, -.94, lapped), (.12, -.82, lapped), (.2, -.82, graphite),
              (.2, -.6, steel), frame=upright)
    mark = body.relief(disc(.27, 8, OCTAGON), (.03, -.03, edge), top=alloy, frame=raised(1.24, Matrix.Translation((x, 0, 0)) @ DOWN))
    body.cap(inset(poll, .09), 1.24, edge, Matrix.Translation((x, 0, 0)) @ DOWN, [mark])
    head = rect(.94, .7, .2)
    walls = body.mill(head, (.22, -.75), (.2, -.75, graphite), (0, -.55, lapped), (0, .3, lapped), (.13, .43, lapped),
                      frame=upright, leave=[(2, 0), (2, 2), (2, 4)])
    body.cap(inset(head, .13), .43, lapped, upright)
    front, end, back = walls
    for frame, side in (front, back):
        body.mill(side, (0, 0), (.13, .06, lapped), frame=frame)
        plateau = raised(.06, frame)
        # Slots and not a screw: one round thing here turns the claws into a beak.
        body.cap(inset(side, .13), 0, alloy, plateau, body.slots(3, .15, .3, plateau, width=.075, depth=.06))
    frame, side = end
    # One groove, in line with the gap between the tines.
    body.cap(side, 0, lapped, frame, body.slots(1, 0, .5, frame))
    # Two tines, curling back over the handle, with the gap between them opening towards the tips.
    spine = [(0, .36, .36), (.01, .6, .34), (-.03, .82, .28), (-.11, 1.03, .2), (-.23, 1.22, .12), (-.4, 1.4, .035)]
    for side in (1, -1):
        rings = []
        for k, (u, v, wide) in enumerate(spine):
            before, after = spine[max(k-1, 0)], spine[min(k+1, len(spine)-1)]
            way = Vector((after[0]-before[0], after[1]-before[1])).normalized()
            across = Vector((way.y, -way.x))
            inner, outer = (.03, .04, .07, .1, .13, .16)[k], (.28, .33, .34, .33, .3, .27)[k]
            ring = [Vector((x+u+across.x*a, v+across.y*a, side*((inner+outer)/2+b)))
                    for a, b in rect(2*wide, outer-inner, min(.09, wide*.8))]
            rings.append(ring[::-side])
        body.skin(rings, [lapped]*3+[edge]*2)
        tip = rings[-1]
        body.face(tip, [(tip[1]-tip[0]).cross(tip[2]-tip[1]).normalized()]*8, edge)


def build(f, name):
    travel = 1-stroke(f)
    hit = flash(f)
    camera(7.32+2.64*travel, (.23, -.69, 1), roll=-19)
    area((-2.34, 3.1, 6), (1, 6), 155, electric, roll=-46)
    area((.52, 2, 5), (.86, 5), 170, violet, roll=43)
    hub = group(angles=(0, 0, 45))
    centre(hub, hit)
    for i, tool in enumerate((hammer, jaw, ring, cutter)):
        axis = group(parent=hub, angles=(0, 0, i*90))
        with Billet(group((travel*1.38, 0, 0), axis)) as body:
            collar(body, glow(electric if i in (1, 2) else violet, .42+hit*8))
            tool(body)
