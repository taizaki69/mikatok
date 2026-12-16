#!/usr/bin/env python3
"""Offline Max reconstruction for tested H.264 and AAC MP4s."""
from haze import Atom, parse, word, uint, samples, require, TAG, VIDEO


def fields(*nums):
    return b''.join(map(word,nums))

def side_config():
    # AudioSpecificConfig: AAC LC, 48 kHz, explicit program with one side pair.
    bits = ''
    for val,width in [(2,5),(3,4),(0,4),(0,3),(0,4),(1,2),(3,4),
                      (0,4),(1,4),(0,4),(0,2),(0,3),(0,4),(0,3),
                      (1,1),(0,4),(0,1),(0,8)]:
        bits += format(val,f'0{width}b')
    return int(bits,2).to_bytes(8,'big')

def alternate_entry(entry):
    alt = parse(entry.encode())[0]
    es = alt.one('esds')
    body = bytearray(es.body)
    require(body[30:35] == bytes([5,128,128,128,5]), 'Unexpected FFmpeg AAC descriptor')
    for i in (8,16,34):
        body[i] += 3
    body[35:40] = side_config()
    es.body = body
    return alt

def table(track):
    return track.one('mdia/minf/stbl')

def rebuild(data, silence):
    roots = parse(memoryview(data))
    moov, = [n for n in roots if n.name=='moov']
    vid,main,aux = [n for n in moov.children if n.name=='trak']
    vt,mt,at = map(table,(vid,main,aux))
    avc, = [entry for entry in vt.one('stsd').children if entry.name in VIDEO]
    avc.body = bytes(avc.body[:42])+bytes(32)+bytes(avc.body[74:])
    meta = moov.one('udta/meta')
    meta.one('hdlr').set32(12,0)
    meta.one('ilst/©too').body = Atom('data',fields(1,0)+TAG.replace(b'Classic',b'Max'),0).encode()
    # Retain the muxer's interleaving of video and auxiliary AAC. Move the
    # primary track to one contiguous chunk following the padded AAC.
    v,m,a = [list(samples(t)) for t in (vt,mt,at)]
    pieces = sorted(v+a)
    offsets = {}
    payload = bytearray()
    for p,n in pieces:
        offsets[p] = len(payload)
        payload.extend(data[p:p+n])
    vchunks = vt.one('stco')
    video_offsets = [offsets[uint(vchunks.body,i)] for i in range(8,len(vchunks.body),4)]
    achunks = at.one('stco')
    aux_offsets = [offsets[uint(achunks.body,i)] for i in range(8,len(achunks.body),4)]
    chunk_map = at.one('stsc')
    def append_run(index,description):
        chunk_map.set32(4,uint(chunk_map.body,4)+1)
        chunk_map.body += fields(index,1,description)
    if uint(chunk_map.body,len(chunk_map.body)-8)!=1:
        append_run(len(aux_offsets)+1,1)
    padding = 17
    aux_offsets.extend(len(payload)+i*len(silence) for i in range(padding))
    payload.extend(silence*(padding+1))  # one extra unreferenced frame
    primary_offset = len(payload)
    for p,n in m:
        payload.extend(data[p:p+n])
    main.one('tkhd').set32(12,4)
    mt.one('stsc').body = fields(0,1,1,len(m),1)
    mt.one('stco').body = fields(0,1,0)
    tk = aux.one('tkhd')
    tk.set32(12,2)
    tk.set32(0,3)
    tk.set32(32,1)  # all audio tracks use the same alternate group
    md = aux.one('mdia/mdhd')
    ticks = uint(md.body,16)+padding*1024
    md.set32(16,ticks)
    ms = round(ticks/48)
    tk.set32(20,ms)
    aux.one('edts/elst').body = fields(0,1,ms,0,65536)
    mv = moov.one('mvhd')
    mv.set32(16,ms)
    mv.set32(96,5)
    count = len(a)+padding
    at.one('stsz').body = fields(0,0,count,*[n for p,n in a],*([len(silence)]*padding))
    at.one('stco').body = fields(0,len(aux_offsets),*aux_offsets)
    at.one('sbgp').set32(12,count)
    durations = at.one('stts')
    if uint(durations.body,len(durations.body)-4)==1024:
        durations.set32(len(durations.body)-8,uint(durations.body,len(durations.body)-8)+padding)
    else:
        durations.set32(4,uint(durations.body,4)+1)
        durations.body += fields(padding,1024)
    twin = parse(aux.encode())[0]
    twin.one('tkhd').set32(12,3)
    moov.children.insert(moov.children.index(aux)+1,twin)
    desc = at.one('stsd')
    desc.children.append(alternate_entry(desc.one('mp4a')))
    desc.set32(4,2)
    append_run(len(aux_offsets)-7,2)
    ftyp = next(n.encode() for n in roots if n.name=='ftyp')
    start = len(ftyp)+len(moov.encode())+16
    for t,positions in [(vt,video_offsets),(mt,[primary_offset]),(at,aux_offsets),(table(twin),aux_offsets)]:
        t.one('stco').body = fields(0,len(positions),*[start+p for p in positions])
    return ftyp,moov.encode(),word(8)+b'free'+word(len(payload)+8)+b'mdat',payload
