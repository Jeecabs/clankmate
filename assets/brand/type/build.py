"""Build Clankmate Display from the brand drawing and companion outlines."""

from collections import defaultdict
from pathlib import Path
from unicodedata import normalize
from xml.etree import ElementTree

from fontTools import agl
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.recordingPen import RecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.svgLib.path import parse_path

HERE = Path(__file__).resolve().parent
WEB = HERE.parents[2] / "site" / "fonts"
BASELINE = 76
SCALE = 10


def units(value):
    return round(SCALE * value)


def name(char):
    if char.startswith("."):
        return char
    return agl.UV2AGL.get(ord(char), f"uni{ord(char):04X}")


def box(x, y, w, h, cut=0):
    r, b = x + w, y + h
    if not cut:
        return f"M{x} {y}H{r}V{b}H{x}Z"
    return (f"M{x+cut} {y}H{r-cut}L{r} {y+cut}V{b-cut}L{r-cut} {b}"
            f"H{x+cut}L{x} {b-cut}V{y+cut}Z")


def contours(path):
    pen = RecordingPen()
    parse_path(path, pen)
    points = []
    for op, args in pen.value:
        if op in ("moveTo", "lineTo"):
            points.append(args[0])
        elif op == "closePath":
            if points[-1] == points[0]:
                points.pop()
            yield points
            points = []
        else:
            raise ValueError(f"Expected closed straight contours, found {op}")
    assert not points


def edges(points):
    return zip(points, points[1:] + points[:1])


def inside(point, polygon):
    x, y = point
    return sum((ay > y) != (by > y) and x < ax + (y-ay)*(bx-ax)/(by-ay)
               for (ax, ay), (bx, by) in edges(polygon)) % 2


glyphs = {}
metrics = {}
cmap = {}


def register(char, glyph, advance, left):
    key = name(char)
    assert key not in glyphs, char
    glyphs[key] = glyph
    metrics[key] = advance, left
    if len(char) == 1:
        cmap[ord(char)] = key


def draw(char, left, right, path, *, mirror=False, flip=False, width=None):
    # Keep the SVG's downward y axis until the final conversion to font units.
    shapes = list(contours(path))
    xs = [x for points in shapes for x, _ in points] or [0]
    span = max(xs) - min(xs)
    if width is not None:
        left = right = (width - span) / 2
    pen = TTGlyphPen(None)
    for shape in shapes:
        hole = sum(inside(shape[0], other) for other in shapes if other is not shape) % 2
        points = [(units(left + (max(xs)-x if mirror else x-min(xs))),
                   units(y-20 if flip else BASELINE-y)) for x, y in shape]
        area = sum(x*v - y*u for (x, y), (u, v) in edges(points))
        assert area and len(points) == len(set(points)), char
        if (area > 0) != hole:
            points.reverse()
        pen.moveTo(points[0])
        for point in points[1:]:
            pen.lineTo(point)
        pen.closePath()
    register(char, pen.glyph(), units(span + left + right), units(left))


draw(".notdef", 4, 4, box(0, 0, 48, 76, 10) + box(8, 8, 32, 60, 6))
draw(" ", 0, 23, "")
cmap[0xA0] = "space"

# Use the master directly. The two instances of a share a single glyph.
bearings = {"C": (3.5, 3), "l": (4, 3), "a": (4, 3), "n": (3, 3),
            "k": (4, 2), "m": (4, 3), "t": (2, 3), "e": (3, 3.5)}
paths = ElementTree.parse(HERE.parent / "electric/wordmark.svg").findall(".//{*}path")
wordmark = "Clankmate"
origin = -bearings["C"][0]
for char, node in zip(wordmark, paths, strict=True):
    position = origin + bearings[char][0]
    assert node.attrib["transform"] == f"translate({position:g} 0)", f"Check spacing before {char}"
    if name(char) not in glyphs:
        draw(char, *bearings[char], node.attrib["d"])
    origin += metrics[name(char)][0] / SCALE

