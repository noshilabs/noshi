# Writes the heritage pages: heritage_pages.py <pictures dir> <raw dir> <out dir (…/demoscene/heritage)>
# Every statement in a page comes from heritage-sources.md (checked 11 November 2026) or from the picture itself.
import html, os, shutil, site, sys
# Pillow where `pip install --user` puts it, which a run with -I or -s leaves off the path
sys.path.append(site.getusersitepackages())
from PIL import Image
pics, raw, out = sys.argv[1], sys.argv[2], sys.argv[3]

SKINS = {
 'night': ('#0b1024', "html{background:#0b1024;color:#ebe6d6}a{color:#e7c66a}.k,.cap b,h2{color:#e7c66a}.rule{border-color:#4b5275}figure img{border-color:#4b5275}blockquote{border-color:#e7c66a}.src{color:#aab0c8}pre{background:#11173a}"),
 'paper': ('#f6f1e4', "html{background:#f6f1e4;color:#1d1a16}a{color:#7a1f1f}.k,.cap b,h2{color:#7a1f1f}.rule{border-color:#bfb49a}figure img{border-color:#bfb49a}blockquote{border-color:#7a1f1f}.src{color:#5e574a}pre{background:#ece5d2}"),
 'field': ('#eef0e4', "html{background:#eef0e4;color:#20261c}a{color:#35561f}.k,.cap b,h2{color:#35561f}.rule{border-color:#b4bba0}figure img{border-color:#b4bba0}blockquote{border-color:#35561f}.src{color:#566050}pre{background:#e2e6d4}"),
 'plain': ('#fbfbf8', "html{background:#fbfbf8;color:#111}a{color:#00308f}.k,.cap b,h2{color:#555}.rule{border-color:#bbb}figure img{border-color:#bbb}blockquote{border-color:#111}.src{color:#555}pre{background:#f0f0ea}"),
}
BASE = """html{font:18px/1.6 Georgia,"Iowan Old Style","Times New Roman",serif}body{margin:0 auto;max-width:1180px;padding:52px 28px 72px}
.k{margin:0 0 10px;font:600 11px/1.4 Helvetica,Arial,sans-serif;letter-spacing:.16em;text-transform:uppercase}
h1{margin:0;font-size:clamp(36px,5.6vw,72px);font-weight:400;line-height:1.02}.sub{margin:12px 0 0;max-width:36em;font-size:21px;font-style:italic}
.rule{margin:30px 0;border:0;border-top:1px solid}.intro p{margin:0 0 .8em;max-width:40em}
h2{margin:44px 0 10px;font:600 12px/1.4 Helvetica,Arial,sans-serif;letter-spacing:.16em;text-transform:uppercase}
figure{margin:0}figure img{display:block;width:100%;height:auto;border:1px solid;box-sizing:border-box;background:#fff}
.cap{margin:10px 0 0;font-size:15px;line-height:1.45}.cap b{display:block;font:600 11px/1.5 Helvetica,Arial,sans-serif;letter-spacing:.12em;text-transform:uppercase}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:30px 26px;align-items:start}
.spread figure{display:grid;grid-template-columns:minmax(0,46%) minmax(0,1fr);gap:30px;align-items:center;margin:0 0 36px}.spread figure:nth-child(even) img{order:2}.spread .cap{font-size:18px}
.folio figure{max-width:720px;margin:0 auto 40px}
.notes{max-width:44em;padding:0;list-style:none}.notes li{margin:0 0 .7em;padding-left:1.2em;text-indent:-1.2em}.notes li::before{content:"\\2014\\00a0"}
blockquote{margin:1.2em 0;padding:0 0 0 20px;border-left:3px solid;max-width:36em;font-size:20px}
pre{margin:0;padding:18px 20px;overflow-x:auto;font:14px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap}
.verse{white-space:pre-line;font-size:20px;line-height:1.5;margin:0 0 1.6em}
.src{margin-top:52px;padding-top:16px;border-top:1px solid;font-size:15px}.src p{margin:0 0 .5em;max-width:52em}
a{overflow-wrap:anywhere}a:focus-visible{outline:2px solid;outline-offset:3px}
.mono{font:16px/1.6 ui-monospace,Menlo,Consolas,monospace}.mono h1{font:700 clamp(26px,3.4vw,44px)/1.1 ui-monospace,Menlo,Consolas,monospace}.mono .sub{font:16px/1.5 ui-monospace,Menlo,Consolas,monospace;font-style:normal}.mono body{max-width:860px}
@media(max-width:720px){.spread figure{grid-template-columns:1fr}.spread figure:nth-child(even) img{order:0}}"""

def L(url, text=None):
    return '<a href="%s">%s</a>' % (url, html.escape(text or url.replace('https://', '').replace('http://', '')))

SITES = []
def site(**k): SITES.append(k)

site(dir='area51', name='alice.ltc', title='Area51', skin='night', mono=True, kicker='The neighborhood this ring is named for',
  sub='What GeoCities said its neighborhoods were, in its own words, from the pages the Internet Archive kept.',
  body='''<h2>The directory, December 1996</h2>
<blockquote>&ldquo;Area51 or Area51/Vault &mdash; A brave new world for science fiction and fantasy fans.&rdquo;</blockquote>
<blockquote>&ldquo;Athens or Athens/Acropolis &mdash; Two communites based on education, teaching, reading, writing and philosophy.&rdquo;</blockquote>
<blockquote>&ldquo;Heartland or Heartland/Plains &mdash; A family oriented neighborhood that represents Main Street in cyberspace. This is the place to find parenting, pets, and home town values.&rdquo;</blockquote>
<p>The spelling is the directory's. It listed &ldquo;twenty-nine themed communities&rdquo; that month. Two months earlier the company's own page said twenty-seven, and &ldquo;more than 140,000 individuals&rdquo;.</p>
<p>The names of three rings here, Area 51, Athens and Heartland, are those neighborhoods' names. &ldquo;What's Cool?&rdquo; was a link at the foot of every GeoCities page.</p>
<h2>From its own list of milestones</h2>
<ul class="notes">
<li>&ldquo;July 30, 1996 &hellip; Each of our 24 neighborhoods now has unique original artwork&rdquo;</li>
<li>&ldquo;August 6, 1996 GeoCities registers homesteader number 100,000&rdquo;</li>
<li>&ldquo;October 31, 1996 GeoCities records 15 million hits in a single day&rdquo;</li>
</ul>
<h2>What was at Area51 that December</h2>
<p>Its page pointed to homesteaders by address: &ldquo;Area51/2632 Gillian Anderson lets her hair down.&rdquo; and, at Area51/1125, &ldquo;the Concise Star Trek Episode Guide&rdquo;. There was an Area51 Bookstore.</p>
<h2>The end</h2>
<p>GeoCities &ldquo;was discontinued on October 26, 2009&rdquo;. The Internet Archive ran special crawls from July to October of that year, and that is why any of it can still be read.</p>''',
  source='<p>Read them: the Area51 page as kept on 20 December 1996, ' + L('https://web.archive.org/web/19961220171417/http://www.geocities.com:80/Area51/', 'web.archive.org') + '; the neighborhood directory, ' + L('https://web.archive.org/web/19961219233921/http://www.geocities.com:80/homestead/homedir.html', 'web.archive.org') + '; the milestones, ' + L('https://web.archive.org/web/19961220171239/http://www.geocities.com:80/BHI/chron.html', 'web.archive.org') + '; the Archive on its GeoCities collection, ' + L('https://archive.org/web/geocities.php') + '.</p><p>The pages are marked &ldquo;&copy; 1995,1996 GeoCities. All rights reserved&rdquo;, so they are quoted here and not copied. No neighborhood called Newcomers is in the 1996 directory.</p>')

