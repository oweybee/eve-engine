# Hard phonk for the TikTok props video, 150 bpm (beat 0.4 s, bar 1.6 s),
# written to the same grid as the animation so every slam, cut, swipe and
# tab change has a hit under it. Original: no samples, no licence.
import json, sys, wave, numpy as np
from scipy.signal import butter, sosfilt, fftconvolve
# usage: python3 music.py <tl.json> <out.wav>
tl=json.load(open(sys.argv[1]))
SR=44100; B=0.4; BAR=1.6; DUR=tl['duration']; N=int(DUR*SR); rng=np.random.default_rng(5)
L=np.zeros(N); R=np.zeros(N); WET=np.zeros((N,2)); SC=np.ones(N)
def put(buf,s,t,g):
    i=int(round(t*SR)); j=min(N,i+len(s))
    if 0<=i<N: buf[i:j]+=g*s[:j-i]
def st(s,t,g=1.0,pan=0.0,wet=0.0):
    put(L,s,t,g*(1-pan)); put(R,s,t,g*(1+pan))
    if wet: put(WET[:,0],s,t,g*wet); put(WET[:,1],s,t,g*wet)
def env(n,a,d,s=0.0,rel=None):
    t=np.arange(n)/SR; e=np.minimum(1,t/max(a,1e-4))*(s+(1-s)*np.exp(-t/d))
    if rel: r=min(n,int(rel*SR)); e[-r:]*=np.linspace(1,0,r)
    return e
def flt(x,fc,k='low',o=2): return sosfilt(butter(o,fc,k,fs=SR,output='sos'),x)
def sq(f,n): return np.sign(np.sin(2*np.pi*f*np.arange(n)/SR))
mtof=lambda m:440*2**((m-69)/12)
def duck(t,depth=.3,length=.16):
    i=int(t*SR); w=min(int(length*SR),N-i)
    if w>0: SC[i:i+w]=np.minimum(SC[i:i+w],np.linspace(depth,1,w))
# ── kit
def kick(p=1.0):
    n=int(.3*SR); t=np.arange(n)/SR; f=48+170*np.exp(-t*50)
    x=np.sin(2*np.pi*np.cumsum(f)/SR)*env(n,.0008,.12)+flt(rng.standard_normal(n),3000,'high')*env(n,.0002,.003)*.5
    return np.tanh(x*2.2*p)
def clap():
    n=int(.3*SR); x=rng.standard_normal(n)
    e=sum(np.roll(env(n,.0003,.008),int(k*.008*SR)) for k in range(3))+env(n,.001,.07)
    return np.tanh(flt(x*e,1100,'high')*1.8)*.7
def snare():
    n=int(.2*SR); t=np.arange(n)/SR
    return np.tanh((flt(rng.standard_normal(n),1800,'high')*env(n,.001,.06)+np.sin(2*np.pi*200*t)*env(n,.001,.03))*2)*.6
def hat(d=.018): n=int(.07*SR); return flt(rng.standard_normal(n),8500,'high')*env(n,.0003,d)
def crash():
    n=int(1.8*SR); return flt(rng.standard_normal(n),4000,'high')*env(n,.001,.55)*.5
def cowbell(m,d=.11):
    n=int(.25*SR); f=mtof(m); r=800/540
    x=sq(f,n)+sq(f*r,n)
    x=flt(flt(x,f*.9,'high'),f*5)*env(n,.001,d)
    return np.tanh(x*1.6)*.55
def b808(m,dur,slide=None):
    n=int(dur*SR); t=np.arange(n)/SR; f=np.full(n,mtof(m))
    if slide is not None:
        k=int(min(.1,dur*.4)*SR); f[-k:]=np.linspace(mtof(m),mtof(slide),k)
    f=f+90*np.exp(-t*45)
    x=np.sin(2*np.pi*np.cumsum(f)/SR)
    return np.tanh(x*4.5)*.5*env(n,.001,dur*1.5,.7,rel=.02)
def stab(m,dur=.3):
    n=int(dur*SR); t=np.arange(n)/SR; x=np.zeros(n)
    for iv in (0,3,7,12):
        for d in (-.08,0,.08): x+=2*((mtof(m+iv+d)*t+rng.random())%1)-1
    return np.tanh(flt(x/12,3500)*2)*env(n,.002,.12)*.6