# Lower case. The stem-side notch and the inner shoulder move together.
def bowl(top=0, foot="L11 76H0"):
    return (f"M0 {top}H15V24L20 20H42L54 32V64L42 76H21L15 71{foot}Z"
            "M15 40L22 34H34L39 39V57L34 62H22L15 56Z")


draw("b", 4, 3.5, bowl())
draw("d", 3.5, 4, bowl(), mirror=True)
lower_bowl = bowl(top=2)
draw("p", 3.5, 3.5, lower_bowl, flip=True)
draw("q", 3.5, 3.5, lower_bowl, flip=True, mirror=True)
draw("c", 3.5, 3, "M12 20H42L52 30V40H38V37L35 34H20L15 39V57L20 62H35L38 59V56H52V66L42 76H12L0 64V32Z")
draw("f", 1.5, 1, "M10 76V33H0V20H10V11L21 0H42V13H29L25 17V20H40V33H25V76Z")
draw("g", 3.5, 4, "M12 20H33L39 25L43 20H54V82L42 94H11L1 84V77H15L19 81H34L39 76V67L34 71H12L0 59V32Z"
                  "M15 39V53L20 58H32L39 52V40L32 34H20Z")
draw("h", 4, 4, "M0 0H15V25L21 20H41L54 33V76H39V40L33 34H23L15 41V76H0Z")
dot = box(0, 0, 15, 14, 2)
draw("i", 4, 4, dot + box(0, 20, 15, 56))
draw("ı", 4, 4, box(0, 20, 15, 56))
hook = "M8 20H23V84L13 94H0V81H5L8 78Z"
draw("j", -3, 4, box(8, 0, 15, 14, 2) + hook)
draw("ȷ", -3, 4, hook)
draw("o", 3.5, 3.5, box(0, 20, 55, 56, 12) + box(15, 34, 25, 28, 5))
draw("r", 4, 1.5, "M0 20H11L15 26L22 20H37V35H24L15 43V76H0Z")
draw("s", 3, 3, "M11 20H41L51 30V37H37L33 33H17L14 36V38L16 40L42 43L52 53V65L41 76H11L1 66V59H15L19 63H35L38 60V58L36 56L10 53L0 43V31Z")
draw("u", 4, 3.5, "M0 20H15V56L21 62H31L39 55V20H54V76H42L38 71L32 76H13L0 63Z")
draw("v", 1, 1, "M0 20H16L28 60H30L42 20H58L39 76H19Z")
draw("w", 1, 1, "M0 20H15L23 57H24L34 20H49L59 57H60L68 20H83L69 76H51L41.5 43L32 76H14Z")
draw("x", 1, 1, "M0 20H17L28 37L39 20H56L37 47L57 76H40L28 58L16 76H-1L19 47Z")
draw("y", 1, 1, "M0 20H16L28 58H30L42 20H58L36 84L26 94H5V81H18L23 76L24 73H18Z")
draw("z", 2.5, 2.5, "M0 20H50V32L20 63H51V76H0V64L30 33H0Z")