site(dir='urania', name='carol.ltc', title="Urania's Mirror", skin='night', layout='gallery', kicker='Star charts, London, 1825',
  sub='Thirty-two cards of the constellations, coloured by hand. Six of them.',
  intro=['Published in London by Samuel Leigh, at 18 Strand, in 1825, to go with Jehoshaphat Aspin&rsquo;s <i>A Familiar Treatise on Astronomy</i>. Each card was engraved by Sidney Hall.',
         'In the second edition the cards are &ldquo;perforated with holes for each star, sized to reflect the relative magnitude of the stars&rdquo;: hold one to the light and the constellation shines through.'],
  plates=[('ursa-major.jpg', 'A bear, with the stars of the Great Bear on it', 'Plate 9', 'Ursa Major. The Library of Congress describes it: &ldquo;Astronomical chart showing a bear forming the constellation.&rdquo;'),
          ('draco.jpg', 'A dragon coiled round a small bear', 'Plate 1', 'Draco and Ursa Minor.'),
          ('taurus.jpg', 'A bull', 'Plate 17', 'Taurus.'), ('gemini.jpg', 'Twins with a lyre and a club', 'Plate 18', 'Gemini.'),
          ('leo.jpg', 'Two lions, a large and a small', 'Plate 20', 'Leo Major and Leo Minor.'), ('scorpio.jpg', 'A scorpion', 'Plate 23', 'Scorpio.')],
  notes=['The set&rsquo;s advertisement credited the design to &ldquo;the ingenuity of a young Lady&rdquo;. It was later identified as the work of the Reverend Richard Rouse Bloxam.',
         'The first edition, also 1825, showed only the stars of the pictured constellation.',
         'Some of the cards are titled for constellations that star maps no longer carry, among them Taurus Poniatowski, Quadrans Muralis, Custos Messium and Telescopium Herschilii.'],
  source='<p>The cards are at the Library of Congress, Prints &amp; Photographs Division: ' + L('https://www.loc.gov/pictures/item/2013645050/') + '. &ldquo;No known restrictions on publication in the U.S.&rdquo; These pictures are restorations of the Library&rsquo;s scans by Adam Cuerden, released into the public domain, from Wikimedia Commons.</p>')

site(dir='roswell', name='roswell.ltc', title='The Roswell Report', skin='night', layout='spread', kicker='United States Air Force, 1997',
  sub='What the Air Force itself printed about Roswell: <i>Case Closed</i>, 232 pages, in the public domain.',
  intro=['In 1994 the Air Force looked into the Roswell story, in answer to a General Accounting Office inquiry &ldquo;initiated at the request of New Mexico Congressman Steven Schiff&rdquo;. Its finding: what was recovered near Roswell in July 1947 was &ldquo;debris from an Army Air Forces balloon-borne research project code named Mogul&rdquo;.',
         'This second volume, of 1997, takes up the later stories of bodies. It ties them to &ldquo;anthropomorphic dummies carried aloft by high altitude balloons&rdquo; in two projects of the 1950s, High Dive and Excelsior. Believe it or don&rsquo;t; this is the document.'],
  plates=[('cover.jpg', 'The report\'s cover: THE ROSWELL REPORT, CASE CLOSED', 'The cover', 'Headquarters United States Air Force. The foreword is signed by Sheila E. Widnall, Secretary of the Air Force.'),
          ('mogul.jpg', 'A drawing of a long train of balloons and reflectors', 'Fig. 3', 'A Project Mogul balloon train &ldquo;similar to one found on a ranch 75 miles northwest of Roswell, N.M. in June 1947&rdquo;.'),
          ('dummies.jpg', 'A page with two photographs of test dummies', 'Figs. 21 and 22', '&ldquo;Sierra Sam&rdquo; and the Alderson Laboratories dummies, dropped from balloons to test parachutes.'),
          ('alderson.jpg', 'A page with a photograph of dummies seated in a row', 'Fig. 72', 'Alderson dummies. The report sets witnesses&rsquo; descriptions beside them.')],
  notes=['The newspaper that started it, the Roswell Daily Record of 8 July 1947, was headed &ldquo;RAAF Captures Flying Saucer On Ranch in Roswell Region&rdquo;.',
         'Project Blue Book, the Air Force&rsquo;s study of sightings: &ldquo;From 1947 to 1969, a total of 12, 618 sightings were reported to Project BLUE BOOK. Of these 701 remain &lsquo;Unidentified.&rsquo;&rdquo;',
         'Blue Book was closed on 17 December 1969. Its files are at the National Archives, on 94 rolls of microfilm.'],
  source='<p>Read the whole report: ' + L('https://archive.org/details/AFD-101027-030') + '. Blue Book at the National Archives: ' + L('https://www.archives.gov/research/military/air-force/ufos') + '.</p><p>A publication of the United States Air Force, and so in the public domain. The interview transcripts in its Appendix C belong to others and are not shown.</p>')

