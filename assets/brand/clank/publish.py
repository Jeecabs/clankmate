"""Assemble the web assets and the candidate brand artwork from Cycles passes."""
import subprocess
import sys

import numpy as np
from PIL import Image

from dither import MEDIA, NAMES, ROOT, WORK, pack, preview


def atlas(name):
    out = Image.new('RGB',(3840,1440))
    for frame in range(32):
        rgb = pack(name,frame)
        assert rgb.shape == (360,480,3)
        if name != 'sealed' or frame >= 22:
            assert not (rgb[[0,-1],:,0].any() or rgb[:,[0,-1],0].any()), (name,frame)
        out.paste(Image.fromarray(rgb), (480*(frame%8),360*(frame//8)))
    path = WORK/f'{name}-atlas.png'
    out.save(path,compress_level=1)
    for quality in range({'plug':51,'skills':38,'pinned':47}.get(name,45),24,-2):
        avif = WORK/f'{name}.avif'
        subprocess.run(['avifenc','-j','2','-s','6','-q',str(quality),'--yuv','444',
                        '--cicp','1/13/0','-r','full',str(path),str(avif)],check=True)
        if avif.stat().st_size <= 350000:
            break
    else:
        raise ValueError(f'{name} exceeds the atlas budget')
    target = MEDIA/avif.name
    target.write_bytes(avif.read_bytes())
    print(name, quality, target.stat().st_size, flush=True)
    preview(rgb,2,True).save(MEDIA/f'{name}-poster.png',optimize=True)


def backdrop(name):
    rgb = pack(name,31)
    h,w = rgb.shape[:2]
    y,x = np.mgrid[:h,:w]
    bg = np.zeros_like(rgb)
    bg[...,0] = 255
    if name == 'wall':
        cross = (x-590)*.63+(y-263)*.78
        along = (x-590)*.78-(y-263)*.63
        field = .177*np.exp(-(cross/94)**2-(along/431)**2)
        field += .083*np.exp(-((cross+96)/181)**2-(along/310)**2)
        hue = .5+.5*np.tanh((along+cross*.68)/137)
        bg[...,1] = field*(1-hue)*255
        bg[...,2] = field*hue*255
        rng = np.random.default_rng(47)
        for direction in (-1,1):
            for _ in range(178):
                s = rng.uniform(204,540)
                d = rng.normal(0,15+.16*(s-204))
                length = int(1+rng.exponential(2.25))
                strength = rng.uniform(.26,1)
                for i in range(length):
                    u = int(590+direction*(s+i)*.78+d*.63)
                    v = int(263-direction*(s+i)*.63+d*.78)
                    if 0 <= u < w and 0 <= v < h:
                        bg[v,u,1 if direction < 0 else 2] = 255*strength*(1-i/length)
    else:
        bg[...,2] = 255*.219*np.exp(-((x-192)**2+(y-51)**2)/13700)
    bg[rgb[...,0] > 127] = rgb[rgb[...,0] > 127]
    bg[...,0] = 255
    return preview(bg,4)


def artwork():
    for name in ('wide','square'):
        Image.fromarray(pack(name,31)).save(ROOT/f'mark-{name}-map.png',optimize=True)
    backdrop('wall').save(ROOT/'wallpaper.png',optimize=True)
    icon = backdrop('icon').convert('RGBA')
    y,x = np.ogrid[-511.5:512,-511.5:512]
    # Continuous corners around an 824 px square.
    dx = np.maximum(abs(x)-185,0)
    dy = np.maximum(abs(y)-185,0)
    distance = (dx**2.48+dy**2.48)**(1/2.48)
    alpha = np.clip(227.5-distance,0,1)
    icon.putalpha(Image.fromarray((alpha*255).round().astype('uint8')))
    icon.save(ROOT/'app-icon.png',optimize=True)


def contact():
    sheet = Image.new('P',(2400,1800))
    for row,name in enumerate(NAMES):
        for col,f in enumerate((0,10,20,24,31)):
            tile = preview(pack(name,f))
            sheet.putpalette(tile.getpalette())
            sheet.paste(tile,(480*col,360*row))
    sheet.save(ROOT/'contact.png',optimize=True)


if __name__ == '__main__':
    MEDIA.mkdir(exist_ok=True, parents=True)
    for item in sys.argv[1:] or [*NAMES,'artwork','contact']:
        if item == 'artwork':
            artwork()
        elif item == 'contact':
            contact()
        else:
            atlas(item)