# Capitals
draw("A", 1, 1, "M0 76L25 0H45L70 76H54L49 60H21L16 76ZM25 46H45L36 16H34Z")
draw("B", 4, 3.5, "M0 0H49L61 12V29L54 36L63 45V63L50 76H0ZM15 14V30H41L46 25V19L41 14ZM15 43V62H42L48 56V49L42 43Z")
draw("D", 4, 3.5, "M0 0H47L63 16V60L47 76H0ZM15 15V61H40L48 53V23L40 15Z")
draw("E", 4, 3, "M0 0H56V14H15V30H51V44H15V62H57V76H0Z")
draw("F", 4, 2, "M0 0H56V15H15V32H49V46H15V76H0Z")
draw("G", 3.5, 3.5, "M15 0H52L63 11V22H48V19L44 15H22L15 22V54L22 61H43L48 56V46H32V33H63V64L51 76H15L0 61V15Z")
draw("H", 4, 4, "M0 0H15V30H47V0H62V76H47V45H15V76H0Z")
draw("I", 3, 3, "M0 0H39V14H27V62H39V76H0V62H12V14H0Z")
draw("J", 2.5, 4, "M10 0H54V62L40 76H12L0 64V50H15V56L20 61H33L39 55V14H10Z")
draw("K", 4, 1, "M0 0H15V31H20L43 0H61L34 37L63 76H44L20 45H15V76H0Z")
draw("L", 4, 1.5, "M0 0H15V61H54V76H0Z")
draw("M", 4, 4, "M0 0H18L39 43L60 0H78V76H63V26L45 62H33L15 26V76H0Z")
draw("N", 4, 4, "M0 0H16L49 50V0H64V76H48L15 26V76H0Z")
cap_bowl = box(0, 0, 65, 76, 15) + box(15, 15, 35, 46, 7)
draw("O", 3.5, 3.5, cap_bowl)
draw("P", 4, 2.5, "M0 0H48L61 13V37L48 50H15V76H0ZM15 14V36H40L46 30V20L40 14Z")
draw("Q", 3.5, 2, "M15 0H50L65 15V61L57 69L68 82H50L45 76H15L0 61V15Z"
                  "M15 22V54L22 61H33L25 51L35 43L48 58L50 56V22L43 15H22Z")
draw("R", 4, 1.5, "M0 0H48L61 13V35L49 47H45L64 76H46L28 48H15V76H0ZM15 14V34H40L46 28V20L40 14Z")
draw("S", 3, 3, "M14 0H49L61 12V22H46V19L41 14H21L15 20V25L19 29L49 33L62 46V63L49 76H12L0 64V53H15V57L20 62H41L47 56V51L43 47L13 43L0 30V14Z")
draw("T", 1.5, 1.5, "M0 0H61V15H38V76H23V15H0Z")
draw("U", 4, 4, "M0 0H15V54L22 61H41L48 54V0H63V61L48 76H15L0 61Z")
draw("V", 1, 1, "M0 0H16L34 59H36L54 0H70L45 76H25Z")
draw("W", 1, 1, "M0 0H16L28 54H29L43 0H58L72 54H73L85 0H101L82 76H64L50.5 26L37 76H19Z")
draw("X", 1, 1, "M0 0H18L34 25L50 0H68L43 37L69 76H51L34 49L17 76H-1L25 37Z")
draw("Y", 1, 1, "M0 0H17L34.5 31L52 0H69L42 46V76H27V46Z")
draw("Z", 2.5, 2.5, "M0 0H60V13L20 62H61V76H-1V63L39 14H0Z")

# Figures
def figure(char, path):
    draw(char, 0, 0, path, width=64)


figure("0", box(0, 0, 57, 76, 14) + "M15 20L21 14H36L42 20V22L15 42ZM15 56V54L42 34V56L36 62H21Z")
figure("1", "M0 13L18 0H33V62H50V76H1V62H18V18L0 30Z")
figure("2", "M0 13L13 0H44L57 13V32L45 44L19 53L15 57V62H57V76H0V50L11 39L38 30L42 26V19L37 14H20L15 19V25H0Z")
figure("3", "M0 12L12 0H45L57 12V29L50 36L58 44V63L45 76H12L0 64V53H15V57L20 62H37L43 56V49L37 43H19V30H37L42 25V19L37 14H20L15 19V22H0Z")
figure("4", "M0 45L32 0H51V45H61V59H51V76H36V59H0ZM15 45H36V15Z")
figure("5", "M2 0H56V14H16L15 30L20 26H45L58 39V63L45 76H12L0 64V54H15V57L20 62H37L43 56V46L37 40H21L16 45H0Z")
figure("6", "M14 0H44L56 12V21H41V19L36 14H21L15 20V33L21 28H45L58 41V63L45 76H13L0 63V14ZM15 48V56L21 62H37L43 56V47L37 41H23Z")
figure("7", "M0 0H58V13L32 76H15L42 14H15V25H0Z")
figure("8", "M13 0H45L57 12V29L50 36L59 45V63L46 76H12L-1 63V45L8 36L1 29V12Z"
            "M21 14L16 19V25L21 30H37L42 25V19L37 14ZM20 43L14 49V56L20 62H38L44 56V49L38 43Z")
