"""Pull chosen stories out of a Gutenberg anthology into a small EPUB3.

    python3 scripts/extract-story.py <anthology.epub> <out.epub> 192,193

Written for Project Gutenberg #25545, "Children's Literature" (public
domain in the USA), whose stories are numbered 190-204 in <h3>. The
sample needs a SHORT public-domain book and that anthology is 54,594
words - six hours of narration - so one or two tales are lifted out of
it instead.

Each story is taken from its <h4> title onwards. What sits between the
section number and that heading is the editors' biographical headnote,
and a stranger pressing play on /try should hear the tale rather than
several hundred words about Andersen's childhood.

Adjust the heading pattern for a different anthology; for an
ordinary single-work EPUB this script is not needed at all.
"""
import re, html, zipfile, sys, os

SRC = sys.argv[1]
OUT = sys.argv[2]
WANT = [int(x) for x in sys.argv[3].split(',')]

z = zipfile.ZipFile(SRC)
s = z.read('EPUB/s04.xhtml').decode('utf-8')
css = z.read('EPUB/css/epub.css').decode('utf-8')

blocks = re.split(r'(?=<h[23][^>]*>\s*(?:19[0-9]|20[0-4])\s*</h[23]>)', s)
stories = {}
for b in blocks[1:]:
    m = re.search(r'<h[23][^>]*>\s*(\d+)\s*</h[23]>', b)
    if not m: continue
    num = int(m.group(1))
    body = b[m.end():]
    # The story begins at its <h4> title. Everything between the section
    # number and that heading is the editors' biographical headnote - a
    # stranger pressing play should hear the tale, not several hundred
    # words about Andersen's childhood.
    t = re.search(r'<h4[^>]*>(.*?)</h4>', body, re.S)
    raw = re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', '', t.group(1))).strip() if t else f'Story {num}'
    # .title() breaks on apostrophes: EMPEROR'S -> Emperor'S
    small = {'a', 'an', 'the', 'and', 'or', 'of', 'in', 'on'}
    words = [w[0] + w[1:].lower() if w else w for w in raw.split()]
    title = ' '.join(
        w if i == 0 or w.lower() not in small else w.lower() for i, w in enumerate(words))
    if t: body = body[t.end():]
    # drop the editors' study apparatus - it is not the story
    body = re.split(r'<h[1-6][^>]*>\s*(?:NOTES|SUGGESTIONS|BIBLIOGRAPHY)', body)[0]
    body = body.rstrip()
    if body.endswith('</div>'): body = body[:-6]
    stories[num] = (title, body)

docs = []
for i, num in enumerate(WANT):
    title, body = stories[num]
    docs.append((f'ch{i+1}.xhtml', title, f'''<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>{html.escape(title)}</title><link rel="stylesheet" type="text/css" href="css/epub.css"/></head>
<body><section epub:type="chapter"><h1>{html.escape(title)}</h1>
{body}
</section></body></html>'''))

manifest = '\n'.join(
    f'\t\t<item href="{f}" id="c{i+1}" media-type="application/xhtml+xml"/>'
    for i, (f, _, _) in enumerate(docs))
spine = '\n'.join(f'\t\t<itemref idref="c{i+1}"/>' for i in range(len(docs)))
navlis = '\n'.join(f'<li><a href="{f}">{html.escape(t)}</a></li>' for f, t, _ in docs)
ncxpts = '\n'.join(
    f'<navPoint id="n{i+1}" playOrder="{i+1}"><navLabel><text>{html.escape(t)}</text></navLabel>'
    f'<content src="{f}"/></navPoint>' for i, (f, t, _) in enumerate(docs))

opf = f'''<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
\t<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
\t\t<dc:identifier id="id">http://www.gutenberg.org/ebooks/25545</dc:identifier>
\t\t<meta property="dcterms:modified">2026-09-21T00:00:00Z</meta>
\t\t<dc:title>Two Fairy Tales</dc:title>
\t\t<dc:creator>Hans Christian Andersen</dc:creator>
\t\t<dc:language>en</dc:language>
\t\t<dc:source>http://www.gutenberg.org/ebooks/25545</dc:source>
\t\t<dc:rights>Public domain in the USA.</dc:rights>
\t</metadata>
\t<manifest>
\t\t<item href="css/epub.css" id="css01" media-type="text/css"/>
\t\t<item href="nav.xhtml" id="nav" media-type="application/xhtml+xml" properties="nav"/>
\t\t<item href="toc.ncx" id="ncx" media-type="application/x-dtbncx+xml"/>
{manifest}
\t</manifest>
\t<spine toc="ncx">
{spine}
\t</spine>
</package>'''

nav = f'''<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Contents</title></head>
<body><nav epub:type="toc" id="toc"><h1>Contents</h1><ol>
{navlis}
</ol></nav></body></html>'''

ncx = f'''<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="http://www.gutenberg.org/ebooks/25545"/></head>
<docTitle><text>Two Fairy Tales</text></docTitle>
<navMap>
{ncxpts}
</navMap></ncx>'''

container = '''<?xml version="1.0" encoding="UTF-8"?>
<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">
<rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>'''

if os.path.exists(OUT): os.remove(OUT)
with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as out:
    out.writestr('mimetype', 'application/epub+zip', zipfile.ZIP_STORED)
    out.writestr('META-INF/container.xml', container)
    out.writestr('EPUB/package.opf', opf)
    out.writestr('EPUB/nav.xhtml', nav)
    out.writestr('EPUB/toc.ncx', ncx)
    out.writestr('EPUB/css/epub.css', css)
    for f, _, doc in docs:
        out.writestr(f'EPUB/{f}', doc)

for f, t, doc in docs:
    w = len(html.unescape(re.sub(r'<[^>]+>', ' ', doc)).split())
    print(f'  {t}: {w} words')
print('wrote', OUT, os.path.getsize(OUT), 'bytes')
