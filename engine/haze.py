#!/usr/bin/env python3
"""Offline reconstruction for flat AVC/AAC MP4s. Requires Python 3.9+."""
import struct

TAG = b'Haze Quality Method https://hazemethod.xyz | Haze Classic'
PREFIX = {k: 0 for k in 'moov trak edts mdia minf stbl udta ilst'.split()}
VIDEO = ("avc1", "hvc1", "hev1")
PREFIX.update(hvc1=78, hev1=78, meta=4, stsd=8, avc1=78, mp4a=28)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def uint(data, p):
    return struct.unpack_from('>I', data, p)[0]


def word(n):
    return struct.pack('>I', n)


def box(name, body):
    return word(len(body)+8) + name.encode('latin1') + body


class Atom:
    def __init__(self, name, body, start, opaque=False):
        self.name, self.body, self.start = name, body, start
        self.children = []
        if not opaque and name in PREFIX:
            skip = PREFIX[name]
            # QuickTime version 1 extends the audio header and nests AAC in wave.
            if name == 'mp4a' and body[8:10] == b'\x00\x01':
                wave, = [c for c in parse(body[44:]) if c.name == 'wave']
                self.children = [c for c in parse(wave.body, opaque=True) if c.name == 'esds']
                self.body = bytes(body[:8]) + bytes(8) + bytes(body[16:20]) + bytes(4) + bytes(body[24:28])
                return
            if name == 'meta' and body[4:8] == b'hdlr':
                return  # QuickTime metadata has no full-box prefix.
            self.children = parse(body[skip:], start+8+skip)
            self.body = body[:skip]

    def encode(self):
        return box(self.name, bytes(self.body) + b''.join(c.encode() for c in self.children))

    def one(self, path):
        node = self
        for name in path.split('/'):
            node, = [c for c in node.children if c.name == name]
        return node

    def set32(self, p, value):
        if not isinstance(self.body, bytearray):
            self.body = bytearray(self.body)
        struct.pack_into('>I', self.body, p, value)


def parse(data, base=0, opaque=False):
    nodes = []
    p = 0
    while p < len(data):
        size = uint(data, p)
        require(8 <= size <= len(data)-p, 'Expected ordinary 32-bit boxes')
        nodes.append(Atom(bytes(data[p+4:p+8]).decode('latin1'), data[p+8:p+size], base+p, opaque))
        p += size
    return nodes


