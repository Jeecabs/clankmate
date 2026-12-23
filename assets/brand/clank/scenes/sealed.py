from studio import *


def cable(parent, f):
    eject = 1-(1-ease((f-3)/10))**2
    fall = max(0, (f-9)/13)**2
    if fall > 1.15:
        return
    plug = group((0, -5.9*fall, 1.48*eject+.23*fall), parent, (fall*35, 0, 0))
    live = 1-ease((f-5)/4)
    with Billet(plug) as body:
        ferrule(body, glow(electric, live*2.5, 10))
    y, z = 0, 1.14
    for i in range(35):
        angle = .92*ease(i/15)-1.41*ease((i-14)/18)
        pulse = (.68+.32*cos(i*.64-f*1.48))**3
        with Billet(plug, (0, y, z), (math.degrees(angle), 0, 0)) as body:
            light = glow(electric, 3*live*pulse, 10)
            body.mill(disc(.345, 20), (.05, -.11), (.05, -.06, light), (.04, -.06, black), (0, -.02, edge), (0, .03, steel),
                      (.035, .065, alloy), (.05, .065, black), (.05, .11, light), round=True)
            body.cap(disc(.295, 20), .11, black)
        y -= sin(angle)*.182
        z += cos(angle)*.182


def ferrule(body, light):
    nose, bore = disc(.37, 24), disc(.2, 24)
    body.mill(nose, (.05, -.427), (0, -.377, edge), (0, -.2, alloy), (.04, -.16, edge), (.04, -.09, black), (0, -.05, edge),
              (0, .13, steel), round=True)
    end = raised(.427, BACK)
    body.cap(inset(nose, .05), 0, edge, end, [bore])
    body.relief(bore, (.02, -.02, edge), (.02, -.3, graphite), top=black, frame=end, round=True)
    body.mill(disc(.61, 24), (.25, .13), (.04, .13, steel), (0, .17, edge), (0, .22, alloy), (.03, .25, edge), (.09, .25, steel),
              (.09, .345, light), (.17, .345, black), round=True)
    body.nut(.576, .345, .88)
    body.mill(disc(.576, 8, OCTAGON), (.07, .88), (.14, .88, steel))
    body.mill(disc(.44, 24), (0, .88), (0, .93, graphite), (-.04, .97, edge), (-.04, 1.04, alloy), (.03, 1.11, edge),
              (.15, 1.11, black), round=True)


def armour(body, frame, wall, vented):
    """A plate let into a side of the body: a dark channel, a cut edge and a calm middle."""
    w, h = 2*wall[1][0], 2*wall[2][1]
    plate = rect(w-.3, h-.34, .3)
    body.cap(wall, 0, steel, frame, [plate])
    body.mill(plate, (0, 0), (.02, -.02, edge), (.02, -.08, graphite), (.07, -.08, black), (.07, 0, graphite),
              (.23, .07, lapped), frame=frame)
    top = raised(.07, frame)
    holes = body.slots(5, .2, .62, top) if vented else [body.rail(0, .96, top)]
    body.cap(inset(plate, .23), 0, alloy, top, holes)


def safe(body, hit):
    octagon = rect(4.56, 4.56, 1.28)
    gap, ring = glow(violet, .81+hit*3, 9), glow(electric, 1.48+hit*5)
    walls = body.mill(
        octagon, (.12, -1.542), (0, -1.42, lapped), (0, -1.27, alloy), (.05, -1.22, edge), (.09, -1.22, graphite),
        (.09, .8, steel), (.12, .8, black), (.12, .97, gap), (.05, .97, black), (0, 1.02, edge), (0, 1.27, alloy),
        (.13, 1.4, lapped), leave=[(4, side) for side in range(8)])
    for side, (frame, wall) in enumerate(walls):
        if side == 2:
            # The port's block covers this one.
            body.cap(wall, 0, steel, frame)
        else:
            armour(body, frame, wall, vented=side % 2)
    # The frame, the gap around the door, the door's rim and the light behind the dial.
    opening = disc(1.8, 48)
    corners = [body.screw(*polar(2.057, 45*i+22.5), .1, raised(1.4)) for i in range(8)]
    body.cap(inset(octagon, .13), 1.4, alloy, holes=[opening, *corners])
    body.mill(opening, (0, 1.4), (.04, 1.36, edge), (.04, 1.24, black), (.1, 1.24, black), (.1, 1.37, steel), (.15, 1.42, edge),
              (.3, 1.42, alloy), (.33, 1.39, edge), (.33, 1.34, graphite), (.41, 1.34, black), (.41, 1.48, ring),
              (.5, 1.48, ring), (.5, 1.4, black), round=True)
    body.cap(inset(opening, .5), 1.4, black)
    # Seven bolts reach from the door into the frame. The hinge takes the eighth place.
    for i in range(-3, 4):
        frame = Matrix.Rotation(i*pi/4, 4, 'Z')
        for at, long, wide, low, high, finish in ((1.68, .42, .24, 1.41, 1.5, edge), (1.965, .28, .5, 1.4, 1.54, alloy)):
            block = shift(rect(long, wide, .04), at, 0)
            body.relief(block, (0, high-low-.035, finish), (.035, high-low, edge), top=finish, frame=raised(low, frame))
    hinge(body)
    rear = raised(1.542, BACK)
    pocket = inset(octagon, .42)
    boss = disc(.56, 8, OCTAGON)
    body.cap(inset(octagon, .12), 0, alloy, rear, [pocket, *(body.screw(*polar(2.13, 45*i+22.5), .09, rear) for i in range(8))])
    ribs = [[tuple((Matrix.Rotation(i*pi/4, 4, 'Z') @ Vector((*p, 0))).xy) for p in shift(rect(1.2, .16, .02), 1.1, 0)]
            for i in range(8)]
    body.relief(pocket, (.05, -.05, edge), (.05, -.17, graphite), top=steel, frame=rear, holes=[boss, *ribs])
    floor = raised(-.17, rear)
    for rib in ribs:
        body.relief(rib, (0, .08, steel), (.04, .12, edge), top=alloy, frame=floor)
    drain = body.relief(disc(.24, 8, OCTAGON), (.03, -.03, edge), (.03, -.16, graphite), top=black, frame=raised(.19, floor))
    body.mill(boss, (0, 0), (0, .12, steel), (.07, .19, edge), frame=floor)
    body.cap(inset(boss, .07), .19, alloy, floor, [drain])


