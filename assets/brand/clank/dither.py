"""Convert scene-linear passes to the site's two light channels and preview the shader."""
from pathlib import Path
import sys

import numpy as np
from PIL import Image

WORK = Path('/private/tmp/clank-render')
ROOT = Path(__file__).resolve().parent
MEDIA = ROOT.parents[2]/'site'/'media'
NAMES = ('mark','plug','skills','pinned','sealed')
STOPS = np.array([0,.14,.28,.42,.58,.74,.89,1])
COLOURS = ('071126 0B1E66 1535D0 2257FF 1A8CFF 22DDF5 7DFBC4 D6FF6B '
           '071126 1A0F52 3F17B8 6E2BFF 9B55FF C07CFF E3A6FF FBDCFF')
PALETTE = bytes.fromhex(COLOURS + ' 071126')
BAYER = np.zeros((1,1))
for _ in range(3):
    BAYER = np.block([[4*BAYER, 4*BAYER+2], [4*BAYER+3,4*BAYER+1]])
BAYER = (BAYER+.5)/64


def pack(name, frame):
    data = np.load(WORK/f'{name}-{frame}.npy')
    alpha = data[...,2:3].clip(0,1)
    light = data[...,:2].clip(0)/np.maximum(alpha,.045)
    total = light.sum(axis=-1,keepdims=True)
    value = (total*.32)**.54
    result = np.concatenate([alpha,light*value/np.maximum(total,.00001)], axis=-1)
    rgb = (result.clip(0,1)*255).round().astype('uint8')
    rgb[rgb[...,0]==0] = 0
    return rgb


def preview(rgb, scale=1, transparent=False):
    a,g,b = (rgb.astype(np.float32)/255).transpose(2,0,1)
    v = np.minimum(g+b,1)
    h = b/np.maximum(g+b,.0001)
    y,x = np.ogrid[:v.shape[0], :v.shape[1]]
    hi = np.searchsorted(STOPS,v).clip(1,7)
    t = (v-STOPS[hi-1])/(STOPS[hi]-STOPS[hi-1])
    idx = hi-1+(t>BAYER[y%8,x%8])+8*(h>BAYER[(y+3)%8,(x+5)%8])
    idx[a<=BAYER[y%8,x%8]] = 16 if transparent else 0
    im = Image.fromarray(idx.astype('uint8'))
    im.putpalette(PALETTE)
    if transparent:
        im.info['transparency'] = 16
    return im.resize((im.width*scale, im.height*scale),Image.Resampling.NEAREST)


if __name__ == '__main__':
    for arg in sys.argv[1:]:
        if arg.endswith('.png'):
            rgb = np.asarray(Image.open(arg).convert('RGB'))
            arg = Path(arg).stem
        else:
            name,frame = arg.split('-')
            rgb = pack(name,frame)
        yy,xx = np.where(rgb[...,0]>127)
        light = rgb[yy,xx,1:].sum(axis=1)/255
        print(arg,tuple(map(int,(xx.min(), yy.min(), xx.max(), yy.max()))),
              np.round(np.percentile(light,[5,25,50,75,95]),2),round((light>=1).mean(),3))
        preview(rgb,2 if rgb.shape[1]<=480 else 1).save(WORK/f'{arg}.png')
