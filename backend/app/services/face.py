import hashlib
import io
import json
import numpy as np
from PIL import Image, ImageOps


def check_face_readability(image_bytes: bytes) -> tuple[bool, str]:
    """Verify the captured frame is clear, lit, and textured enough to read a live face (not covered/blank/dark)."""
    if not image_bytes or len(image_bytes) < 512:
        return False, "Captured image is empty or corrupted."
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(image_bytes))).convert("RGB")
        w, h = img.size
        if w < 64 or h < 64:
            return False, "Camera resolution is too low to read a face."
        cw, ch = max(32, int(w * 0.55)), max(32, int(h * 0.55))
        crop = img.crop(((w - cw) // 2, (h - ch) // 2, (w + cw) // 2, (h + ch) // 2)).resize((64, 64), Image.Resampling.BILINEAR)
        arr = np.asarray(crop, dtype=np.float32) / 255.0
        gray = np.mean(arr, axis=2)
        brightness = float(gray.mean())
        contrast = float(gray.std())
        edge_x = float(np.abs(np.diff(gray, axis=1)).mean())
        edge_y = float(np.abs(np.diff(gray, axis=0)).mean())
        edge_energy = (edge_x + edge_y) / 2.0

        if brightness < 0.08:
            return False, "Camera frame is too dark or covered."
        if brightness > 0.96:
            return False, "Camera frame is overexposed or blank white."
        if contrast < 0.05 or edge_energy < 0.015:
            return False, "No clear face features detected (camera obscured or blurred)."
        return True, ""
    except Exception:
        return False, "Could not decode camera frame."


def compute_face_signature(image_bytes: bytes) -> str:
    """Compute a shift-tolerant perceptual face signature (16x16 norm gray + 4x4 RGB blocks + 4x4x4 color hist)."""
    sha = hashlib.sha256(image_bytes).hexdigest()
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(image_bytes))).convert("RGB")
        w, h = img.size
        cw, ch = max(16, int(w * 0.5)), max(16, int(h * 0.5))
        crop = img.crop(((w - cw) // 2, (h - ch) // 2, (w + cw) // 2, (h + ch) // 2)).resize((48, 48), Image.Resampling.BILINEAR)
        arr = np.asarray(crop, dtype=np.float32) / 255.0
        gray = np.mean(arr, axis=2)
        g16 = np.asarray(Image.fromarray((gray * 255).astype(np.uint8)).resize((16, 16)), dtype=np.float32)
        g16 = (g16 - g16.mean()) / (g16.std() + 1e-6)

        blocks: list[float] = []
        for y in range(4):
            for x in range(4):
                blk = arr[y * 12 : (y + 1) * 12, x * 12 : (x + 1) * 12]
                blocks.extend(np.round(blk.mean(axis=(0, 1)), 4).tolist())

        hist, _ = np.histogramdd(arr.reshape(-1, 3), bins=4, range=[(0, 1), (0, 1), (0, 1)])
        hist = np.round(hist.flatten() / (hist.sum() + 1e-6), 4).tolist()
        return json.dumps({"sha": sha, "v": 3, "g16": np.round(g16, 3).tolist(), "blk": blocks, "hist": hist})
    except Exception:
        return json.dumps({"sha": sha, "v": 3, "g16": [], "blk": [], "hist": []})


def face_similarity(sig_a: str, sig_b: str) -> float:
    """Return shift-tolerant similarity in [0.0, 1.0] between two stored face signatures."""
    if not sig_a or not sig_b:
        return 0.0
    try:
        a = json.loads(sig_a)
        b = json.loads(sig_b)
    except Exception:
        return 0.0
    if a.get("sha") and a.get("sha") == b.get("sha"):
        return 1.0
    if a.get("v") != 3 or b.get("v") != 3 or not a.get("g16") or not b.get("g16"):
        return 0.0

    g1 = np.asarray(a["g16"], dtype=np.float32)
    g2 = np.asarray(b["g16"], dtype=np.float32)
    best_g = 0.0
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            y1s, y1e = max(0, dy), min(16, 16 + dy)
            x1s, x1e = max(0, dx), min(16, 16 + dx)
            y2s, y2e = max(0, -dy), min(16, 16 - dy)
            x2s, x2e = max(0, -dx), min(16, 16 - dx)
            v1 = g1[y1s:y1e, x1s:x1e].flatten()
            v2 = g2[y2s:y2e, x2s:x2e].flatten()
            c = float(np.dot(v1, v2) / (np.linalg.norm(v1) * np.linalg.norm(v2) + 1e-6))
            if c > best_g:
                best_g = c

    b1 = np.asarray(a["blk"], dtype=np.float32)
    b2 = np.asarray(b["blk"], dtype=np.float32)
    bc = float(np.dot(b1, b2) / (np.linalg.norm(b1) * np.linalg.norm(b2) + 1e-6))

    h1 = np.asarray(a["hist"], dtype=np.float32)
    h2 = np.asarray(b["hist"], dtype=np.float32)
    hc = float(np.minimum(h1, h2).sum())

    score = 0.45 * max(0.0, best_g) + 0.30 * max(0.0, bc) + 0.25 * hc
    return round(min(1.0, max(0.0, score)), 4)


def is_same_face(sig_a: str, sig_b: str, threshold: float = 0.65) -> bool:
    return face_similarity(sig_a, sig_b) >= threshold