site(dir='goddard', name='starbase.ltc', title='A Method of Reaching Extreme Altitudes', skin='night', layout='gallery', kicker='Robert H. Goddard, Smithsonian Institution, 1919',
  sub='The paper that worked out the rocket, with its plates.',
  intro=['Goddard, of Clark College in Worcester, Massachusetts, wanted a way of &ldquo;raising recording apparatus beyond the range for sounding balloons (about 20 miles)&rdquo;. The Smithsonian paid for the work with &ldquo;A grant of $5,000 from the Hodgkins Fund&rdquo;.',
         'An ordinary rocket, he found, used &ldquo;only 2 per cent&rdquo; of its powder&rsquo;s energy. With smokeless powder in steel chambers and tapered nozzles he measured &ldquo;over 64 per cent&rdquo;, and the gases left at &ldquo;slightly under 8,000 ft./sec.&rdquo;'],
  plates=[('title.jpg', 'The title page of the paper', 'The title', 'Smithsonian Miscellaneous Collections, volume 71, number 2. Publication 2540.'),
          ('page2.jpg', 'A page of text', 'Page 2', 'Where he reports firing the chambers &ldquo;in vacuo&rdquo;: the push is real, and is not a push against the air.'),
          ('plate1.jpg', 'Photographs of steel chambers and a test stand', 'Plate 1', 'The apparatus.'),
          ('plate6.jpg', 'Photographs of a test frame in a field and a steel apparatus', 'Plate 6', 'Printed on its side in the volume.')],
  notes=['He calculated that one pound could be raised to 35, 72 and 232 miles from starting weights of 3.6 to 12.6, 5.1 to 24.3 and 9.8 to 89.6 pounds.',
         'The aside that made the newspapers: an extreme altitude could be proved by sending &ldquo;the smallest mass of flash powder possible to the dark surface of the moon&rdquo;. He tested Victor flash powder, and it was seen &ldquo;at a distance of 2.24 miles&rdquo;.'],
  source='<p>Read the whole paper in the bound volume: ' + L('https://archive.org/details/smithsonianmisce711921smit') + ' (it begins at leaf 519). Goddard&rsquo;s own typescript, with photographs pasted in: ' + L('https://archive.org/details/methodreachinge00Godd') + '.</p><p>Published in the United States in 1919: in the public domain. Scans by Smithsonian Libraries.</p>')

site(dir='comets', name='comet.lit', title='The World of Comets', skin='night', layout='spread', kicker='Am&eacute;d&eacute;e Guillemin, London, 1877',
  sub='A book of comets as they were drawn before they could be photographed well.',
  intro=['Written by Am&eacute;d&eacute;e Guillemin and &ldquo;Translated and edited by James Glaisher, F.R.S.&rdquo; It was current science when it was printed: it covers Donati&rsquo;s comet of 1858 and Coggia&rsquo;s of 1874.'],
  plates=[('frontispiece.jpg', 'A comet with a wide curved tail, on black', 'Frontispiece', 'The Great Comet of 1861, as drawn by Warren De La Rue on 2 July, with his telescope of 13 inches aperture.'),
          ('bayeux.jpg', 'A page with a drawing of men pointing at a comet, from a tapestry', 'Fig. 3', '&ldquo;Halley&rsquo;s Comet on its apparition in 1066. From the Bayeux Tapestry.&rdquo;'),
          ('nuremberg.jpg', 'A page with a small woodcut of a comet', 'Fig. 4', '&ldquo;Halley&rsquo;s Comet in 684. Fac-simile of a drawing in the Chronicle of Nuremberg.&rdquo;'),
          ('six-tails.jpg', 'A page with a comet whose tail fans into six', 'Fig. 28', '&ldquo;Sextuple tail of the comet of 1744, according to Cheseaux.&rdquo; The book calls it a fan with &ldquo;six distinct branches&rdquo;.'),
          ('winnecke.jpg', 'A page with a comet among stars', 'Fig. 31', '&ldquo;Winnecke&rsquo;s comet, June 19, 1868.&rdquo;')],
  notes=['The tapestry, the book says, is &ldquo;attributed to Queen Matilda, wife of William the Conqueror&rdquo;.',
         'Its first two figures are older still: &ldquo;Phenomena of the Year 1000&rdquo;, from Lubienietzki&rsquo;s <i>Theatrum Cometicum</i>, and the comet of 1528 from the work of Ambroise Par&eacute;.'],
  source='<p>Read the whole book: ' + L('https://archive.org/details/worldofcomets00guiluoft') + '. Scanned at the University of Toronto, which marks it not in copyright. Guillemin died in 1893.</p>')

site(dir='pluto', name='pluto.ltc', title='Pluto', skin='night', layout='gallery', kicker='2006 and 2015',
  sub='The vote that renamed it, word for word, and what it looked like when a spacecraft finally got there.',
  intro=['On 24 August 2006, in Prague, the International Astronomical Union voted on what a planet is. The text:'],
  quote='&ldquo;A &lsquo;planet&rsquo; is a celestial body that (a) is in orbit around the Sun, (b) has sufficient mass for its self-gravity to overcome rigid body forces so that it assumes a hydrostatic equilibrium (nearly round) shape, and (c) has cleared the neighbourhood around its orbit.&rdquo;<br><br>&ldquo;Pluto is a &lsquo;dwarf planet&rsquo; by the above definition and is recognized as the prototype of a new category of trans-Neptunian objects.&rdquo;',
  plates=[('heart.jpg', 'Pluto, with a pale heart-shaped plain', '13 July 2015', 'The day before New Horizons&rsquo; closest approach.'),
          ('color.jpg', 'Pluto in strong reds, blues and whites', '14 July 2015', 'Blue, red and infrared pictures combined, to bring out differences in the surface.'),
          ('mountains.jpg', 'Mountains and a plain at the edge of Pluto, under haze', '15 minutes after', 'Looking back toward the Sun: &ldquo;mountains up to 11,000 feet (3,500 meters) high&rdquo; beside a frozen plain.'),
          ('crescent.jpg', 'Pluto as a thin crescent', 'Leaving', 'The far side, lit from behind.')],
  notes=['The resolution passed &ldquo;with 237 votes in favour, 157 against and 17 abstentions&rdquo;. More than 2,500 astronomers were at the assembly.',
         'A footnote to it reads: &ldquo;The eight planets are: Mercury, Venus, Earth, Mars, Jupiter, Saturn, Uranus, and Neptune.&rdquo;',
         'The first members of the new category were &ldquo;Ceres, Pluto and 2003 UB313 (temporary name)&rdquo;.'],
  source='<p>Pictures: NASA/Johns Hopkins University Applied Physics Laboratory/Southwest Research Institute, from ' + L('https://images.nasa.gov/details/PIA19952') + ' and beside it. NASA&rsquo;s pictures are not under copyright in the United States.</p><p>The resolution: ' + L('https://www.iau.org/IAU/Iau/News/PR2006/iau-2006-general-assembly-resolution-votes.aspx', 'iau.org, press release iau0603') + '. Credit: IAU.</p>')