def riser(dur):
    n=int(dur*SR); t=np.arange(n)/SR; p=(t/dur)**2
    return flt(rng.standard_normal(n),1500,'high')*p*.35+np.sin(2*np.pi*np.cumsum(300+1500*p)/SR)*p*.12
def thud(m=30):  # the hit under an on-screen slam: kick + short sub + crash
    return None
def slam(t,g=1.0,root=30,long=.5):
    st(kick(1.3),t,g); st(b808(root,long),t,.8*g); st(crash(),t,.45*g,0,.3); duck(t,.2,.25)
# ── key: F# minor phrygian. riff (16ths), in semitones above F#4
ROOT=66
riffA=[0,None,0,3, None,0,1,None, 0,None,0,3, 5,None,3,1]
riffB=[0,None,0,3, None,0,1,None, 0,None,7,5, 3,None,1,None]
bassline=[30,30,33,29]   # F#1 F#1 A1 F1 per bar
INTRO=tl['intro']; HOOK=tl['hook']; MAIN=INTRO
END=[e['t'] for e in tl['ev'] if e['k']=='end'][0]
def riff_bar(t0,pat,g=.5,cut=None,octv=0):
    for k,s in enumerate(pat):
        if s is None: continue
        x=cowbell(ROOT+s+octv)
        if cut: x=flt(x,cut)
        st(x,t0+k*B/4,g,.15*(1 if k%2 else -1),.25)
def beat_bar(t0,b,full=True,brk=False):
    for k in range(4):
        tb=t0+k*B
        if not brk:
            st(kick(),tb,.85); duck(tb)
        if k in (1,3): st(clap(),tb,.6,0,.2)
        for h in range(4):
            if brk and h%2: continue
            st(hat(),tb+h*B/4,.18 if h%2 else .26,.3*(1 if h%2 else -1))
    if not brk:
        root=bassline[b%4]; nxt=bassline[(b+1)%4]
        st(b808(root,B*1.5),t0,.8); st(b808(root,B*.75),t0+1.75*B,.6)
        st(b808(root+12 if b%2 else root,B*1.1,slide=nxt),t0+2.75*B,.6)
    if b%4==3:   # hat roll into the next phrase
        for h in range(6): st(hat(.012),t0+3*B+h*B/6,.2)

# ── INTRO, beat for beat with the picture
# bar 1: muffled riff + riser; "TONIGHT" slams on beat 3 (0.8)
riff_bar(0,riffA,.45,cut=900)
st(riser(.8),0,1); slam(.8,1.0,30,.7)
for k in (2,3): st(hat(),k*B,.2); st(hat(),k*B+B/2,.15)
# bar 2: one hard cut per beat, riff opening up
riff_bar(BAR,riffA,.5,cut=2200)
for i in range(4):
    tc=BAR+i*B; st(kick(1.2),tc,.9); st(stab(54+[0,3,5,7][i]),tc,.5); duck(tc)
    st(b808(30+[0,3,5,7][i],.3),tc,.6)
# bar 3: PLAYER (3.2), HIT RATES (3.6), slab (4.0), line (4.4), snare fill
riff_bar(2*BAR,riffB,.5)
slam(3.2,1.0,30,.35); slam(3.6,1.0,33,.35)
st(stab(57,.4),4.0,.7); st(clap(),4.0,.8,0,.4); st(kick(),4.0,.7)
st(hat(),4.4,.3); st(clap(),4.4,.5)
for k in range(4): st(snare(),4.4+.2+k*B/4*1.0,.25+.1*k)
# bar 4: LET'S GO (4.8) is the biggest hit, then a gap, a snare roll and the drop
slam(4.8,1.3,30,1.0); st(stab(54,.6),4.8,.6)
for k in range(16):
    tt=5.6+k*(B*2/16); st(snare(),tt,.12+.4*k/16)
st(riser(1.2),5.2,1.1)
# ── HOOK: the full phonk beat from the drop
for b in range(int(round(MAIN/BAR)),int(round((MAIN+HOOK)/BAR))):
    t0=b*BAR; beat_bar(t0,b); riff_bar(t0,riffA if b%2==0 else riffB,.42)
