from studio import *

# A tab's outline from the front, standing on its first side, and where the bolt goes through it.
TAB = [(-.962, 0), (.962, 0), (.825, .19), (.756, .715), (.57, .915), (-.57, .915), (-.756, .715), (-.825, .19)]
PIN = .11, .338
ROW = [(i-1.5)*1.935 for i in range(4)]
CHEVRON = [(-.2, -.18), (0, -.18), (.18, 0), (0, .18), (-.2, .18), (-.02, 0)]
CROSS = [((x-y)*.7071, (x+y)*.7071) for x, y in
         [(.05, -.18), (.05, -.05), (.18, -.05), (.18, .05), (.05, .05), (.05, .18),
          (-.05, .18), (-.05, .05), (-.18, .05), (-.18, -.05), (-.05, -.05), (-.05, -.18)]]
ARROW = [(-.38, .75), (-.38, -.46), (-.085, -.213), (.162, -.724), (.396, -.61), (.15, -.102), (.55, -.102)]


def standing(amount, foot=0):
    """Inset every side of a tab, with its own amount for the one it stands on."""
    return [foot, *[amount]*7]


def thread(body, low, high, root, crest, pitch, turns, n=14):
    """A shank with a ridge wound around it, from the bottom up. The ridge runs out over half a turn at each end."""
    def at(radius, step, z):
        return Vector((*polar(radius, step*360/n), z))

    ridge = [(0, 0), (1, .3), (1, .52), (0, .82), (0, 1)]
    for step in range(n*turns):
        (near, tall), (far, taller) = ((low+pitch*i/n, (crest-root)*min(1, 2*i/n, 2*(n*turns-i)/n)) for i in (step, step+1))
        for (r, u), (s, v), finish in zip(ridge, ridge[1:], (steel, edge, steel, graphite)):
            a, b = (Vector((*polar((v-u)*pitch, i*360/n), (r-s)*h)) for i, h in ((step, tall), (step+1, taller)))
            body.face([at(root+r*tall, step, near+u*pitch), at(root+r*taller, step+1, far+u*pitch),
                       at(root+s*taller, step+1, far+v*pitch), at(root+s*tall, step, near+v*pitch)], [a, b, b, a], finish)
    # The plain shank left under the first turn and over the last.
    for step in range(n):
        near, far = pitch*step/n, pitch*(step+1)/n
        a, b = at(1, step, 0), at(1, step+1, 0)
        for bottom, top in ((lambda z: low, lambda z: low+z), (lambda z: low+pitch*turns+z, lambda z: high)):
            body.face([at(root, step, bottom(near)), at(root, step+1, bottom(far)), at(root, step+1, top(far)), at(root, step, top(near))],
                      [a, b, b, a], steel)


def bolt(body, light):
    shank, flange = disc(.16, 14), disc(.501, 28)
    body.mill(shank, (.06, -1.32), (0, -1.26, edge), round=True)
    body.cap(inset(shank, .06), 1.32, steel, BACK)
    thread(body, -1.26, 0, .16, .224, .19, 5)
    body.mill(flange, (.34, 0), (.03, 0, steel), (.03, .025, black), (0, .025, light), (0, .075, light), (.025, .1, light),
              (.14, .1, light), round=True)
    # The crown is turned round, so it cuts deeper into the corners of the hexagon than into its flats.
    hexagon = [polar(.442 if i % 2 == 0 else .442*cos(pi/6), i*30) for i in range(12)]
    crown, drive = disc(.335, 12), disc(.19, 6)
    body.skin([[Vector((*p, .1)) for p in hexagon], [Vector((*p, .29+i % 2*.085)) for i, p in enumerate(hexagon)],
               [Vector((*p, .42)) for p in crown], [Vector((*p, .44)) for p in inset(crown, .02)]], [alloy, lapped, edge])
    body.cap(inset(crown, .02), .44, edge, holes=[drive])
    body.relief(drive, (.02, -.02, edge), (.02, -.2, graphite), top=black, frame=raised(.44))