site(dir='sikorsky', name='helo.ltc', title='Direct Lift Aircraft', skin='night', layout='gallery', kicker='United States Patent 1,994,488',
  sub='Igor Sikorsky&rsquo;s helicopter, as he drew it for the Patent Office. Filed 27 June 1931, granted 19 March 1935.',
  intro=['Its first claim describes the machine nearly every helicopter since has been: &ldquo;a vertical lift propeller connected to a torque compensating propeller, said vertical lift propeller having hinged blades adapted to freely oscillate about the hinges&rdquo;. One big rotor to lift, and a small one at the tail to stop the body spinning the other way.'],
  plates=[('sheet1.png', 'Patent drawing: a helicopter from the side', 'Sheet 1 of 9', 'The whole machine.'), ('sheet2.png', 'Patent drawing: the rotor head and controls', 'Sheet 2', 'The rotor head.'),
          ('sheet3.png', 'Patent drawing: a detail of the controls', 'Sheet 3', 'A detail.'),
          ('manual.jpg', 'The cover of a 1943 recognition manual', 'For spotters, 1943', 'The War and Navy Departments&rsquo; <i>Recognition Pictorial Manual</i>, FM 30-30: silhouettes of aircraft from three sides.'),
          ('b17.jpg', 'Silhouettes and photographs of a B-17 bomber', 'A page of it', 'The B-17: &ldquo;Designed for high altitude, daytime precision bombing of restricted targets&rdquo;.')],
  notes=['The patent was assigned to the Sikorsky Aircraft Corporation.',
         'The 1943 manual has no helicopters in it. Its one mention is in the glossary, where a shaft is what &ldquo;drives the propeller or rotor (of a helicopter)&rdquo;.'],
  source='<p>The patent: ' + L('https://patents.google.com/patent/US1994488A/en') + '. The text and drawings of a United States patent are free to reproduce.</p><p>The manual: ' + L('https://archive.org/details/Fm30-30') + '. A work of the United States government.</p>')

site(dir='primer', name='teach.ltc', title='The New-England Primer', skin='paper', layout='gallery', kicker='Boston, 1777',
  sub='The book New England learned to read from, an alphabet in rhymes.',
  intro=['&ldquo;The New-England Primer improved for the more easy attaining the true reading of English.&rdquo; Printed in Boston by Edward Draper in 1777. These pages are from that edition as it was reprinted in the 1840s.',
         'It runs from &ldquo;In Adam&rsquo;s Fall / We sinned all.&rdquo; to &ldquo;Zaccheus he / Did climb the Tree / Our Lord to see.&rdquo;'],
  plates=[('title.jpg', 'The title page: The New-England Primer Improved, Boston, 1777', 'The title', 'Printed by Edward Draper, at his printing-office in Newbury-Street.'),
          ('alphabet.jpg', 'Woodcuts and rhymes for the letters A to F', 'A to F', '&ldquo;Heaven to find, / The Bible Mind.&rdquo;'),
          ('whales.jpg', 'Woodcuts and rhymes for the letters T to Z', 'T to Z', '&ldquo;Whales in the Sea, / GOD&rsquo;s Voice obey.&rdquo; &ldquo;Xerxes did die, / And so must I.&rdquo;'),
          ('prayer.jpg', 'A page of verses for children', 'Evening', '&ldquo;Now I lay me down to take my sleep&rdquo;.')],
  notes=['It teaches by syllables, from &ldquo;Words of two Syllables&rdquo; up to &ldquo;Words of six Syllables&rdquo;.',
         'A catechism for small children follows: &ldquo;Who was the first man? Adam. Who was the first woman? Eve. &hellip; Who was in the Whale&rsquo;s Belly? Jonah.&rdquo;',
         'The reprint&rsquo;s publisher quotes a Boston almanac of 1691 advertising &ldquo;a Second Impression of the New England Primer enlarged&rdquo;, the earliest notice of the book he could find.'],
  source='<p>Read the whole book: ' + L('https://archive.org/details/newenglandprimer00west') + '. Scanned at the University of Pittsburgh. In the public domain by its date.</p>')

site(dir='firstpage', name='hello.lit', title='The First Web Page', skin='paper', mono=True, kicker='CERN, Geneva, 1990 to 1993',
  sub='What it said, what the first list of HTML tags said, and the day the web was given away.',
  body='''<h2>The page</h2>
<p>Its title was &ldquo;The World Wide Web project&rdquo;, and it began:</p>
<blockquote>&ldquo;The WorldWideWeb (W3) is a wide-area hypermedia information retrieval initiative aiming to give universal access to a large universe of documents.&rdquo;</blockquote>
<p>Under that, a short menu: &ldquo;What&rsquo;s out there?&rdquo;, &ldquo;Help&rdquo;, &ldquo;Software Products&rdquo;, &ldquo;Technical&rdquo;, &ldquo;Bibliography&rdquo;, &ldquo;People&rdquo;, &ldquo;History&rdquo;.</p>
<p>Its source has no &lt;html&gt; tag. It starts with &lt;HEADER&gt;, a &lt;TITLE&gt;, and &lt;NEXTID N="55"&gt;.</p>
<p>The copy that survives is not the first version. It mentions &ldquo;November&rsquo;s W3 news&rdquo; and matches a copy dated 3 November 1992.</p>
<h2>&ldquo;HTML Tags&rdquo;</h2>
<blockquote>&ldquo;This is a list of tags used in the HTML language. Each tag starts with a tag opener (a less than sign) and ends with a tag closer (a greater than sign).&rdquo;</blockquote>
<blockquote>&ldquo;The names of tags and attributes are not case sensitive: they may be in lower, upper, or mixed case with exactly the same meaning.&rdquo;</blockquote>
<p>Of TITLE it says: &ldquo;There should only be one title in any node. It should identify the content of the node in a fairly wide context, and should ideally fit on one line.&rdquo; Of NEXTID: &ldquo;Obsolete: NeXT Browser only. May be ignored.&rdquo;</p>
<h2>30 April 1993</h2>
<p>The World Wide Web Consortium&rsquo;s history has this entry for the day: &ldquo;Date on the declaration by CERN&rsquo;s directors that WWW technology would be freely usable by anyone, with no fees being payable to CERN. A milestone document.&rdquo;</p>
<p>CERN quotes the statement so: &ldquo;CERN relinquishes all intellectual property rights to this code, both source and binary and permission is given to anyone to use, duplicate, modify and distribute it.&rdquo; Another CERN page words it a little differently, and the scan could not be read to settle it.</p>
<p>It was addressed &ldquo;to whom it may concern&rdquo;. What it gave away was the software: the first browser for a terminal, the first server, and their shared code.</p>
<h2>Who and where</h2>
<p>&ldquo;Tim Berners-Lee, a British scientist, invented the World Wide Web (WWW) in 1989, while working at CERN.&rdquo; The first server was his NeXT computer: &ldquo;The first web server was nxoc01.cern.ch, later called info.cern.ch&rdquo;.</p>''',
  source='<p>The page, restored by CERN in 2013: ' + L('http://info.cern.ch/hypertext/WWW/TheProject.html') + '. The 1992 copies: ' + L('https://www.w3.org/History/19921103-hypertext/hypertext/WWW/TheProject.html', 'w3.org/History/19921103-hypertext') + '. The statement: ' + L('https://cds.cern.ch/record/1164399') + '. CERN on it: ' + L('https://home.cern/science/computing/the-birth-of-the-web/licensing-web/') + '.</p><p>The pages carry no license of their own, so they are quoted here and not copied.</p>')