figure("9", "M13 0H45L58 13V62L44 76H14L2 64V55H17V57L22 62H37L43 56V43L37 48H13L0 35V13ZM15 20V29L21 35H35L43 28V20L37 14H21Z")

# Punctuation
period = box(0, 60, 16, 16, 3)
comma = "M0 60H16V75L8 88H0L5 76H0Z"
draw(".", 3.5, 3.5, period)
draw(",", 3.5, 3.5, comma)
draw(":", 4, 4, period + box(0, 24, 16, 16, 3))
draw(";", 4, 4, comma + box(0, 24, 16, 16, 3))
draw("!", 4, 4, period + "M0 0H16V30L14 52H2L0 30Z")
draw("?", 2, 3, "M0 13L13 0H43L56 13V30L46 40L35 45V52H20V38L37 29L41 25V20L35 14H21L15 20V25H0Z" + box(19.5, 60, 16, 16, 3))
draw("'", 3.5, 3.5, "M0 0H14L12 24H2Z")
draw('"', 3.5, 3.5, "M0 0H14L12 24H2ZM20 0H34L32 24H22Z")
draw("(", 4, 3, "M18 -5H32V7H25L15 17V64L25 74H32V86H18L0 68V13Z")
draw(")", 3, 4, "M18 -5H32V7H25L15 17V64L25 74H32V86H18L0 68V13Z", mirror=True)
draw("-", 4, 4, box(0, 40, 35, 13))
draw("&", 3, 2, "M13 0H43L55 12V25L46 34L36 39L48 51L55 38H70L58 61L73 76H53L48 71L42 76H13L0 63V46L13 35L4 25V9Z"
                  "M18 15V21L26 29L37 24L41 20V16L37 12H21ZM15 51V58L20 63H36L39 60L22 44Z")
draw("@", 3.5, 3.5, "M17 0H73L89 16V53L78 64H55L50 59L45 64H29L20 55V30L29 21H46L51 25L54 21H62V52H73L77 48V21L68 12H22L12 22V63L22 73H65V85H17L0 68V17Z"
                    "M32 36V49L36 53H45L50 48V37L45 32H36Z")
draw("#", 2, 2, "M0 45H11L14 31H3V19H16L20 0H32L28 19H41L45 0H57L53 19H64V31H51L48 45H59V57H46L42 76H30L34 57H21L17 76H5L9 57H0ZM23 45H36L39 31H26Z")
draw("%", 3, 3, box(0, 0, 32, 36, 8) + box(10, 10, 12, 16, 3)
     + "M9 76L53 0H66L22 76Z" + box(43, 40, 32, 36, 8) + box(53, 50, 12, 16, 3))
draw("£", 3, 3, "M0 62H5L10 57V45H1V33H10V13L23 0H48L60 12V24H46V19L41 14H30L25 19V33H46V45H25V56L20 62H60V76H0Z")

for char, x in (("‘", 1), ("“", 2)):
    draw(char, 3, 3, "".join(f"M{i} 12L{i+8} 0H{i+16}L{i+11} 12H{i+16}V28H{i}Z"
                             for i in range(0, x*21, 21)))
for char, x in (("’", 1), ("”", 2)):
    draw(char, 3, 3, "".join(f"M{i} 0H{i+16}V16L{i+8} 28H{i}L{i+5} 16H{i}Z"
                             for i in range(0, x*21, 21)))