def silent_lfe_pair(rate=44100, channels=2):
    # AAC raw_data_block. Program config with no main speakers and one LFE per channel.
    bits = ''
    def put(value, width):
        nonlocal bits
        if width == 0: return
        bits += format(value, f'0{width}b')

    tags = (2, 5)[:channels]
    put(5, 3)  # ID_PCE
    put(0, 4)
    put(1, 2)  # LC
    put({44100: 4, 48000: 3}[rate], 4)
    put(0, 12)  # front, side, back
    put(len(tags), 2)
    put(0, 10)  # associated data, coupling and mixdown flags
    for tag in tags:
        put(tag, 4)
    put(0, -len(bits) % 8)
    put(0, 8)  # comment length
    for tag in tags:
        put(3, 3)  # ID_LFE
        put(tag, 4)
        put(0, 8)  # global gain
        put(0, 11)  # long window, zero scale factor bands, no prediction
        put(0, 3)  # no pulse, TNS or gain control
    put(7, 3)  # ID_END
    put(0, -len(bits) % 8)
    return int(bits, 2).to_bytes(len(bits)//8, 'big')


def samples(table):
    sizes = table.one('stsz').body
    constant = uint(sizes, 4)
    offsets = table.one('stco').body
    runs = list(struct.iter_unpack('>III', table.one('stsc').body[8:]))
    index = run = 0
    for chunk, (p,) in enumerate(struct.iter_unpack('>I', offsets[8:]), 1):
        if run+1 < len(runs) and runs[run+1][0] == chunk:
            run += 1
        first, count, desc = runs[run]
        require(first <= chunk and desc == 1, 'Unsupported chunk map')
        for _ in range(count):
            size = constant or uint(sizes, 12+4*index)
            yield p, size
            index += 1
            p += size
    require(index == uint(sizes, 8), 'Inconsistent sample count')


def convert(data, keep_audio=False):
    source = memoryview(data)
    for part in classic_parts(parse(source), keep_audio):
        yield source[part[0]:part[1]] if isinstance(part, tuple) else part


def classic_parts(roots, keep_audio=False, media_size=None):
    """Emit new bytes and (start, end) spans of the unchanged source."""
    require(all(r.name in ('ftyp','moov','free','wide','mdat') for r in roots), 'Unsupported top-level box')
    moov, = [r for r in roots if r.name == 'moov']
    media, = [r for r in roots if r.name == 'mdat']
    ftyp, = [r for r in roots if r.name=='ftyp']
    if ftyp.body[:4] == b'qt  ':
        # Convert self-contained QuickTime references and Pascal handler names.
        ftyp.body = b'isom' + word(512) + b'isomiso2mp41'
        moov.children = [c for c in moov.children if c.name != 'meta']
        for track in (c for c in moov.children if c.name == 'trak'):
            handler = track.one('mdia/hdlr')
            kind = bytes(handler.body[8:12])
            handler.body = bytes(8) + kind + bytes(12) + kind + b'\0'
            media_info = track.one('mdia/minf')
            media_info.children = [c for c in media_info.children if c.name != 'hdlr']
            refs = media_info.one('dinf')
            require(bytes(refs.body)[16:] in (box('alis',word(1)),box('url ',word(1))), 'Unsupported data reference')
            refs.body = box('dref', word(0)+word(1)+box('url ',word(1)))
    mv = moov.one('mvhd')
    require(mv.body[0] == 0, 'Version 0 timing required')
    scale = uint(mv.body, 12)
    def rescale(node, pos):
        require(node.body[0] == 0 and scale, 'Unsupported timing')
        node.set32(pos, (uint(node.body, pos)*1000 + scale//2)//scale)
    rescale(mv, 16)
    mv.set32(12, 1000)
    tracks = [c for c in moov.children if c.name == 'trak']
    require(len(tracks) in (2,3), 'Expected video, audio and optional timecode')
    tables = {}
    for track in tracks:
        rescale(track.one('tkhd'), 20)
        for edit in (c for c in track.children if c.name == 'edts'):
            elst = edit.one('elst')
            for i in range(uint(elst.body, 4)):
                rescale(elst, 8+12*i)
        table = track.one('mdia/minf/stbl')
        entry, = table.one('stsd').children
        require(entry.name in (*VIDEO,'mp4a','tmcd') and entry.name not in tables,
                'Expected AVC, AAC and optional timecode')
        tables[entry.name] = table
        entry.children = [c for c in entry.children if c.name != 'btrt']
        require(not any(c.name in ('saio','co64') for c in table.children), 'Unsupported offsets')
        if entry.name in VIDEO:
            if entry.name == 'avc1':
                require(entry.one('avcC').body[4] & 3 == 3, 'Expected four-byte NAL lengths')
            entry.body = bytes(entry.body[:42])+bytes(32)+bytes(entry.body[74:])
        elif entry.name == 'mp4a' and not keep_audio:
            rate = uint(entry.body, 24) >> 16
            esds = bytes(entry.one('esds').body)
            # The sample entry may say stereo even for a mono AAC stream.
            index = {44100: 4, 48000: 3}.get(rate)
            require(index is not None, 'Expected 44.1 or 48 kHz audio')
            config = esds.find(bytes([5,128,128,128]))
            require(config >= 0, 'Unsupported AAC descriptor')
            asc = int.from_bytes(esds[config+5:config+7], 'big')
            channels = (asc >> 3) & 15
            require(asc >> 7 == (2 << 4) + index and channels in (1,2),
                    'Expected AAC-LC mono or stereo')
    codec, = [key for key in VIDEO if key in tables]
    video, audio = tables[codec], tables['mp4a']
    for header in [mv]+[t.one(key) for t in tracks for key in ('tkhd','mdia/mdhd')]:
        require(header.body[0]==0, 'Version 0 timing required')
        header.set32(4,0)
        header.set32(8,0)
    handler = box('hdlr', bytes(8)+b'mdir'+bytes(13))
    tag = box('©too', box('data', word(1)+word(0)+TAG))
    moov.children = [c for c in moov.children if c.name != 'udta']
    moov.children.append(Atom('udta',box('meta',bytes(4)+handler+box('ilst',tag)),0))
    v = list(samples(video))
    a = list(samples(audio))
    start = media.start+8
    end = start + (len(media.body) if media_size is None else media_size)
    cursor = start
    for p, size in sorted(v+a):
        require(p >= cursor and p+size <= end and size, 'Invalid media range')
        cursor = p+size
    pos, size = v[0]
    cut = 0
    offset = pos - start
    head = media.body[offset:offset+min(size,64)]
    if codec == 'avc1':
        require(len(head) == min(size,64), 'First frame outside media prefix')
    if (codec == 'avc1' and size > 6 and head[4] & 31 == 6 and head[5] == 5
            and b"x264 -" in bytes(head[6:uint(head,0)+4])):
        cut = uint(head, 0)+4
        require(6 < cut < size, 'Invalid leading SEI')
        video.one('stsz').set32(12, size-cut)
    edits = [(pos,cut,b'')] if cut else []
    if not keep_audio:
        frame = silent_lfe_pair(rate,channels)
        require(len(a) >= 4, 'Audio too short')
        sizes = audio.one('stsz')
        if uint(sizes.body,4) and uint(sizes.body,4) < len(frame):
            sizes.body = bytearray(bytes(sizes.body[:4])+word(0)+word(len(a))+word(a[0][1])*len(a))
        for index in range(len(a)-4,len(a)):
            p,n = a[index]
            if n < len(frame):
                sizes.set32(12+4*index,len(frame))
            edits.append((p,n,frame.ljust(n,b'\0')))
    edits.sort()
    def delta(before):
        return sum(len(replacement)-n for p,n,replacement in edits if p < before)
    roots = [ftyp,moov,Atom('free',b'',0),media]
    shift = len(ftyp.encode()) + len(moov.encode()) + 8 - media.start
    for table in tables.values():
        offsets = table.one('stco')
        for i in range(8, len(offsets.body), 4):
            old = uint(offsets.body, i)
            offsets.set32(i, old+shift+delta(old))
    for root in roots:
        if root is media:
            yield word(end-media.start+delta(end))+b'mdat'
            cursor = start
            for p,n,replacement in edits:
                yield (cursor, p)
                yield replacement
                cursor = p+n
            yield (cursor, end)
        else:
            yield root.encode()