site(dir='dickinson', name='poems.ltc', title='Poems by Emily Dickinson', skin='paper', layout='gallery', kicker='Boston, Roberts Brothers, 1890',
  sub='Three poems as they were first printed, four years after she died.',
  verses=[('', 'This is my letter to the world,\nThat never wrote to me, &mdash;\nThe simple news that Nature told,\nWith tender majesty.\n\nHer message is committed\nTo hands I cannot see;\nFor love of her, sweet countrymen,\nJudge tenderly of me!'),
          ('', 'I never saw a moor,\nI never saw the sea;\nYet know I how the heather looks,\nAnd what a wave must be.\n\nI never spoke with God,\nNor visited in heaven;\nYet certain am I of the spot\nAs if the chart were given.'),
          ('The Chariot (first stanza)', 'Because I could not stop for Death,\nHe kindly stopped for me;\nThe carriage held but just ourselves\nAnd Immortality.')],
  plates=[('title.jpg', 'The title page: Poems by Emily Dickinson', 'The title', '&ldquo;Edited by two of her friends, Mabel Loomis Todd and T. W. Higginson.&rdquo;'),
          ('letter.jpg', 'The page with This is my letter to the world', 'The prelude', 'As printed.'),
          ('chariot.jpg', 'The page headed The Chariot', 'Page 138', '&ldquo;The Chariot&rdquo;. The titles, the preface says, &ldquo;have been assigned, almost invariably, by the editors.&rdquo;')],
  notes=['From Higginson&rsquo;s preface: &ldquo;Miss Dickinson was born in Amherst, Mass., Dec. 10, 1830, and died there May 15, 1886.&rdquo;',
         'The verses were &ldquo;produced absolutely without the thought of publication&rdquo;. &ldquo;It was with great difficulty that she was persuaded to print, during her lifetime, three or four poems.&rdquo;',
         'He calls her &ldquo;A recluse by temperament and habit, literally spending years without setting her foot beyond the doorstep&rdquo;, and says, &ldquo;I saw her but twice face to face&rdquo;.'],
  source='<p>Read the whole book: ' + L('https://archive.org/details/poemssucc00dickrich') + '. Scanned at the University of California. Published in 1890 and in the public domain. This is the 1890 text; later editions that restore her own punctuation are still in copyright.</p>')

site(dir='hamburg', name='hallo.ltc', title='Hamburg, um 1895', skin='paper', layout='folio', kicker='Photochrom prints, about 1890 to 1900',
  sub='Hamburg in colour before colour photography: five prints and a map.',
  intro=['Photochroms were made from black-and-white negatives and printed in colour from stones, one for each tint. The Library of Congress dates these between about 1890 and about 1900.'],
  plates=[('jungfernstieg.jpg', 'A busy street by the water, with carriages and trees', 'Jungfernstieg', 'At ten in the morning. Print number 16413.'),
          ('arcade.jpg', 'Arcades along a canal', 'Alsterarkaden', 'The Alster Arcade.'), ('docks.jpg', 'Sailing ships crowded in a harbour', 'Hafen', 'Docks and shipping.'),
          ('landing.jpg', 'Landing stages on a wide river', 'St. Pauli Landungsbr&uuml;cken', 'The landing bridge near St. Paul&rsquo;s.'),
          ('tower.jpg', 'The city seen from a height across the harbour', 'Vom Turm', 'Hamburg from the Watch Tower.'),
          ('plan.jpg', 'A coloured map of Hamburg and Altona', 'Plan von Hamburg-Altona', 'From <i>Meyers Konversations-Lexikon</i>, fourth edition, volume 8, Leipzig, 1890. Its index of streets begins at ABC-Stra&szlig;e and has an entry for the &ldquo;Grenze zwischen Hamb. u. Altona&rdquo;.')],
  notes=['The English titles come from the Detroit Publishing Company&rsquo;s catalogue of 1905, which sold the prints in America.'],
  source='<p>The prints: Library of Congress, Prints &amp; Photographs Division, Photochrom Collection, ' + L('https://www.loc.gov/pictures/item/2002713681/') + ' and beside it. &ldquo;No known restrictions on publication.&rdquo;</p><p>The map: ' + L('https://archive.org/details/meyerskonversati08meye') + ', scanned at the University of Toronto. In the public domain.</p>')

site(dir='franklin', name='quotes.ltc', title='Poor Richard', skin='paper', layout='gallery', kicker='Benjamin Franklin, Philadelphia, 1753',
  sub='Where the sayings came from: an almanack, and the speech he made of its proverbs.',
  intro=['Franklin published his almanack as &ldquo;Richard Saunders, Philom.&rdquo; and filled the gaps between the calendar with proverbs. Later he strung them into a speech by &ldquo;a plain, clean old man, with white locks&rdquo;, Father Abraham, who is asked what he thinks of the times and their heavy taxes. These are from that speech, <i>The Way to Wealth</i>, in an edition of 1795.'],
  sayings=['God helps them that help themselves, as poor Richard says.', 'Do not squander time, for that is the stuff life is made of, as poor Richard says.',
           'The sleeping fox catches no poultry, and &hellip; there will be sleeping enough in the grave.', 'Lost time is never found again; and what we call time enough always proves little enough.',
           'A little neglect may breed great mischief: for want of a nail, the shoe was lost; for want of a shoe, the horse was lost; and, for want of a horse, the rider was lost.',
           'Three removes is as bad as a fire: and again; keep thy shop, and thy shop will keep thee.'],
  plates=[('almanack.jpg', 'The worn title page of an almanack for 1753', 'The almanack', '&ldquo;Poor Richard improved&rdquo;, for the year 1753. &ldquo;Printed and Sold by B. Franklin, and D. Hall.&rdquo;'),
          ('anatomy.jpg', 'A page with a figure of a man ringed by the signs of the zodiac', 'Its second page', 'The anatomy of man&rsquo;s body as governed by the twelve constellations, a page almanacks always had.'),
          ('wealth.jpg', 'The title page: The Way to Wealth, Paris', 'The speech', '<i>The Way to Wealth; or, Poor Richard improved</i>. Paris, 1795, in English with a French translation.')],
  notes=['The almanack was &ldquo;Fitted to the Latitude of forty Degrees, and a Meridian of near five Hours West from London&rdquo;.',
         'The 1795 editor: &ldquo;Franklin for many years published the Pensylvania almanack, called poor Richard Saunders, and furnished it with various sentences and proverbs, which had principal relation to the topics of industry, attention to one&rsquo;s own business, and frugality.&rdquo;'],
  source='<p>The almanack: ' + L('https://archive.org/details/gvr-ps749-a2-1753_202010') + ', from Gettysburg College. The speech: ' + L('https://archive.org/details/waytowealthorpoo00fran') + ', from the University of California. Both in the public domain.</p>')

