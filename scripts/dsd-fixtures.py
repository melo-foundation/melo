#!/usr/bin/env python3
import os
import struct
import sys

RATE, CHANNELS, BLOCK, BLOCKS = 2822400, 2, 4096, 8


def chunk(cid: bytes, body: bytes) -> bytes:
    return cid + struct.pack(">Q", len(body)) + body + (b"\0" if len(body) % 2 else b"")


def main() -> None:
    out = sys.argv[1]
    data = b"\x69" * (BLOCK * CHANNELS * BLOCKS)
    fmt = b"fmt " + struct.pack("<QIIIIIIQII", 52, 1, 0, 2, CHANNELS, RATE, 1, BLOCK * 8 * BLOCKS, BLOCK, 0)
    dsf = b"DSD " + struct.pack("<QQQ", 28, 28 + len(fmt) + 12 + len(data), 0) + fmt \
        + b"data" + struct.pack("<Q", 12 + len(data)) + data
    prop = chunk(b"PROP", b"SND " + chunk(b"FS  ", struct.pack(">I", RATE))
                 + chunk(b"CHNL", struct.pack(">H", CHANNELS) + b"SLFTSRGT")
                 + chunk(b"CMPR", b"DSD " + bytes([14]) + b"not compressed\0"))
    body = b"DSD " + chunk(b"FVER", struct.pack(">I", 0x01050000)) + prop + chunk(b"DSD ", data)
    dff = b"FRM8" + struct.pack(">Q", len(body)) + body
    with open(os.path.join(out, "dsd.dsf"), "wb") as f:
        f.write(dsf)
    with open(os.path.join(out, "dsd.dff"), "wb") as f:
        f.write(dff)


if __name__ == "__main__":
    main()