for pair, shape in (
    ("[]", "M0 -5H30V7H14V74H30V86H0Z"),
    ("{}", "M21 -5H38V7H28L24 11V32L16 40L24 48V70L28 74H38V86H21L10 75V51L5 46H0V34H5L10 29V6Z"),
    ("/\\", "M0 84L34 -5H48L14 84Z"),
    ("<>", "M0 34L49 9V25L16 41L49 57V73L0 48Z"),
    ("«»", "M0 42L16 24H31L12 48L31 72H16L0 54ZM23 42L39 24H54L35 48L54 72H39L23 54Z"),
):
    for i, char in enumerate(pair):
        draw(char, 4, 4, shape, mirror=bool(i))
draw("|", 7, 7, box(0, -5, 13, 91))
draw("–", 4, 4, box(0, 40, 55, 13))
draw("\u2014", 4, 4, box(0, 40, 92, 13))
draw("_", 0, 0, box(0, 80, 58, 12))
draw("+", 4, 4, "M0 34H21V13H35V34H56V48H35V69H21V48H0Z")
draw("=", 4, 4, box(0, 23, 56, 13) + box(0, 46, 56, 13))
draw("*", 3, 3, "M17 0H28L27 14L40 9L44 19L30 23L39 34L30 41L22.5 29L15 41L6 34L15 23L1 19L5 9L18 14Z")
draw("$", 3, 3, "M23 -7H35V1H46L57 12V23H43V19L38 14H20L15 19V25L20 30H45L58 43V63L46 75H35V83H23V75H11L0 64V53H15V57L20 62H38L43 57V50L38 45H13L0 32V13L12 1H23Z")
draw("€", 2, 3, "M0 25H9V15L24 0H53L64 11V19H50L45 14H30L24 20V25H51L47 35H24V41H45L41 51H24V56L30 62H46L51 57H65V65L54 76H24L9 61V51H0V41H9V35H0Z")
draw("~", 4, 4, "M0 39L11 28H21L37 36H41L50 27L59 36L48 48H37L21 40H17L8 49Z")
draw("^", 3, 3, "M0 38L19 0H33L52 38H38L26 14L14 38Z")
draw("`", 4, 4, "M0 0H18L29 16H16Z")
draw("…", 3.5, 3.5, "".join(box(x, 60, 16, 16, 3) for x in (0, 23, 46)))
arrow = "M0 33H47L30 16L40 6L75 40L40 74L30 64L47 47H0Z"
draw("→", 4, 4, arrow)
draw("←", 4, 4, arrow, mirror=True)
draw("↗", 4, 4, "M0 62L42 20H17V6H66V55H52V30L10 72Z")
draw("×", 5, 5, "M0 23L10 13L28 31L46 13L56 23L38 41L56 59L46 69L28 51L10 69L0 59L18 41Z")
draw("°", 3, 3, box(0, 0, 36, 36, 9) + box(10, 10, 16, 16, 4))
draw("©", 4, 4, box(0, 0, 76, 76, 19) + box(8, 8, 60, 60, 15)
     + "M29 17H49L55 23V31H45V27L43 25H33L30 28V48L33 51H43L45 49V45H55V53L49 59H29L20 50V26Z")
draw("®", 3, 3, box(0, 0, 50, 50, 12) + box(5, 5, 40, 40, 10)
     + "M15 12H31L36 17V25L32 29L37 38H30L25 29H21V38H15ZM21 17V24H28L30 22V19L28 17Z")
draw("¡", 4, 4, box(0, 19, 16, 16, 3) + "M0 94H16V65L14 43H2L0 65Z")
draw("¿", 3, 2, "M0 65L10 55L21 50V43H36V57L19 66L15 70V75L21 81H35L41 75V70H56V81L43 94H13L0 81Z" + box(20.5, 19, 16, 16, 3))
draw("÷", 4, 4, box(0, 34, 56, 13) + box(21, 12, 14, 14, 2) + box(21, 55, 14, 14, 2))
draw("−", 4, 4, box(0, 34, 56, 13))