site(dir='gutenberg', name='books.ltc', title='eBook #1', skin='paper', mono=True, kicker='Project Gutenberg, 1971',
  sub='The first book anyone typed into a computer to give away, and why.',
  body='''<p>In Michael Hart&rsquo;s own account:</p>
<blockquote>&ldquo;Project Gutenberg began in 1971 when Michael Hart was given an operator&rsquo;s account with $100,000,000 of computer time in it by the operators of the Xerox Sigma V mainframe at the Materials Research Lab at the University of Illinois.&rdquo;</blockquote>
<blockquote>&ldquo;An hour and 47 minutes later, he announced that the greatest value created by computers would not be computing, but would be the storage, retrieval, and searching of what was stored in our libraries.&rdquo;</blockquote>
<blockquote>&ldquo;He then proceeded to type in the &lsquo;Declaration of Independence&rsquo; and tried to send it to everyone on the networks&rdquo;.</blockquote>
<p>His reason: anything that can be entered into a computer can be reproduced indefinitely. He called it Replicator Technology.</p>
<p>It is still number 1 in the catalogue: &ldquo;This etext was produced by Michael S. Hart.&rdquo; Release date, 1 December 1971. Here is what he typed.</p>
<h2>The text</h2>
<pre>%DECLARATION%</pre>''',
  source='<p>The book: ' + L('https://www.gutenberg.org/ebooks/1') + '. Hart&rsquo;s account, &ldquo;The History and Philosophy of Project Gutenberg&rdquo; (1992): ' + L('https://www.gutenberg.org/about/background/history_and_philosophy.html') + '.</p><p>The Declaration is in the public domain. Hart&rsquo;s account is quoted in part. The date often given for the typing, 4 July 1971, is not on either page.</p>')

site(dir='angler', name='bob.ltc', title='The Compleat Angler', skin='field', layout='spread', kicker='Izaak Walton and Charles Cotton; this edition, 1897',
  sub='&ldquo;The Contemplative Man&rsquo;s Recreation&rdquo;: the fishing book that has never been out of print.',
  intro=['It was first advertised in a London newspaper in May 1653: &ldquo;The Compleat Angler, or the Contemplative Man&rsquo;s Recreation, being a discourse of Fish and Fishing, not unworthy the perusal of most Anglers&rdquo;. &ldquo;Written by Iz. Wa.&rdquo;',
         'This is the edition of 1897, edited by Richard Le Gallienne and drawn by Edmund H. New, who went along the rivers Lea and Dove to draw it. Le Gallienne counted it the book&rsquo;s hundred and twenty-first printing.'],
  quote='&ldquo;We may say of angling, as Dr. Boteler said of strawberries, &lsquo;Doubtless God could have made a better berry, but doubtless God never did;&rsquo; and so (if I might be judge) &lsquo;God never did make a more calm, quiet, innocent recreation than angling.&rsquo;&rdquo;',
  plates=[('title.jpg', 'The title page, in red and black', 'The title', 'John Lane, The Bodley Head, London and New York.'),
          ('bruce-castle.jpg', 'A pen drawing of an old house with a tower', 'On the Lea', 'Bruce Castle, Tottenham, by Edmund H. New.'),
          ('recreation.jpg', 'A page of the book', 'The passage', 'The page with the strawberries.'),
          ('quiet.jpg', 'The last page of the first part, with a small drawing of a bird', 'The end of Part I', '&ldquo;Study to be quiet.&rdquo;')],
  notes=['Of the fish in the drawings: &ldquo;they have been studied alive and dead; alive, in their element, for there alone can their varied motions be learnt; and dead, that their form might be more correctly given.&rdquo;',
         'The second edition, the editor says, is &ldquo;really the first of the book as we know it to-day&rdquo;: Walton had made it longer by at least a third.'],
  source='<p>Read the whole book: ' + L('https://archive.org/details/compleatangler00walt') + '. Scanned at Boston College. Published in 1897 and in the public domain in the United States.</p>')

site(dir='farmer', name='recipes.ltc', title='The Boston Cooking-School Cook Book', skin='field', layout='gallery', kicker='Fannie Merritt Farmer, Boston, 1896',
  sub='The first edition of the book that made American recipes measure things. Two of them, as printed.',
  intro=['Her rule was the level measure: &ldquo;A cupful is measured level. &hellip; A tablespoonful is measured level. A teaspoonful is measured level.&rdquo; And for anything smaller: &ldquo;Less than one-eighth of a teaspoonful is considered a few grains.&rdquo;'],
  recipes=[('Brownies', ['&#8531; cup butter.', '&#8531; cup powdered sugar.', '&#8531; cup Porto Rico molasses.', '1 egg well beaten.', '&#8542; cup bread flour.', '1 cup pecan meat cut in pieces.'],
            'Mix ingredients in order given. Bake in small, shallow fancy cake tins, garnishing top of each cake with one-half pecan.', 'Page 424. There is no chocolate in them.'),
           ('Boston Baked Beans', [], 'They begin: &ldquo;Pick over one quart pea beans, cover with cold water, and soak over night.&rdquo;', 'Page 211. The rest is on the page below.')],
  plates=[('title.jpg', 'The title page', 'The title', '&ldquo;By Fannie Merritt Farmer, Principal of the Boston Cooking-School.&rdquo; Little, Brown, and Company, 1896.'),
          ('brownies.jpg', 'Page 424: Walnut Cake, Spanish Cake, Cup Cake, Brownies', 'Page 424', 'The Brownies are at the foot.'),
          ('beans.jpg', 'Page 211, with Boston Baked Beans at the foot', 'Page 211', 'Boston Baked Beans.')],
  notes=['It is dedicated &ldquo;To Mrs. William B. Sewall, President of the Boston Cooking-School, in appreciation of her helpful encouragement and untiring efforts in promoting the work of scientific cookery, which means the elevation of the human race&rdquo;.',
         '&ldquo;Water boils at 212&deg; F. (sea level), and simmers at 185&deg; F.&rdquo;'],
  source='<p>Read the whole book: ' + L('https://archive.org/details/bostoncookingsc00collgoog') + '. Harvard&rsquo;s copy. Published in 1896, and its author died in 1915: in the public domain everywhere. The quantities here were read from the page, not from its machine reading, which gets fractions wrong.</p>')

