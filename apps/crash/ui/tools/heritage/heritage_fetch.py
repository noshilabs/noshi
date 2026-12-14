# Fetches the pictures for the heritage pages, each from the archive that holds it, and makes them page-sized.
# heritage_fetch.py <raw dir> <out dir>   (out/<site>/<name>.jpg or .png)
import os, site, sys, urllib.request, urllib.parse
# Pillow where `pip install --user` puts it, which a run with -I or -s leaves off the path
sys.path.append(site.getusersitepackages())
from PIL import Image
raw, out = sys.argv[1], sys.argv[2]
IA = 'https://archive.org/download/%s/page/%s_w900.jpg'
CM = 'https://commons.wikimedia.org/wiki/Special:FilePath/%s?width=900'
PICS = {
 'urania': [('ursa-major', CM % "Sidney_Hall_-_Urania's_Mirror_-_Ursa_Major.jpg"), ('draco', CM % "Sidney_Hall_-_Urania's_Mirror_-_Draco_and_Ursa_Minor.jpg"),
            ('taurus', CM % "Sidney_Hall_-_Urania's_Mirror_-_Taurus.jpg"), ('gemini', CM % "Sidney_Hall_-_Urania's_Mirror_-_Gemini.jpg"),
            ('leo', CM % "Sidney_Hall_-_Urania's_Mirror_-_Leo_Major_and_Leo_Minor.jpg"), ('scorpio', CM % "Sidney_Hall_-_Urania's_Mirror_-_Scorpio.jpg")],
 'roswell': [('cover', IA % ('AFD-101027-030', 'n0')), ('mogul', IA % ('AFD-101027-030', 'n17')), ('dummies', IA % ('AFD-101027-030', 'n31')), ('alderson', IA % ('AFD-101027-030', 'n67'))],
 'goddard': [('title', IA % ('smithsonianmisce711921smit', 'leaf519')), ('page2', IA % ('smithsonianmisce711921smit', 'leaf524')),
             ('plate1', IA % ('smithsonianmisce711921smit', 'leaf593')), ('plate6', IA % ('smithsonianmisce711921smit', 'leaf598'))],
 'comets': [('frontispiece', IA % ('worldofcomets00guiluoft', 'leaf10')), ('bayeux', IA % ('worldofcomets00guiluoft', 'leaf72')), ('nuremberg', IA % ('worldofcomets00guiluoft', 'leaf73')),
            ('six-tails', IA % ('worldofcomets00guiluoft', 'leaf265')), ('winnecke', IA % ('worldofcomets00guiluoft', 'leaf270'))],
 'pluto': [('color', 'https://images-assets.nasa.gov/image/PIA19952/PIA19952~medium.jpg'), ('mountains', 'https://images-assets.nasa.gov/image/PIA19948/PIA19948~orig.jpg'),
           ('crescent', 'https://images-assets.nasa.gov/image/PIA20038/PIA20038~orig.jpg'), ('heart', 'https://images-assets.nasa.gov/image/PIA19708/PIA19708~orig.jpg')],
 'sikorsky': [('sheet1', 'https://patentimages.storage.googleapis.com/50/37/a1/3a651fda5de66c/US1994488-drawings-page-1.png'), ('sheet2', 'https://patentimages.storage.googleapis.com/64/73/8d/89a81b8028770b/US1994488-drawings-page-2.png'),
              ('sheet3', 'https://patentimages.storage.googleapis.com/36/4d/b8/42fef8cd6267ab/US1994488-drawings-page-3.png'), ('manual', IA % ('Fm30-30', 'n0')), ('b17', IA % ('Fm30-30', 'n40'))],
 'primer': [('title', IA % ('newenglandprimer00west', 'leaf11')), ('alphabet', IA % ('newenglandprimer00west', 'leaf19')), ('whales', IA % ('newenglandprimer00west', 'leaf22')), ('prayer', IA % ('newenglandprimer00west', 'leaf34'))],
 'dickinson': [('title', IA % ('poemssucc00dickrich', 'leaf5')), ('letter', IA % ('poemssucc00dickrich', 'leaf17')), ('chariot', IA % ('poemssucc00dickrich', 'leaf146'))],
 'hamburg': [('jungfernstieg', 'https://cdn.loc.gov/service/pnp/ppmsca/00400/00405v.jpg'), ('arcade', 'https://cdn.loc.gov/service/pnp/ppmsca/00400/00400v.jpg'), ('docks', 'https://cdn.loc.gov/service/pnp/ppmsca/00400/00421v.jpg'),
             ('landing', 'https://cdn.loc.gov/service/pnp/ppmsca/00400/00418v.jpg'), ('tower', 'https://cdn.loc.gov/service/pnp/ppmsca/00300/00398v.jpg'), ('plan', IA % ('meyerskonversati08meye', 'leaf67'))],
 'franklin': [('almanack', IA % ('gvr-ps749-a2-1753_202010', 'n0')), ('anatomy', IA % ('gvr-ps749-a2-1753_202010', 'n1')), ('wealth', IA % ('waytowealthorpoo00fran', 'leaf9'))],
 'angler': [('title', IA % ('compleatangler00walt', 'leaf15')), ('bruce-castle', IA % ('compleatangler00walt', 'n131')), ('recreation', IA % ('compleatangler00walt', 'leaf229')), ('quiet', IA % ('compleatangler00walt', 'leaf355'))],
 'farmer': [('title', IA % ('bostoncookingsc00collgoog', 'leaf6')), ('brownies', 'https://archive.org/download/bostoncookingsc00collgoog/page/leaf467.jpg'), ('beans', IA % ('bostoncookingsc00collgoog', 'leaf246'))],
 'seeds': [('dreer-1884', IA % ('dreersgardencale1884henr', 'n2')), ('alneer-1896', IA % ('alneerbrothersil00alne', 'n2')), ('thorburn-1908', IA % ('CAT31289649', 'n2')),
           ('guide-1892', IA % ('gardengreenhouse18pete', 'n2')), ('roses-1893', IA % ('ournewguidetoros18ding_2', 'n2')), ('map-1960', IA % ('planthardinesszo814unit', 'n2'))],
 'cats': [('title', IA % ('ourcatsallaboutt00weir', 'leaf7')), ('poster', IA % ('ourcatsallaboutt00weir', 'leaf13')), ('first-show', IA % ('ourcatsallaboutt00weir', 'leaf25')),
          ('siamese', IA % ('ourcatsallaboutt00weir', 'leaf91')), ('manx', IA % ('ourcatsallaboutt00weir', 'leaf95'))],
 'quilts': [('poppy', IA % ('quiltstheirstory00webs', 'leaf112')), ('sunflower', IA % ('quiltstheirstory00webs', 'leaf113')), ('morning-glory', IA % ('quiltstheirstory00webs', 'leaf224'))],
}
def get(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 2000: return True
    for u in ([url, url.replace('_w900', '')] if '_w900' in url else [url]):
        try:
            u2 = u if '?' not in u or 'Special:FilePath' not in u else u.split('Special:FilePath/')[0] + 'Special:FilePath/' + urllib.parse.quote(u.split('Special:FilePath/')[1].split('?')[0]) + '?' + u.split('?')[1]
            req = urllib.request.Request(u2, headers={'User-Agent': 'ni-build'})
            data = urllib.request.urlopen(req, timeout=90).read()
            if len(data) > 2000:
                open(path, 'wb').write(data); return True
        except Exception as e:
            err = e
    print('  FAILED', url, err); return False
total = 0
for site, pics in PICS.items():
    os.makedirs(os.path.join(raw, site), exist_ok=True); os.makedirs(os.path.join(out, site), exist_ok=True)
    for name, url in pics:
        src = os.path.join(raw, site, name)
        if not get(url, src): continue
        im = Image.open(src)
        if (site, name) == ('angler', 'bruce-castle'): im = im.rotate(-90, expand=True)   # the drawing is printed on its side
        line = url.endswith('.png')
        w = 700 if not line else 760
        if im.size[0] > w: im = im.resize((w, round(im.size[1] * w / im.size[0])), Image.LANCZOS)
        if line:
            dst = os.path.join(out, site, name + '.png'); im.convert('L').quantize(4).save(dst, optimize=True)
        else:
            dst = os.path.join(out, site, name + '.jpg'); im.convert('RGB').save(dst, 'JPEG', quality=68, optimize=True)
        total += os.path.getsize(dst)
    print(site, len(pics))
print('total bytes', total)