def hinge(body):
    """Three knuckles on one pin, on the side the door swings from."""
    for low, high in ((-.8, -.29), (-.25, .25), (.29, .8)):
        frame = Matrix.Translation((-2.0, 0, 1.45)) @ UP
        barrel = disc(.17, 16)
        body.mill(barrel, (.035, low), (0, low+.035, edge), (0, high-.035, alloy), (.035, high, edge), frame=frame, round=True)
        body.cap(inset(barrel, .035), high, steel, frame)
        body.cap(inset(barrel, .035), -low, steel, Matrix.Translation((-2.0, 0, 1.45)) @ DOWN)
        middle, long = (low+high)/2, high-low-.06
        # The middle knuckle carries the door and the outer two hold on to the frame.
        at, wide = (-1.7, .56) if low < 0 < high else (-2.08, .2)
        strap = shift(rect(wide, long, .05), at, middle)
        base = raised(1.4)
        body.mill(strap, (0, 0), (0, .05, steel), (.03, .08, edge), frame=base)
        holes = [body.screw(-1.6, 0, .08, raised(.08, base))] if low < 0 < high else []
        body.cap(inset(strap, .03), .08, alloy, base, holes)


def socket(body):
    """The block on the side of the safe that takes the cable, with a rail either side for the shutter."""
    block = shift(rect(1.98, 3.06, .26), 0, .52)
    bore = disc(.52, 24)
    track = shift(rect(.6, 1.06, .14), 0, 1.36)
    body.mill(block, (0, -.68), (0, -.03, steel), (.08, .05, lapped))
    body.cap(inset(block, .08), .05, alloy, holes=[disc(.687, 8, OCTAGON), track])
    body.mill(disc(.687, 8, OCTAGON), (0, .05), (0, .08, steel), (.045, .125, edge))
    body.cap(inset(disc(.687, 8, OCTAGON), .045), .125, edge, holes=[bore])
    pin = disc(.13, 12)
    body.relief(bore, (.04, -.04, edge), (.04, -.2, graphite), (.12, -.2, steel), (.12, -.5, black), top=black,
                frame=raised(.125), holes=[pin], round=True)
    body.relief(pin, (0, .3, steel), (.04, .34, edge), top=edge, frame=raised(-.375), round=True)
    for i in range(6):
        body.relief(shift(disc(.045, 6), *polar(.28, i*60)), (0, .16, edge), top=edge, frame=raised(-.375))
    # The spring that throws the shutter down.
    body.mill(track, (0, .05), (.03, .02, edge), (.03, -.09, graphite))
    coil = [(-.5, -.09, black)]
    for i in range(6):
        t = (i-2.5)*.165
        coil += [(t-.06, -.09, black), (t-.025, .03, steel), (t+.025, .03, edge), (t+.06, -.09, steel)]
    body.rack([*coil, (.5, -.09, black)], -.2, .2, Matrix.Translation((0, 1.36, 0)) @ QUARTER)
    for sign in (-1, 1):
        # Drawn from the end: an upright and a lip that the shutter slides behind.
        end = [(.985, -.05), (.985, .36), (.925, .42), (.7, .42), (.7, .35), (.81, .35), (.81, -.05)]
        rail = [(x*sign, -z) for x, z in end][::-sign]
        lit = [edge if abs(b[1]-a[1]) > .05 and abs(b[0]-a[0]) > .05 else alloy for a, b in zip(rail, rail[1:]+rail[:1])]
        body.mill(rail, (0, -.94), (0, 1.98, lit), frame=UP)
        body.cap(rail, 1.98, alloy, UP)
        body.cap([(x, -y) for x, y in reversed(rail)], .94, alloy, DOWN)
    stop = shift(rect(1.6, .13, .03), 0, -.86)
    body.relief(stop, (0, .22, steel), (.03, .25, edge), top=alloy, frame=raised(.04))


