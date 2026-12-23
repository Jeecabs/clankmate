# Clankmate renders

Run `./render.sh` here with Blender 5.2.1, uv and avifenc installed. Set `BLENDER` to override the macOS executable. Cycles uses Metal on supported Macs. The script runs one Blender process at a time and reuses `/private/tmp/clank-render` for intermediate files.

For a lighting pass, render selected frames and inspect the dithered PNGs in the scratch directory.

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python-exit-code 1 -P studio.py -- mark 0,23,31 16
uv run --with numpy --with pillow python -B dither.py mark-0 mark-23 mark-31
```

Run a full rebuild after previewing. Previews replace the selected linear passes. With all passes available, `uv run --with numpy --with pillow python -B publish.py` repeats just the packing and export.

Each atlas holds 32 frames of 480 × 360 pixels, eight across. Sample the full-range sRGB bytes directly. Red carries coverage, green electric light and blue ultraviolet light. AVIF uses an identity matrix and 4:4:4 to keep the three channels separate. The transparent posters use the final uncompressed frame.

The contact sheet shows frames 0, 10, 20, 24 and 31 in each row. From the top the scenes are mark, plug, skills, pinned and sealed. The icon is a candidate only.

## Shaping a part

Both routes build the same models. `studio.py` holds the toolkit and each file in `scenes` holds the parts of one chapter. `scenes/names.py` has the block and the letters, which only the live page uses.

Every solid is a `Billet`. You carry an outline through `(inset, height, finish)` steps with `mill` and face it off with `cap`. `relief`, `slots`, `rail` and `screw` cut into a face or build on it, and return the outlines they used. Pass those to the `cap` around them as holes, so that no face runs on underneath: a buried corner takes no light and smears a dark patch across the face it belongs to. To cut into a sloping or upright side, name it in `leave` and `mill` hands it back as a frame and an outline.

The page draws parts in dither cells two CSS pixels wide, so check details at the size they are seen.

- Lines thinner than about .08 units break into dashes on the windows, and thinner than about .03 on the blocks and letters.
- Faces tilted 20 to 45 degrees catch the two lights. Leave flat areas between them for the light to roll across.
- Two round holes side by side read as eyes. Use a rail, a row of slots or four corner screws.
- The page widens a block by moving its left and right halves apart, so no corner may sit between x = -.5 and x = .5. The export checks this.

## Realtime meshes

Run this from the same directory with Blender 5.2.1 to rebuild `site/media/machine.bin.gz` and `site/media/machine.json`, then format the manifest. It leaves the atlases and posters untouched, so render those again when a part changes shape.

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python-exit-code 1 -P realtime.py
(cd ../../.. && ./node_modules/.bin/vp fmt site/media/machine.json)
```

The export stops if it passes 120,000 triangles or 800 KB. The window, tab, bolt and cursor are drawn fifteen times at once, so keep those four under 20,000 triangles together. Set `RAYS=48` for a quicker draft.

Each corner carries a shade, the share of the room it can see. Where a straight blend between corners would look wrong, the export adds corners until it looks right. `TOLERANCE` and `SPAN` in `realtime.py` trade smoothness for size.

After decompression, the 12-byte vertices precede the little-endian 16-bit indices. Each part’s `vertex` and `index` count elements from the start of their respective sections. Indices and `glow` ranges are local to the part. Each range gives the signal and its base emission strength, both set where a scene calls `glow`.

`rest` gives parent-relative positions and XYZ rotations in degrees. Apply arm travel along each arm’s local X axis. The vault’s `port` is a transform only. The ferrule and first link use the connected pose because the cable has left the shot by frame 31.
