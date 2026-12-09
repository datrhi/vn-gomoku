"""Render the exact X/O geometric mark. Requires Pillow; runtime has no image library."""
from pathlib import Path
from PIL import Image,ImageDraw
root=Path(__file__).resolve().parent.parent
scale=3
im=Image.new('RGB',(512*scale,512*scale),'#f5f0e5');d=ImageDraw.Draw(im)
def rect(box,fill,outline=None,width=1,radius=0):
 d.rounded_rectangle(tuple(int(x*scale) for x in box),radius=radius*scale,fill=fill,outline=outline,width=width*scale)
def line(points,color,width):d.line([(x*scale,y*scale) for x,y in points],fill=color,width=width*scale)
rect((66,66,446,446),'#fffdf6','#cbd1c0',5,34)
for n in [193,319]:line([(n,70),(n,442)],'#d8d9cb',4);line([(70,n),(442,n)],'#d8d9cb',4)
for x,y in [(130,130),(256,256),(382,382)]:
 for a,b in [((x-31,y-31),(x+31,y+31)),((x+31,y-31),(x-31,y+31))]:
  line([a,b],'#c24e41',15)
  for px,py in [a,b]:d.ellipse(((px-7)*scale,(py-7)*scale,(px+7)*scale,(py+7)*scale),fill='#c24e41')
for x,y in [(256,130),(130,256),(382,256)]:d.ellipse(((x-33)*scale,(y-33)*scale,(x+33)*scale,(y+33)*scale),outline='#3e7286',width=13*scale)
for name,size in [('favicon.png',32),('icon-192.png',192),('icon-512.png',512),('icon-maskable-512.png',512)]:
 out=im
 if 'maskable' in name:
  out=Image.new('RGB',im.size,'#f5f0e5');inner=im.resize((int(im.width*.76),int(im.height*.76)),Image.Resampling.LANCZOS);out.paste(inner,((out.width-inner.width)//2,(out.height-inner.height)//2))
 out.resize((size,size),Image.Resampling.LANCZOS).save(root/'app'/name,optimize=True)
