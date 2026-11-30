#!/usr/bin/env python3
"""Passe un .exe Windows en application « fenêtrée » : plus de console noire au double-clic."""
import struct, sys
path = sys.argv[1]
with open(path, "r+b") as f:
    f.seek(0x3C)
    pe = struct.unpack("<I", f.read(4))[0]
    f.seek(pe)
    assert f.read(4) == b"PE\0\0", "pas un exécutable PE"
    opt = pe + 24
    f.seek(opt)
    assert struct.unpack("<H", f.read(2))[0] in (0x10B, 0x20B), "en-tête optionnel inconnu"
    f.seek(opt + 68)  # Subsystem (identique en PE32 et PE32+)
    f.write(struct.pack("<H", 2))  # 2 = IMAGE_SUBSYSTEM_WINDOWS_GUI
print("sous-système : fenêtré")