def door(body, light):
    plate = rect(1.56, 1.547, .2)
    body.mill(plate, (.03, -.085), (0, -.055, steel), (0, .035, alloy), (.05, .085, lapped))
    back = raised(.085, BACK)
    body.cap(inset(plate, .03), 0, steel, back, [body.relief(rect(1.2, 1.1, .12), (.03, -.03, edge), top=graphite, frame=back)])
    front = raised(.085)
    window, strip = shift(rect(1.16, 1.0, .1), 0, .1), shift(rect(.93, .1, .03), 0, -.61)
    body.mill(window, (0, 0), (.025, -.025, edge), (.025, -.11, graphite), frame=front)
    slats = [(-.475, -.11, black)]
    for i in range(5):
        t = (i-2)*.188
        slats += [(t-.085, -.11, black), (t+.045, -.015, alloy), (t+.075, -.015, edge), (t+.09, -.11, steel)]
    body.rack([*slats, (.475, -.11, black)], -.555, .555, raised(.085) @ Matrix.Translation((0, .1, 0)) @ QUARTER)
    body.relief(strip, (.02, -.02, edge), top=light, frame=front)
    body.cap(inset(plate, .05), 0, alloy, front, [window, strip])


def dial(body):
    """A knurled rim, four ridged spokes and a stepped boss, turning on the bearing at the back."""
    teeth = 36
    knurl = [polar(r, (k+at)*360/teeth) for k in range(teeth) for at, r in ((0, 1.235), (.4, 1.235), (.56, 1.165), (.84, 1.165))]
    body.mill(knurl, (.04, -.073), (0, -.03, edge), (0, .15, alloy), (.05, .2, edge))
    dish = disc(1.06, 32)
    body.cap(inset(knurl, .05), .2, alloy, holes=[dish])
    body.mill(dish, (0, .2), (.04, .16, edge), (.04, .1, graphite), (.36, -.01, lapped), round=True)
    body.cap(inset(dish, .36), -.01, steel)
    for i in range(4):
        # Each spoke is a bar with its two long edges cut back to a ridge.
        frame = Matrix.Rotation((90*i+45)*pi/180, 4, 'Z')
        bar = [(.3, -.17), (1.04, -.13), (1.04, .13), (.3, .17)]
        body.mill(bar, (0, -.02), (0, .13, steel), ([.09, .05, .09, 0], .27, lapped), frame=frame)
        body.cap(inset(bar, [.09, .05, .09, 0]), .27, edge, frame)
    boss = disc(.53, 8, OCTAGON)
    body.mill(boss, (0, -.01), (0, .27, steel), (.05, .32, edge), (.1, .32, alloy), (.12, .3, edge), (.12, .25, graphite),
              (.16, .25, black), (.16, .32, graphite), (.29, .387, lapped))
    drive = disc(.14, 6)
    body.cap(inset(boss, .29), .387, edge, holes=[drive])
    body.relief(drive, (0, -.12, black), top=black, frame=raised(.387))
    rear = raised(.073, BACK)
    race = disc(.86, 32)
    body.cap(inset(mirror(knurl), .04), 0, steel, rear, [race])
    body.mill(race, (0, 0), (.03, -.03, edge), (.03, -.09, graphite), (.16, -.09, black), (.16, -.02, graphite), (.19, .01, edge),
              (.34, .01, alloy), (.36, -.01, edge), (.36, -.09, graphite), frame=rear, round=True)
    hub = body.relief(disc(.2, 8, OCTAGON), (0, .07, steel), (.03, .1, edge), top=edge, frame=raised(-.09, rear))
    body.cap(inset(race, .36), -.09, steel, rear, [hub])


def build(f, name):
    hit = flash(f)
    gap = 1-stroke(f, 12)
    pan = 1-ease((f-8)/18)
    camera(8.39+2.06*pan, (.84, .43, 1), target=(.06+1.82*pan, -.19*(1-pan), 0), roll=-117)
    area((-3.14, -1.12, 5), (.96, 6), 216, electric, roll=-35)
    area((-1.23, -2.28, 5), (.67, 6), 104, violet, roll=-32)
    area((5, -1.45, -1), (.75, 6), 136, violet, roll=34)
    with Billet() as body:
        safe(body, hit)
    with Billet(group((0, 0, 1.51), angles=(0, 0, gap*45))) as body:
        dial(body)
    port = group((2.28, -.48, -.185), angles=(0, 90, 0))
    with Billet(port) as body:
        socket(body)
    with Billet(group((0, 1.392*gap, .223), port)) as body:
        door(body, glow(violet, .32+hit*6, 14))
    cable(port, f)