# Additional Latin letters
draw("ß", 4, 3, "M0 76V13L13 0H39L51 12V26L43 34L55 46V64L43 76H22V62H35L40 57V51L28 39V30L36 22V18L31 13H20L15 18V76Z")
draw("Æ", 1, 3, "M0 76L35 0H97V14H57V30H92V44H57V62H98V76H42V60H24L17 76ZM29 47H42V17Z")
draw("æ", 3.5, 3.5, "M12 20H42L46 24L51 20H79L91 32V53H53V59L58 64H74L79 59H91V65L80 76H50L45 71L39 76H10L0 66V51L10 41H38V36L35 33H16L12 37H1V31Z"
     "M18 53L14 57V61L18 65H32L38 60V53ZM57 33L53 37V42H77V37L73 33Z")
draw("Œ", 3.5, 3, "M15 0H106V14H65V30H101V44H65V62H107V76H15L0 61V15Z" + box(15, 15, 35, 46, 7))
draw("œ", 3.5, 3.5, "M12 20H41L47 26L53 20H81L93 32V53H55V59L60 64H76L81 59H93V65L82 76H53L47 70L41 76H12L0 64V32Z"
     "M59 33L55 37V42H79V37L75 33Z" + box(15, 34, 25, 28, 5))
draw("Ø", 3.5, 3.5, "M15 0H50L54 4L59 -2H71L61 11L65 15V61L50 76H15L11 72L6 78H-6L4 65L0 61V15Z"
     "M15 22V51L43 15H22ZM22 61H43L50 54V25Z")
draw("ø", 3.5, 3.5, "M12 20H43L46 23L51 17H62L52 29L55 32V64L43 76H12L9 73L4 79H-7L3 67L0 64V32Z"
     "M15 39V53L32 33H21ZM23 63H34L40 57V43Z")
draw("Ð", 2, 3.5, "M0 32H8V0H55L71 16V60L55 76H8V44H0ZM23 15V32H37V44H23V61H48L56 53V23L48 15Z")
draw("ð", 3.5, 3.5, "M11 4L20 -2L29 4L43 -2L47 6L37 10L55 28V64L43 76H12L0 64V35L12 23H32L36 27L25 15L12 21L8 13L18 9Z"
     "M15 41V57L20 62H35L40 57V42L34 36H20Z")
draw("Þ", 4, 3, "M0 0H15V13H45L58 26V50L45 63H15V76H0ZM15 27V49H37L43 43V33L37 27Z")
draw("þ", 4, 3.5, bowl(foot="V94H0"))

