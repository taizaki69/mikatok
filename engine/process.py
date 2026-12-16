from haze import Atom, classic_parts, VIDEO, PREFIX, parse, uint, convert, samples
from haze_max import table, rebuild

def inspect_video(raw):
    # QuickTime metadata has a different prefix. Leave it opaque during inspection.
    skip = {name: PREFIX.pop(name) for name in ("meta",*VIDEO,"mp4a")}
    try:
        roots = parse(memoryview(raw))
    finally:
        PREFIX.update(skip)
    movie = next(b for b in roots if b.name == 'moov')
    entries = {}
    for track in movie.children:
        if track.name == 'trak':
            entry = table(track).one('stsd').children[0]
            entries[entry.name] = track
    codec = next((key for key in VIDEO if key in entries), None)
    video = entries.get(codec)
    if not video:
        raise ValueError('Choose a video encoded in H.264 or HEVC.')
    pcm = any(tag in entries for tag in ('sowt','twos','lpcm','in24'))
    if 'mp4a' not in entries and not pcm:
        raise ValueError('The video needs an AAC or PCM audio track.')
    header = video.one('mdia/mdhd').body
    if header[0] != 0:
        raise ValueError('This file uses unsupported 64-bit timing.')
    seconds = uint(header,16) / uint(header,12)
    fps = uint(table(video).one('stsz').body,8) / seconds
    avc = table(video).one('stsd/' + codec)
    hdr = False
    for signature in (b"colrnclx", b"colrnclc"):
        offset = bytes(avc.body).find(signature,78)
        if offset >= 0 and int.from_bytes(avc.body[offset+10:offset+12],"big") in (16,18):
            hdr = True
    w,h = [int.from_bytes(avc.body[i:i+2],'big') for i in (24,26)]
    sound = table(entries["mp4a"]).one("stsd/mp4a").body if not pcm else None
    standard_audio = sound is not None and uint(sound, 24) >> 16 in (44100, 48000) and int.from_bytes(sound[16:18],"big") in (1,2)
    return [pcm,w,h,seconds,fps,hdr,standard_audio]

def package_parts(data, quiet):
    if quiet is None:
        return list(convert(data))
    movie = next(n for n in parse(quiet) if n.name=='moov')
    p,n = list(samples(table(movie.one('trak'))))[1]
    return list(rebuild(data,quiet[p:p+n]))

def package(data, quiet):
    return b''.join(package_parts(data, quiet))

def plan_classic(index, prefix, start, length):
    roots = parse(memoryview(index))
    roots.append(Atom("mdat", prefix, start))
    return list(classic_parts(roots, media_size=length))