site(dir='seeds', name='garden.ltc', title='Seed Catalogs', skin='field', layout='gallery', kicker='1884 to 1908, and a map of 1960',
  sub='What came in the post every winter, and the map that tells you what will live.',
  intro=['These covers are from the Henry G. Gilbert Nursery and Seed Trade Catalog Collection at the United States National Agricultural Library, which has kept the catalogs American gardeners ordered from.'],
  plates=[('dreer-1884.jpg', 'An engraved cover with a girl in a garden', '1884', '<i>Dreer&rsquo;s Garden Calendar</i>. Henry A. Dreer, Philadelphia.'),
          ('guide-1892.jpg', 'A cover of large red and white petunias', '1892', '<i>Garden &amp; Greenhouse Guide</i>. Peter Henderson &amp; Co., New York.'),
          ('roses-1893.jpg', 'A cover with a large pink rose', '1893', '<i>Our New Guide to Rose Culture</i>. The Dingee &amp; Conard Co., West Grove, Pennsylvania.'),
          ('alneer-1896.jpg', 'A cover crowded with a woman, melons, corn and flowers', '1896', 'Alneer Brothers&rsquo; illustrated catalogue &ldquo;of everything for the flower and vegetable garden&rdquo;. Rockford, Illinois.'),
          ('thorburn-1908.jpg', 'A plain tan cover with a wreath of asters', '1908', '<i>Thorburn&rsquo;s Seeds</i>. J. M. Thorburn &amp; Co., New York.'),
          ('map-1960.jpg', 'A blue and black booklet cover: Plant Hardiness Zone Map', '1960', 'The first <i>Plant Hardiness Zone Map</i>, &ldquo;Issued May 1960&rdquo; by the Agricultural Research Service. Price, 15 cents.')],
  notes=['The 1960 map had ten zones, from Zone 1, &ldquo;below &minus;50&deg; F.&rdquo;, to Zone 10, &ldquo;30&deg; to 40&deg; F.&rdquo;',
         'The map now in use, of 2023, &ldquo;is based on the average annual extreme minimum winter temperature, displayed as 10-degree F zones and 5-degree F half zones&rdquo;, from the weather of 1991 to 2020.',
         'It has two zones the first did not: &ldquo;Zones 12 and 13 have been introduced for regions with average annual extreme minimum temperatures above 50 degrees and 60 degrees F, respectively. They appear only on the maps for Hawaii and Puerto Rico.&rdquo;'],
  source='<p>The catalogs: ' + L('https://archive.org/details/dreersgardencale1884henr') + ' and the rest of the collection at the Internet Archive. &ldquo;The contributing institution believes that this item is not in copyright.&rdquo; The 1960 booklet: ' + L('https://archive.org/details/planthardinesszo814unit') + '.</p><p>The 2023 map is not shown, because it may only be copied whole and unaltered: ' + L('https://planthardiness.ars.usda.gov/') + '.</p>')

site(dir='cats', name='cats.ltc', title='Our Cats and All About Them', skin='field', layout='spread', kicker='Harrison Weir, Tunbridge Wells, 1889',
  sub='By the man who held the first cat show, with his own drawings.',
  intro=['Weir was President of the National Cat Club. He held the first cat show at the Crystal Palace in July 1871, and wrote down why:'],
  quote='&ldquo;That is why I instituted this Cat Show; I wish every one to see how beautiful a well-cared-for cat is, and how docile, gentle, and &mdash; may I use the term? &mdash; cossetty.&rdquo;',
  plates=[('title.jpg', 'The title page, with a drawing of a cat\'s face', 'The title', '&ldquo;Their varieties, habits, and management; and for show, the standard of excellence and beauty; described and pictured.&rdquo;'),
          ('poster.jpg', 'A black cat\'s head above the opening of the book', 'The poster', 'The black cat&rsquo;s head he drew for the bill announcing the first show, made smaller.'),
          ('siamese.jpg', 'A drawing of a Siamese cat\'s head and shoulders', 'Page 79', 'A properly marked Siamese. &ldquo;None deserve more attention than &lsquo;The Royal Cat of Siam.&rsquo;&rdquo;'),
          ('manx.jpg', 'A drawing of a tabby kitten with no tail', 'Page 83', 'Mr. Thomas&rsquo;s brown tabby Manx kitten.'),
          ('first-show.jpg', 'A drawing of a striped cat', 'Page 13', 'A tabby. &ldquo;The tabby cat is doubtless one of, if not the most common of colours.&rdquo;')],
  notes=['The dedication: &ldquo;To my dear wife, I dedicate this book, in token of my appreciation of her gentle and tender kindness towards all animal life, more particularly &lsquo;the cat.&rsquo;&rdquo;',
         'Prizewinners are pictured by name, among them &ldquo;Mr. A. A. Clarke&rsquo;s extremely beautiful White Persian She-Cat, &lsquo;Miss Whitey&rsquo;&rdquo; and &ldquo;Miss F. Moore&rsquo;s Long-haired Kitten, &lsquo;Dinah&rsquo;&rdquo;.'],
  source='<p>Read the whole book: ' + L('https://archive.org/details/ourcatsallaboutt00weir') + '. Scanned at North Carolina State University. Weir wrote and drew it and died in 1906: in the public domain everywhere.</p>')

site(dir='quilts', name='quilts.lit', title='Quilts: Their Story and How to Make Them', skin='field', layout='gallery', kicker='Marie D. Webster, 1915',
  sub='The first whole book about American quilts, by a woman who designed them.',
  intro=['Published by Doubleday, Page &amp; Company in 1915. These plates are from a reprint of 1948. Her own designs were flowers, cut out and sewn on: &ldquo;applied patchwork&rdquo;.'],
  plates=[('poppy.jpg', 'A quilt with red poppies round a square', 'Poppy', '&ldquo;This is applied patchwork and therefore much more easily made than pieced work; very simple quilting gives prominence to the design.&rdquo;'),
          ('sunflower.jpg', 'A quilt with a border of tall sunflowers', 'The Sunflower Quilt', '&ldquo;The border is harmonious, suggesting a firm foundation for the stems. The quilting in the centre is a design of spider webs, leaves and flowers.&rdquo;'),
          ('morning-glory.jpg', 'A quilt with a wreath of pink morning glories', 'Morning Glory', '&ldquo;It must be &lsquo;early to bed and early to rise&rsquo; for the child who would see the sweet morning glory in all its loveliness.&rdquo;')],
  notes=['She quotes an older writer: &ldquo;Sometimes several quilts were set up, and I know of a ten days&rsquo; quilting bee in Narragansett in 1752.&rdquo;',
         'What the pioneers gathered for: &ldquo;corn huskings, wool shearings, apple parings, sugar boilings, and quilting bees.&rdquo;',
         'The book ends with a long list of the names of patterns: Arkansas Traveller, Alabama Beauty, Cross Roads to Texas, Double Irish Chain, Kansas Troubles, Log Cabin, Star of Bethlehem.'],
  source='<p>Read the whole book: ' + L('https://archive.org/details/quiltstheirstory00webs') + '. Scanned at Brigham Young University. In the public domain in the United States. Its author died in 1956, so elsewhere it is free from 2027.</p>')