# Accents share outlines between cases. Offset each component to the centre
# of the ink, with separate anchors for the diagonal and asymmetric letters.
marks = {
    "acute": ("\u0301", "M0 14L10 0H28L13 14Z", "AaCcEeGgIiKkLlMmNnOoPpRrSsUuWwYyZz"),
    "grave": ("\u0300", "M0 0H18L28 14H15Z", "AaEeIiNnOoUuWwYy"),
    "circumflex": ("\u0302", "M0 14L12 0H28L40 14H27L20 8L13 14Z", "AaCcEeGgHhIiJjOoSsUuWwYyZz"),
    "dieresis": ("\u0308", box(0, 1, 13, 13, 2) + box(21, 1, 13, 13, 2), "AaEeIiOoUuWwXxYy"),
    "tilde": ("\u0303", "M0 7L7 0H15L25 5H28L33 0L40 7L33 14H25L15 9H12L7 14Z", "AaEeIiNnOoUuVvYy"),
    "ring": ("\u030A", box(0, -3, 21, 19, 5) + box(6, 2, 9, 9, 2), "AaUuwy"),
    "cedilla": ("\u0327", "M8 2H17L15 6H22L26 10V15L21 20H0V13H15V11H5Z", "CcGgKkLlNnRrSsTt"),
    "macron": ("\u0304", box(0, 4, 34, 10), "AaEeGgIiOoUuYy"),
}
narrow_marks = {
    "acute": "M0 14L9 0H24L11 14Z",
    "grave": "M0 0H15L24 14H13Z",
    "circumflex": "M0 14L8 0H20L28 14H18L14 8L10 14Z",
    "tilde": "M0 6L6 0H11L17 5H19L23 1L28 8L22 14H17L11 9H9L5 13Z",
    "dieresis": box(0, 2, 11, 12, 1) + box(16, 2, 11, 12, 1),
    "macron": box(0, 4, 25, 10),
}
draw(".commaBelow", 0, 0, "M0 2H14V11L7 20H0L4 12H0Z")
draw(".commaAbove", 0, 0, "M0 6L7 -2H14L10 5H14V14H0Z")
variants = defaultdict(list)
for label, (mark, outline, letters) in marks.items():
    draw("." + label, 0, 0, outline)
    if label in narrow_marks:
        draw("." + label + ".narrow", 0, 0, narrow_marks[label])
    for letter in letters:
        char = normalize("NFC", letter + mark)
        if len(char) != 1:
            continue
        base = name({"i": "ı", "j": "ȷ"}.get(letter, letter))
        component = "." + label
        offset = 0
        advance, left = metrics[base]
        glyphs[base].recalcBounds(glyphs)
        anchor = (glyphs[base].xMin + glyphs[base].xMax) // 2
        if letter in "ij":
            component += ".narrow"
            offset = units(5 if letter == "i" else 4)
            anchor = units(16.5)
            advance = units(33)
            y = 0
        elif char == "ģ":
            component = ".commaAbove"
            y = 0
        elif label == "cedilla":
            if letter in "GKkLlNnRr":
                component = ".commaBelow"
            anchor += units({"L": 4, "k": -9, "l": -2}.get(letter, 0))
            y = -units(BASELINE)
        else:
            anchor += units({"a": -1, "r": -5, "l": -4.5, "J": 7}.get(letter, 0))
            anchor += units({"acute": 4, "grave": -4}.get(label, 0))
            y = glyphs[base].yMax - units(56)
        x = anchor - metrics[component][0] // 2
        pen = TTGlyphPen(glyphs)
        pen.addComponent(base, (1, 0, 0, 1, offset, 0))
        pen.addComponent(component, (1, 0, 0, 1, x, y))
        register(char, pen.glyph(), advance, min(left + offset, x))
        variants[letter].append(char)

