"""16 KB page-size check: ELF PT_LOAD p_align of every .so in an APK/AAB, plus zip offsets of stored .so entries."""
import struct
import sys
import zipfile


def load_aligns(data: bytes):
    if data[:4] != b"\x7fELF":
        return None
    is64 = data[4] == 2
    endian = "<" if data[5] == 1 else ">"
    if is64:
        e_phoff, = struct.unpack_from(endian + "Q", data, 0x20)
        e_phentsize, e_phnum = struct.unpack_from(endian + "HH", data, 0x36)
    else:
        e_phoff, = struct.unpack_from(endian + "I", data, 0x1C)
        e_phentsize, e_phnum = struct.unpack_from(endian + "HH", data, 0x2A)
    aligns = []
    for i in range(e_phnum):
        off = e_phoff + i * e_phentsize
        p_type, = struct.unpack_from(endian + "I", data, off)
        if p_type != 1:  # PT_LOAD
            continue
        if is64:
            p_align, = struct.unpack_from(endian + "Q", data, off + 0x30)
        else:
            p_align, = struct.unpack_from(endian + "I", data, off + 0x1C)
        aligns.append(p_align)
    return aligns


def main(path):
    ok = True
    with zipfile.ZipFile(path) as z:
        for info in z.infolist():
            if not info.filename.endswith(".so"):
                continue
            abi = info.filename.split("/")[-2]
            aligns = load_aligns(z.read(info))
            min_align = min(aligns) if aligns else 0
            # Data offset of the entry inside the zip (local header + name + extra)
            with open(path, "rb") as f:
                f.seek(info.header_offset)
                hdr = f.read(30)
                n, e = struct.unpack_from("<HH", hdr, 26)
                data_off = info.header_offset + 30 + n + e
            stored = info.compress_type == zipfile.ZIP_STORED
            need_load = abi in ("arm64-v8a", "x86_64")
            load_ok = (min_align >= 16384) if need_load else True
            zip_ok = (data_off % 16384 == 0) if (stored and path.endswith(".apk")) else True
            ok &= load_ok and zip_ok
            print(f"{'OK ' if load_ok and zip_ok else 'BAD'} {info.filename:60s} LOAD align min=2**{min_align.bit_length()-1 if min_align else 0:<2d} "
                  f"{'stored' if stored else 'deflated'} offset%16K={data_off % 16384}")
    print("RESULT:", "PASS" if ok else "FAIL")


if __name__ == "__main__":
    main(sys.argv[1])