site(dir='lore', name='cool.ltc', title="What's Cool", skin='plain', mono=True, kicker='Where the net got its manners',
  sub='Four things from before the web, quoted from where they are kept: the first RFC, the first smiley, the rules, and the dictionary.',
  body='''<h2>7 April 1969: Request for Comments 1</h2>
<p>&ldquo;Host Software&rdquo;, by Steve Crocker of UCLA. The first of the notes in which the internet has been worked out ever since. It may be copied whole, and here it is.</p>
<pre>%RFC1%</pre>
<h2>19 September 1982: the smiley</h2>
<p>Posted by Scott E. Fahlman to a bulletin board at Carnegie Mellon. The thread was thought lost, and was recovered from a backup tape on 10 September 2002.</p>
<pre>19-Sep-82 11:44    Scott E  Fahlman             :-)
From: Scott E  Fahlman &lt;Fahlman at Cmu-20c&gt;

I propose that the following character sequence for joke markers:

:-)

Read it sideways.  Actually, it is probably more economical to mark
things that are NOT jokes, given current trends.  For this, use

:-(</pre>
<h2>October 1995: Netiquette Guidelines (RFC 1855)</h2>
<blockquote>&ldquo;A good rule of thumb: Be conservative in what you send and liberal in what you receive. You should not send heated messages (we call these &lsquo;flames&rsquo;) even if you are provoked.&rdquo;</blockquote>
<blockquote>&ldquo;Use mixed case. UPPER CASE LOOKS AS IF YOU&rsquo;RE SHOUTING.&rdquo;</blockquote>
<blockquote>&ldquo;Remember that the recipient is a human being whose culture, language, and humor have different points of reference from your own.&rdquo;</blockquote>
<blockquote>&ldquo;A good rule of thumb would be not to send a file larger than 50 Kilobytes.&rdquo;</blockquote>
<blockquote>&ldquo;Never send chain letters via electronic mail. Chain letters are forbidden on the Internet. Your network privileges will be revoked.&rdquo;</blockquote>
<h2>The Jargon File, version 4.4.7</h2>
<blockquote>&ldquo;newbie: n. [very common; orig. from British public-school and military slang variant of &lsquo;new boy&rsquo;] A Usenet neophyte.&rdquo;</blockquote>
<blockquote>&ldquo;netiquette: n. [Coined by Chuq von Rospach c.1983] [portmanteau, network + etiquette] The conventions of politeness recognized on Usenet&hellip;&rdquo;</blockquote>
<blockquote>&ldquo;emoticon: n. [common] An ASCII glyph used to indicate an emotional state in email or news.&rdquo;</blockquote>
<h2>And the name of this page</h2>
<p>&ldquo;What&rsquo;s Cool?&rdquo; was a link at the foot of every GeoCities page in 1996, beside &ldquo;What&rsquo;s New?&rdquo;. The first &ldquo;What&rsquo;s New&rdquo; page was Mosaic&rsquo;s, at NCSA, in 1993. One of its entries, for 25 June 1993: &ldquo;A Web server has been installed at the Centre Universitaire d&rsquo;Informatique of the University of Geneva.&rdquo;</p>''',
  source='<p>RFC 1: ' + L('https://www.rfc-editor.org/rfc/rfc1.txt') + '. RFC 1855: ' + L('https://www.rfc-editor.org/rfc/rfc1855.txt') + '. Whole RFCs may be reproduced; the IETF Trust says so.</p><p>The smiley, on its author&rsquo;s own page: ' + L('https://www.cs.cmu.edu/~sef/Orig-Smiley.htm') + '. Quoted with credit; it is his.</p><p>The Jargon File, kept by Eric S. Raymond: ' + L('http://www.catb.org/jargon/html/') + '. &ldquo;This document (the Jargon File) is in the public domain, to be freely used, shared, and modified.&rdquo;</p>')

def declaration():
    t = open(os.path.join(raw, 'pg1.txt'), encoding='utf-8').read().replace('\r', '')
    a = t.index('IN CONGRESS, July 4, 1776'); b = t.index('*** END OF THE PROJECT GUTENBERG')
    return html.escape(t[a:b].strip())
def rfc1():
    return html.escape(open(os.path.join(raw, 'rfc1.txt'), encoding='utf-8', errors='replace').read().replace('\r', '').replace('\f', '').strip())

for s in SITES:
    d = os.path.join(out, s['dir']); os.makedirs(d, exist_ok=True)
    theme, skin = SKINS[s['skin']]
    parts = []
    if s.get('intro'): parts.append('<div class="intro">' + ''.join('<p>%s</p>' % p for p in s['intro']) + '</div>')
    if s.get('quote'): parts.append('<blockquote>%s</blockquote>' % s['quote'])
    for head, verse in s.get('verses', []):
        parts.append(('<h2>%s</h2>' % head if head else '') + '<p class="verse">%s</p>' % verse)
    if s.get('sayings'): parts.append('<h2>As Poor Richard says</h2>' + ''.join('<blockquote>&ldquo;%s&rdquo;</blockquote>' % q for q in s['sayings']))
    for name, items, method, note in s.get('recipes', []):
        parts.append('<h2>%s</h2>' % name + ('<ul class="notes">' + ''.join('<li>%s</li>' % i for i in items) + '</ul>' if items else '') + '<p>%s</p><p class="cap">%s</p>' % (method, note))
    if s.get('body'): parts.append(s['body'].replace('%DECLARATION%', declaration() if '%DECLARATION%' in s['body'] else '').replace('%RFC1%', rfc1() if '%RFC1%' in s['body'] else ''))
    if s.get('plates'):
        figs = []
        for f, alt, head, cap in s['plates']:
            shutil.copyfile(os.path.join(pics, s['dir'], f), os.path.join(d, f))
            w, h = Image.open(os.path.join(d, f)).size
            figs.append('<figure><img src="%s" width="%d" height="%d" alt="%s" loading="lazy"><figcaption class="cap"><b>%s</b>%s</figcaption></figure>' % (f, w, h, html.escape(alt, quote=True), head, cap))
        parts.append('<h2>The pictures</h2>\n<div class="%s">\n%s\n</div>' % (s.get('layout', 'gallery'), '\n'.join(figs)))
    if s.get('notes'): parts.append('<h2>From the book itself</h2><ul class="notes">' + ''.join('<li>%s</li>' % n for n in s['notes']) + '</ul>')
    page = '''<!doctype html>
<!-- %s, at %s: one of the first neighborhoods' pages, made over from a real source. Everything stated here was
     checked against that source on 11 November 2026, and what could not be checked is left out or said to be
     unsure. The foot of the page says where the whole of it can be read and whose it is. -->
<html lang="en"%s>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="theme-color" content="%s">
<title>%s</title>
<style>
%s
%s
</style>
</head>
<body>
<p class="k">%s</p>
<h1>%s</h1>
<p class="sub">%s</p>
<hr class="rule">
%s
<div class="src">
%s
</div>
</body>
</html>
''' % (html.unescape(s['title']).upper(), s['name'], ' class="mono"' if s.get('mono') else '', theme, html.escape(html.unescape(s['title'])), BASE, skin, s['kicker'], s['title'], s['sub'], '\n'.join(parts), s['source'])
    open(os.path.join(d, 'index.html'), 'w').write(page)
    print(s['dir'], s['name'], len(page))
