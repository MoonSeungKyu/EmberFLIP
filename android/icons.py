import sys,os
from PIL import Image, ImageDraw
src,res,mode=sys.argv[1],sys.argv[2],sys.argv[3]
im=Image.open(src).convert('RGBA'); W=1024
px=im.load()
# 마크(주황) 분리: 빨강 채널 기준 알파
mark=Image.new('RGBA',(W,W),(0,0,0,0)); mp=mark.load()
for y in range(W):
  for x in range(W):
    r,g,b,a=px[x,y]
    if a<200: continue
    al=max(0,min(1,(r-b-50)/120))
    if al>0: mp[x,y]=(r,g,b,int(255*al))
bb=mark.getbbox(); print('bbox',bb)
mk=mark.crop(bb)
# 배경: 원래 아이콘의 위→아래 색
top=px[512,110]; bot=px[512,915]
def bg(n):
  g=Image.new('RGBA',(n,n))
  d=ImageDraw.Draw(g)
  for y in range(n):
    t=y/(n-1); d.line([(0,y),(n,y)],fill=tuple(int(top[i]*(1-t)+bot[i]*t) for i in range(3))+(255,))
  return g
dens={'mdpi':1,'hdpi':1.5,'xhdpi':2,'xxhdpi':3,'xxxhdpi':4}
FRAC=0.50  # 마크의 긴 변 = 108dp의 50% (안전 영역 66dp 원 안)
for d,k in dens.items():
  n=round(108*k); p=f'{res}/mipmap-{d}'; os.makedirs(p,exist_ok=True)
  s=FRAC*n/max(mk.size); w,h=max(1,round(mk.width*s)),max(1,round(mk.height*s))
  m=mk.resize((w,h),Image.NEAREST if mode=='pixel' else Image.LANCZOS)
  fg=Image.new('RGBA',(n,n),(0,0,0,0)); fg.paste(m,((n-w)//2,(n-h)//2),m); fg.save(p+'/ic_fg.png')
  bg(n).save(p+'/ic_bgimg.png')
  im.resize((round(48*k),)*2,Image.LANCZOS).save(p+'/ic_launcher.png')
# 미리보기: 원형 마스크 (72/108 지름)
n=432; pv=bg(n); f=Image.open(f'{res}/mipmap-xxxhdpi/ic_fg.png'); pv.alpha_composite(f)
c=pv.crop((72,72,360,360)); m=Image.new('L',c.size,0); ImageDraw.Draw(m).ellipse((0,0,c.width-1,c.height-1),fill=255); c.putalpha(m)
c.save(sys.argv[4])