slam(INTRO,1.2,30,.8)   # the drop
for i in range(10): st(cowbell(ROOT+12+[0,3,5,7,8,10,12,15,17,19][i],.08),INTRO+B+i*B/2,.4,0,.3)
st(stab(54,.5),INTRO+2.4,.6); st(crash(),INTRO+2.4,.35)

# ── PAGES: a different groove per stat, and more layers on each tab
def pluck(m,d=.18):
    n=int(.3*SR); t=np.arange(n)/SR; x=sum(2*((mtof(m+dt)*t+rng.random())%1)-1 for dt in (-.1,0,.1))
    return np.tanh(flt(x/3,2400)*1.5)*env(n,.002,d)*.6
def drill_bar(t0,key,layer,b):
    # half time: kicks syncopated, snare on beat 3, triplet hats with rolls, sliding 808
    for kt in (0,1.75,2.5) if b%2==0 else (0,.75,2.5): st(kick(),t0+kt*B,.85); duck(t0+kt*B)
    st(snare(),t0+2*B,.75,0,.25); st(clap(),t0+2*B,.4)
    for h in range(12): st(hat(.012),t0+h*B/3,.2 if h%3 else .28,.25*(1 if h%2 else -1))
    if b%2: 
        for h in range(8): st(hat(.01),t0+3*B+h*B/8,.15+.1*h/8)
    r=30+key; st(b808(r,B*1.6,slide=r+3),t0,.8); st(b808(r+3,B*.9,slide=r),t0+2.5*B,.65)
    if layer>=1:
        mel=[0,3,7,8,7,3,2,3] if b%2==0 else [0,3,7,10,8,7,3,2]
        for k,m in enumerate(mel): st(pluck(ROOT-12+key+m),t0+k*B/2,.35,.3*(1 if k%2 else -1),.35)
    if layer>=2: st(stab(54+key,.25),t0+B*1.5,.35); st(hat(.08),t0+3.5*B,.25)
def phonk_bar(t0,key,layer,b,riff,octv=0,dbl=False):
    for k in range(4):
        tb=t0+k*B; st(kick(),tb,.85); duck(tb)
        if k in (1,3): st(clap(),tb,.6,0,.2)
        for h in range(8 if dbl else 4):
            st(hat(.012 if dbl else .018),tb+h*B/(8 if dbl else 4),(.14 if h%2 else .24),.3*(1 if h%2 else -1))
    root=bassline[b%4]+key; nxt=bassline[(b+1)%4]+key
    st(b808(root,B*1.5),t0,.8); st(b808(root,B*.75),t0+1.75*B,.6); st(b808(root,B*1.1,slide=nxt),t0+2.75*B,.6)
    if layer>=1:
        for k,sn in enumerate(riff):
            if sn is not None: st(cowbell(ROOT+sn+key+octv),t0+k*B/4,.42,.15*(1 if k%2 else -1),.25)
    if layer>=2:
        st(stab(54+key,.3),t0,.4); st(hat(.09),t0+1.5*B,.25); st(hat(.09),t0+3.5*B,.25)
def heavy_bar(t0,key,layer,b):
    # slow and heavy: kick on 1, snare on 3, one long distorted 808 per bar
    st(kick(1.3),t0,1.0); duck(t0,.15,.3); st(snare(),t0+2*B,.8,0,.35); st(clap(),t0+2*B,.5)
    st(b808(30+key,BAR*.95),t0,.9)
    for h in range(8): st(hat(),t0+h*B/2,.22 if h%2 else .3)
    if layer>=1:
        for k,sn in enumerate([0,None,None,3,None,None,1,None,0,None,None,7,None,5,None,3]):
            if sn is not None: st(cowbell(ROOT+sn+key-12),t0+k*B/4,.45,0,.4)
    if layer>=2: st(kick(),t0+2.5*B,.6); st(crash(),t0,.25)