def open_tab(body, plate, foot):
    sides = body.mill(TAB, (.07, -.395), (0, -.325, edge), (0, .385, alloy), (standing(.05), .435, edge),
                      leave=[(1, side) for side in (0, 2, 4, 6)])
    # A recess in the foot, a guide down either side and a grip along the top.
    for (frame, side), recess in zip(sides, (rect(1.4, .4, .12), rect(.42, .16, .05), None, rect(.42, .16, .05)), strict=True):
        cuts = [body.relief(recess, (.025, -.025, edge), (.025, -.08, graphite), top=black, frame=frame)] if recess else (
            body.slots(4, .2, .46, frame, width=.1, depth=.08))
        body.cap(side, 0, alloy, frame, cuts)
    lit, strip = inset(TAB, standing(.065, .125)), shift(rect(1.62, .085, .02), 0, .055)
    boss, hole = shift(disc(.39, 8, OCTAGON), *PIN), shift(disc(.255, 16), *PIN)
    body.cap(inset(TAB, standing(.05)), .435, black, holes=[lit, strip, boss])
    body.relief(strip, (0, .036, foot), top=foot, frame=raised(.435))
    # The boss hangs over the foot of the plate, so that edge comes in two pieces.
    for frame, side in body.mill(lit, (0, .435), (0, .46, plate), (.015, .475, plate), leave=[(0, 0), (1, 0)]):
        body.cap(side, 0, plate, frame, [shift(rect(.6, 1), PIN[0], 0)])
    body.cap(inset(lit, .015), .475, plate, holes=[boss])
    body.mill(boss, (0, .435), (0, .5, steel), (.03, .53, edge))
    body.cap(inset(boss, .03), .53, edge, holes=[hole])
    body.mill(hole, (0, .53), (.025, .505, edge), (.025, -.37, graphite), (0, -.395, edge), round=True)
    body.cap(mirror(inset(TAB, .07)), .395, steel, BACK, [mirror(hole)])


def closed_tab(body, x, light):
    frame = Matrix.Translation((x, 1.73, 0))
    (top, side), = body.mill(TAB, (.06, -.37), (0, -.31, edge), (0, .33, steel), (standing(.09), .42, alloy),
                             frame=frame, leave=[(1, 4)])
    body.cap(side, 0, steel, top, body.slots(4, .2, .4, top, width=.1, depth=.08))
    front, floor = raised(.42, frame), raised(.36, frame)
    label = body.relief(shift(rect(.72, .11, .03), -.2, .43), (0, .03, steel), (.02, .05, steel), top=steel, frame=floor)
    cross = body.relief(shift(CROSS, .42, .43), (0, .05, light), top=light, frame=floor)
    well = body.relief(inset(TAB, standing(.17, .11)), (.025, -.025, steel), (.025, -.06, graphite), top=graphite, frame=front,
                       holes=[label, cross])
    body.cap(inset(TAB, standing(.09)), 0, steel, front, [well])
    rear = raised(.37, frame @ BACK)
    body.cap(mirror(inset(TAB, .06)), 0, steel, rear, [body.screw(0, .42, .1, rear)])


def bracket(body, rear):
    """The plate behind the open tab, tapped to take its bolt."""
    x = -ROW[2]-PIN[0]
    plate, hole = shift(rect(1.04, 1.094, .178), x, 1.962), shift(disc(.27, 16), x, 1.73+PIN[1])
    body.mill(plate, (0, -.01), (0, .03, steel), (.032, .062, edge), frame=rear)
    screws = [body.screw(x+side*.33, 1.6, .09, raised(.062, rear)) for side in (-1, 1)]
    body.cap(inset(plate, .032), .062, steel, rear, [hole, *screws])
    upper = [(max(a, x-.52), max(b, 1.66)) for a, b in plate]
    body.mill(upper, (.03, -.255), (0, -.225, edge), (0, -.01, steel), frame=rear)
    body.cap(mirror(inset(upper, .03)), -.395, steel, holes=[mirror(hole)])
    body.mill(hole, (0, .062), (.03, .032, edge), (.03, -.225, graphite), (0, -.255, edge), frame=rear, round=True)
    return plate


def back(body, outline):
    """A cover let into the steel shell, with one field of vents cut to the same 45 degrees as everything else."""
    rear = raised(.65, BACK)
    y = -.365
    cover = shift(rect(7.1, 3.1, .5), 0, y)
    body.mill(cover, (0, 0), (.025, -.025, edge), (.025, -.08, graphite), (.09, -.08, black), (.09, 0, graphite),
              (.31, .062, lapped), frame=rear)
    top = raised(.062, rear)
    vents = [slot for i in range(-9, 10)
             for slot in body.slots(1, 0, min(1.4, .32+.54*(9-abs(i))), top, width=.13, at=(i*.27, y))]
    body.cap(inset(cover, .31), 0, alloy, top, vents)
    corners = [body.screw(x, y+z, .1, rear) for x in (-3.56, 3.56) for z in (-1.57, 1.57)]
    body.cap(inset(mirror(outline), .1), 0, steel, rear, [cover, bracket(body, rear), *corners])