# Adjustments in drawing units. Keep the logo's eight gaps in the bearings.
pairs = [
    ("A", "CGOQ", -2), ("A", "T", -7), ("A", "U", -2), ("A", "V", -15),
    ("A", "W", -11), ("A", "Y", -11),
    ("A", "vwyt", -3), ("A", "’”'", -6), ("A", "oec", -1),
    ("B", "ATVWXY", -1.5), ("DGO", "ATVWXY", -2),
    ("DO", ".,", -2), ("F", "A", -5), ("F", ".,", -11),
    ("F", "aceodgqs", -3.5), ("F", "mnpru", -2),
    ("KX", "CGOQ", -2), ("KX", "acdegopqs", -1.5), ("KX", "vwy", -2),
    ("L", "CGOQ", -2), ("L", "T", -16), ("L", "VW", -10), ("L", "Y", -10),
    ("L", "vwy", -3), ("L", "’”'", -11),
    ("P", "A", -8), ("P", "aeo", -2.5), ("P", ".,", -16),
    ("R", "TY", -2.5), ("R", "VW", -1.5),
    ("T", "A", -7), ("T", "CGOQ", -2), ("T", "aceodgqs", -10),
    ("T", "mnpru", -8), ("T", "vwxyz", -4.5), ("T", ".,-", -10),
    ("U", "A", -1.5), ("V", "A", -15), ("W", "A", -11), ("VW", "CGOQ", -2),
    ("VW", "aceodgqs", -3), ("VW", "mnpu", -1), ("V", "r", -2), ("VW", ".,", -6),
    ("Y", "A", -11), ("Y", "CGOQ", -3), ("Y", "aceodgqs", -9),
    ("Y", "mnpru", -4), ("Y", "vwxz", -2), ("Y", ".,-", -12),
    ("Z", "O", -1), ("a", "vwxy", -1), ("bop", "vwyx", -1.5),
    ("f", ".,", -10), ("f", "aceodgq", -1.5), ("f", "bfhikl", 2),
    ("f", "’”'", 3), ("k", "ceodgq", -1.5), ("k", "a", -1),
    ("r", ".,", -14), ("r", "ceodgq", -2), ("r", "a", -1.5),
    ("r", "tvwy", 2), ("s", "tvwy", -0.5), ("t", "y", -1),
    ("t", "codgq", -1), ("vy", ".,", -9), ("w", ".,", -6), ("vwy", "aceodgq", -1.5),
    ("x", "ceodgq", -1.5), ("vwy", "vwy", 1.5), ("k", "vwy", 1),
    ("gjpqyȷ¡", "jȷ", 6), ("i", "j", 1), ("f", "j", 2),
    ("_Q(¿[]{}\\ļ", "jȷ", 6), ("_", "_", 2), ("VWXY", "VWXY", 2),
    ("E", "vwy", 1), ("LA", "A", 1.5), ("T", "J", -4), ("r", "s", -1),
    ("’", "r", -1), ("’", "aceodgq", -3),
    ("‘“", "A", -8), ("‘“", "aceodgqs", -3), ("’", "st", -2),
    (".,", "’”'", -6), ("-", "TY", -6),
]


def group(chars, expand):
    return " ".join(name(c) for base in chars
                    for c in [base, *(variants[base] if expand else [])])


def kerning():
    rules = []
    for first, second, amount in pairs:
        assert not any(a in first and b in second for a, b in zip(wordmark, wordmark[1:]))
        # A projecting top bar needs clearance above accented lower case.
        expand = not (first in ("F", "P", "T", "VW", "Y", "‘“", "’") and second.islower())
        rules.append(f"enum pos [{group(first, True)}] [{group(second, expand)}] {units(amount)};")
    return "feature kern {\n" + "\n".join(rules) + "\n} kern;"


def build():
    font = FontBuilder(1000, isTTF=True)
    font.setupGlyphOrder(list(glyphs))
    font.setupCharacterMap(cmap)
    font.setupGlyf(glyphs)
    font.setupHorizontalMetrics(metrics)
    font.setupHorizontalHeader(ascent=780, descent=-220, lineGap=0)
    font.setupNameTable({
        "familyName": "Clankmate Display", "styleName": "Bold",
        "uniqueFontIdentifier": "1.000;ClankmateDisplay-Bold",
        "fullName": "Clankmate Display Bold", "psName": "ClankmateDisplay-Bold",
        "version": "Version 1.000",
    })
    font.setupOS2(sTypoAscender=780, sTypoDescender=-220, sTypoLineGap=0,
                  usWinAscent=1000, usWinDescent=220, sxHeight=560, sCapHeight=760,
                  usWeightClass=700, usWidthClass=5, fsSelection=0xA0, version=4,
                  yStrikeoutPosition=320, yStrikeoutSize=100)
    font.font["head"].macStyle = 1
    font.setupPost(underlinePosition=-110, underlineThickness=80)
    font.setupMaxp()
    addOpenTypeFeaturesFromString(font.font, kerning())
    # Keep repeated font builds byte-identical.
    font.font["head"].created = font.font["head"].modified = 3888000000
    font.font.recalcTimestamp = False
    font.save(HERE / "ClankmateDisplay.ttf")
    WEB.mkdir(parents=True, exist_ok=True)
    font.font.flavor = "woff2"
    font.save(WEB / "clankmate-display.woff2")
    print(f"{len(glyphs)} glyphs, {len(cmap)} characters")


if __name__ == "__main__":
    build()