def build_bar(t0,key,layer,b,frac):
    # saves: starts stripped back and builds tab by tab
    if layer>=1:
        for k in range(4): st(kick(),t0+k*B,.6+.25*(layer-1)); duck(t0+k*B,.5)
    for h in range(4 if layer==0 else 8): st(hat(),t0+h*B/(1 if layer==0 else 2),.2)
    st(b808(30+key,BAR*.9),t0,.75)
    pad_n=int(BAR*SR); t=np.arange(pad_n)/SR
    pad=sum(2*((mtof(m+d)*t+rng.random())%1)-1 for m in (54+key,57+key,61+key) for d in (-.07,0,.07))/9
    st(flt(pad,500+3500*frac)*env(pad_n,.05,5,1,rel=.05),t0,.25,0,.5)
    if layer>=2:
        for k,sn in enumerate(riffB):
            if sn is not None: st(cowbell(ROOT+sn+key),t0+k*B/4,.4,0,.25)
        st(clap(),t0+B,.5); st(clap(),t0+3*B,.5)
STYLE=['phonk','drill','double','heavy','build','phonk']
KEY=[0,3,0,-2,-4,5]
titles=[e for e in tl['ev'] if e['k']=='title']
tabs=[e for e in tl['ev'] if e['k']=='tab']
for pi,ti in enumerate(titles):
    t=ti['t']; key=KEY[pi%6]; sty=STYLE[pi%6]
    # title bar: the beat drops out; hits on each animated element
    slam(t,1.2,30+key,.9); st(stab(54+key,.5),t,.6)
    st(kick(1.2),t+B,.9); st(b808(33+key,.4),t+B,.6); st(stab(57+key,.35),t+B,.5)
    for i in range(10): st(cowbell(ROOT+12+key-[0,1,3,5,7,8,10,12,13,15][i],.06),t+2*B+i*.035,.35)
    for i in range(3): st(stab(54+key+[0,3,7][i],.15),t+3*B+i*.06,.45)
    for k in range(8): st(snare(),t+3*B+k*B/8,.1+.35*k/8)
    st(riser(.6),t+BAR-.6,1)
    ptabs=[x for x in tabs if t<x['t']<t+BAR+3*2*BAR+1e-6 and (pi+1>=len(titles) or x['t']<titles[pi+1]['t'])]
    for x in ptabs:
        n=x['n']; st(crash(),x['t'],.4,0,.3); duck(x['t'],.2,.2)
        tabbars = 3 if sty!='phonk' or len(ptabs)>1 else 3
        nb = 2 if len(ptabs)>1 else 3
        for j in range(nb):
            t0=x['t']+j*BAR; b=int(round(t0/BAR))
            if t0>=END-1e-6: break
            layer=n if len(ptabs)>1 else 2
            if sty=='phonk': phonk_bar(t0,key,layer,b,riffA if j%2==0 else riffB)
            elif sty=='drill': drill_bar(t0,key,layer,b)
            elif sty=='double': phonk_bar(t0,key,layer,b,riffB,octv=12,dbl=True)
            elif sty=='heavy': heavy_bar(t0,key,layer,b)
            elif sty=='build': build_bar(t0,key,layer,b,(n*2+j)/6)
        if n==2 and sty=='build': st(riser(BAR),x['t']+BAR,1)
# end card: one last slam, then the riff alone and fading
slam(END,1.2,30,1.4)
for b in range(4): riff_bar(END+b*BAR,riffA,.4*(1-b/4),cut=2500-500*b)
# ── mix
mix=np.stack([L,R],1)*SC[:,None]**0.6
ir_n=int(1.4*SR); ir=rng.standard_normal((ir_n,2))*np.exp(-np.arange(ir_n)/SR/.35)[:,None]; ir/=np.abs(ir).sum(0)/5
for c in range(2): mix[:,c]+=.3*fftconvolve(WET[:,c],ir[:,c])[:N]
mix-=mix.mean(0); mix*=10**(-12.5/20)/max(np.sqrt(np.mean(mix**2)),1e-9)
mix=np.tanh(mix*1.25)/1.25; mix*=min(1,10**(-1/20)/np.abs(mix).max())
f=int(1.0*SR); mix[-f:]*=np.linspace(1,0,f)[:,None]
w=wave.open(sys.argv[2],'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
w.writeframes((np.clip(mix,-1,1)*32767).astype(np.int16).tobytes()); w.close(); print('ok',DUR)