def housing(body, reveal, rim):
    outline = shift(rect(8, 4.27, .294), 0, -.365)
    # The tabs stand right behind the top edge, so its chamfer is a narrow one.
    front = [.05 if side == 4 else .14 for side in range(8)]
    bottom, right, left = body.mill(
        outline, (.1, -.65), (0, -.55, lapped), (0, -.46, steel), (.03, -.43, edge), (.06, -.43, graphite),
        (.06, -.32, reveal), (.03, -.32, graphite), (0, -.29, edge), (0, .3, alloy), (front, .44, alloy),
        leave=[(7, side) for side in (0, 2, 6)])
    for frame, side in (right, left):
        body.cap(side, 0, alloy, frame, body.slots(9, .3, .36, frame))
    frame, side = bottom
    body.cap(side, 0, alloy, frame, [body.rail(x, 1.96, frame) for x in (-2.2, 2.2)])
    opening = shift(rect(7.44, 3.12, .44), 0, -.65)
    address = shift(rect(6.14, .46, .19), .55, 1.3)
    face = raised(.44)
    keys = [body.relief(shift(arrow, x, 1.3), (.02, -.02, edge), (.02, -.09, graphite), top=black, frame=face)
            for x, arrow in ((-3.4, mirror(CHEVRON)), (-2.9, CHEVRON))]
    label = body.relief(shift(rect(1.8, .09, .03), -1.36, 1.3), (0, .04, steel), top=steel, frame=raised(-.09, face))
    body.relief(address, (.02, .025, edge), (.09, .025, edge), (.11, .005, edge), (.11, -.09, graphite), top=black, frame=face,
                holes=[label])
    screws = [body.screw(sx*3.63, -.65+sy*1.47, .09, face) for sx in (-1, 1) for sy in (-1, 1)]
    body.cap(inset(outline, front), 0, alloy, face, [opening, *keys, address, *screws])
    body.mill(opening, (0, .44), (.03, .41, edge), (.115, .335, lapped), (.115, .3, black), (.2, .3, rim), (.2, .27, black),
              (.26, .27, black), (.26, .22, black))
    back(body, outline)
    return inset(opening, .25)


def glass(outline, near, far):
    """The page. Cycles fades it from corner to corner here, and the live page does the same in its shader."""
    lit = glow(electric, 2.21, 5)
    tree = lit.node_tree
    coords = tree.nodes.new("ShaderNodeTexCoord")
    distance = tree.nodes.new("ShaderNodeVectorMath")
    distance.operation = 'DISTANCE'
    distance.inputs[1].default_value = (.635, 1.16, 1)
    tree.links.new(coords.outputs['Generated'], distance.inputs[0])
    fade = tree.nodes.new("ShaderNodeMapRange")
    fade.interpolation_type = 'SMOOTHSTEP'
    fade.inputs["To Min"].default_value = near
    fade.inputs["To Max"].default_value = far
    tree.links.new(distance.outputs["Value"], fade.inputs["Value"])
    tree.links.new(fade.outputs[0], tree.nodes.get("Principled BSDF").inputs["Emission Strength"])
    with Billet() as body:
        body.mill(outline, (0, .121), (0, .231, lit))
        body.cap(outline, .231, lit)


def build(f, name):
    hit = flash(f)
    level = ease((f-22)/5)
    pan = 1-ease((f-4)/22)
    camera(9.45+2.41*pan, (.48, -.62, 1), target=(.255, .926*pan, 0), roll=-44)
    area((-2.64, 4.33, 5), (1.38, 5), 115, electric, roll=-22)
    area((-1.27, 4.33, 5), (.41, 5), 73, electric, roll=-22)
    area((1.27, 4.7, 4), (.74, 5), 139, violet, roll=31)
    area((-1.41, 4.22, 6), (.83, 4), 83, electric, target=(1, 2, 2), roll=-42)
    if hit > .001:
        area((1, 1.825, .89), (1.83, .08), 12*hit, electric, target=(1, 1.825, 0))
    with Billet() as body:
        page = housing(body, glow(violet, 1.53+hit*4, 1), glow(electric, .062+level+5*hit, 6))
        cross = glow(violet, 1.55, 14)
        for x in (*ROW[:2], ROW[3]):
            closed_tab(body, x, cross)
    glass(page, 2.21*level+hit, .048*level)
    pointer = ease((f-24)/4)
    if pointer:
        light = glow(electric, 2.89*pointer, 8)
        with Billet(at=(.05, -.66, .248)) as body:
            body.mill(ARROW, (0, -.0125), (0, .0125, light), (.03, .04, light))
            body.cap(inset(ARROW, .03), .04, light)
            body.cap(mirror(ARROW), .0125, light, BACK)
        body.obj.scale = (.84, .84, 1)
    tab = group((ROW[2], 1.73+.72*(1-ease((f-1)/13)), 0))
    with Billet(tab) as body:
        open_tab(body, glow(electric, 2.56+hit*4, 7), glow(electric, 2.2+hit*16))
    lift = (2.13+.42*(1-ease(f/13)))*(1-stroke(f, 11))
    with Billet(group((*PIN, .54+lift), tab, (0, 0, lift*108+12))) as body:
        bolt(body, glow(electric, .22+2.6*ease((f-21)/2)))
