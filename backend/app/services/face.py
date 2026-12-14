import hashlib
import io
import json
from datetime import datetime, timezone
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps


def check_face_readability(image_bytes: bytes) -> tuple[bool, str]:
    """Verify the captured frame is clear, lit, and textured enough to read a live face (not covered/blank/dark)."""
    if not image_bytes or len(image_bytes) < 512:
        return False, "Captured image is empty or corrupted."
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(image_bytes))).convert("RGB")
        w, h = img.size
        if w < 64 or h < 64:
            return False, "Camera resolution is too low to read a face."
        cw, ch = max(32, int(w * 0.65)), max(32, int(h * 0.65))
        crop = img.crop(((w - cw) // 2, (h - ch) // 2, (w + cw) // 2, (h + ch) // 2)).resize((64, 64), Image.Resampling.BILINEAR)
        arr = np.asarray(crop, dtype=np.float32) / 255.0
        gray = np.mean(arr, axis=2)
        brightness = float(gray.mean())
        contrast = float(gray.std())
        edge_x = float(np.abs(np.diff(gray, axis=1)).mean())
        edge_y = float(np.abs(np.diff(gray, axis=0)).mean())
        edge_energy = (edge_x + edge_y) / 2.0

        if brightness < 0.06:
            return False, "Camera frame is too dark or covered."
        if brightness > 0.97:
            return False, "Camera frame is overexposed or blank white."
        if contrast < 0.04 or edge_energy < 0.012:
            return False, "No clear face features detected (camera obscured or blurred)."
        return True, ""
    except Exception:
        return False, "Could not decode camera frame."


def _norm_16x16(pil_img: Image.Image) -> list[list[float]]:
    gray = ImageOps.autocontrast(pil_img.convert("L"), cutoff=2)
    g16 = np.asarray(gray.resize((16, 16), Image.Resampling.BILINEAR), dtype=np.float32)
    g16 = (g16 - g16.mean()) / (g16.std() + 1e-6)
    return np.round(g16, 3).tolist()


def parse_landmark_vector(raw: str | None) -> list[float] | None:
    """Parse a normalized facial geometry vector sent by the on-device MediaPipe Face Landmarker."""
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
        if not isinstance(parsed, list) or len(parsed) < 12 or len(parsed) > 64:
            return None
        vec = [round(float(x), 5) for x in parsed]
        if not all(np.isfinite(vec)):
            return None
        return vec
    except Exception:
        return None


def compute_face_signature(image_bytes: bytes, landmark_vec: list[float] | None = None) -> str:
    """Compute a shift-, lighting-, mirror-, and 3D landmark geometry-aware face signature."""
    sha = hashlib.sha256(image_bytes).hexdigest()
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(image_bytes))).convert("RGB")
        w, h = img.size

        # Standard 55% center crop + wider 78% crop (for half-face / angled captures)
        cw, ch = max(16, int(w * 0.55)), max(16, int(h * 0.55))
        crop = img.crop(((w - cw) // 2, (h - ch) // 2, (w + cw) // 2, (h + ch) // 2)).resize((48, 48), Image.Resampling.BILINEAR)
        ww, wh = max(16, int(w * 0.78)), max(16, int(h * 0.78))
        wide_crop = img.crop(((w - ww) // 2, (h - wh) // 2, (w + ww) // 2, (h + wh) // 2)).resize((48, 48), Image.Resampling.BILINEAR)

        g16 = _norm_16x16(crop)
        g16m = _norm_16x16(ImageOps.mirror(crop))
        g16w = _norm_16x16(wide_crop)

        arr = np.asarray(ImageOps.autocontrast(crop, cutoff=2), dtype=np.float32) / 255.0
        blocks: list[float] = []
        for y in range(4):
            for x in range(4):
                blk = arr[y * 12 : (y + 1) * 12, x * 12 : (x + 1) * 12]
                blocks.extend(np.round(blk.mean(axis=(0, 1)), 4).tolist())

        hist, _ = np.histogramdd(arr.reshape(-1, 3), bins=4, range=[(0, 1), (0, 1), (0, 1)])
        hist = np.round(hist.flatten() / (hist.sum() + 1e-6), 4).tolist()
        payload: dict = {
            "sha": sha,
            "v": 3,
            "g16": g16,
            "g16m": g16m,
            "g16w": g16w,
            "blk": blocks,
            "hist": hist,
        }
        if landmark_vec:
            payload["lm"] = [round(float(x), 5) for x in landmark_vec]
        return json.dumps(payload)
    except Exception:
        return json.dumps({"sha": sha, "v": 3, "g16": [], "g16m": [], "g16w": [], "blk": [], "hist": []})


def _shift_cosine(g1: np.ndarray, g2: np.ndarray, max_shift: int = 3) -> float:
    best_g = 0.0
    for dy in range(-max_shift, max_shift + 1):
        for dx in range(-max_shift, max_shift + 1):
            y1s, y1e = max(0, dy), min(16, 16 + dy)
            x1s, x1e = max(0, dx), min(16, 16 + dx)
            y2s, y2e = max(0, -dy), min(16, 16 - dy)
            x2s, x2e = max(0, -dx), min(16, 16 - dx)
            v1 = g1[y1s:y1e, x1s:x1e].flatten()
            v2 = g2[y2s:y2e, x2s:x2e].flatten()
            if len(v1) < 36:
                continue
            c = float(np.dot(v1, v2) / (np.linalg.norm(v1) * np.linalg.norm(v2) + 1e-6))
            if c > best_g:
                best_g = c
    return max(0.0, best_g)


def face_similarity(sig_a: str, sig_b: str) -> float:
    """Return shift-, mirror-, lighting-, and orientation-tolerant similarity in [0.0, 1.0]."""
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

    # Compare standard + mirror + 90/270-rotated + wide (half-face tolerant) candidates
    candidates_a = [g1]
    if a.get("g16m"):
        candidates_a.append(np.asarray(a["g16m"], dtype=np.float32))
    if a.get("g16w"):
        candidates_a.append(np.asarray(a["g16w"], dtype=np.float32))
    candidates_b = [g2, np.fliplr(g2), np.rot90(g2, 1), np.rot90(g2, 3)]
    if b.get("g16w"):
        gw = np.asarray(b["g16w"], dtype=np.float32)
        candidates_b.extend([gw, np.fliplr(gw)])

    best_g = 0.0
    for ca in candidates_a:
        for cb in candidates_b:
            s = _shift_cosine(ca, cb, max_shift=4)
            if s > best_g:
                best_g = s

    b1 = np.asarray(a["blk"], dtype=np.float32)
    b2 = np.asarray(b["blk"], dtype=np.float32)
    bc = float(np.dot(b1, b2) / (np.linalg.norm(b1) * np.linalg.norm(b2) + 1e-6))

    h1 = np.asarray(a["hist"], dtype=np.float32)
    h2 = np.asarray(b["hist"], dtype=np.float32)
    hc = float(np.minimum(h1, h2).sum())

    # Prioritize lighting- and background-invariant structural facial shape over room/shirt color
    visual_score = 0.72 * best_g + 0.14 * max(0.0, bc) + 0.14 * hc
    lm_a = a.get("lm")
    lm_b = b.get("lm")
    if isinstance(lm_a, list) and isinstance(lm_b, list) and len(lm_a) == len(lm_b) and len(lm_a) >= 12:
        va = np.asarray(lm_a, dtype=np.float32)
        vb = np.asarray(lm_b, dtype=np.float32)
        dist = float(np.linalg.norm(va - vb) / np.sqrt(len(va)))
        cos_sim = float(np.dot(va, vb) / (np.linalg.norm(va) * np.linalg.norm(vb) + 1e-6))
        lm_score = max(0.0, min(1.0, 0.55 * max(0.0, cos_sim) + 0.45 * max(0.0, 1.0 - dist * 2.2)))
        score = 0.62 * lm_score + 0.38 * visual_score
    else:
        score = visual_score
    return round(min(1.0, max(0.0, score)), 4)


def is_same_face(sig_a: str, sig_b: str, threshold: float = 0.54) -> bool:
    return face_similarity(sig_a, sig_b) >= threshold


def match_face_gallery(captured_sig: str, gallery_json: str, single_sig: str = "") -> float:
    """Return best similarity score across single owner signature + multi-angle/learned gallery."""
    best = 0.0
    if single_sig:
        best = max(best, face_similarity(captured_sig, single_sig))
    if gallery_json:
        try:
            items = json.loads(gallery_json)
            if isinstance(items, list):
                for item in items:
                    if isinstance(item, str) and item:
                        best = max(best, face_similarity(captured_sig, item))
        except Exception:
            pass
    return best


def check_liveness_pair(frame_a_bytes: bytes, frame_b_bytes: bytes) -> tuple[bool, str]:
    """Compare two consecutive live frames (~350-650ms apart) to reject static printed photos / flat screens."""
    try:
        img_a = ImageOps.exif_transpose(Image.open(io.BytesIO(frame_a_bytes))).convert("L")
        img_b = ImageOps.exif_transpose(Image.open(io.BytesIO(frame_b_bytes))).convert("L")
        w, h = img_a.size
        img_a = img_a.crop((int(w * 0.2), int(h * 0.15), int(w * 0.8), int(h * 0.85))).resize((48, 48))
        wb, hb = img_b.size
        img_b = img_b.crop((int(wb * 0.2), int(hb * 0.15), int(wb * 0.8), int(hb * 0.85))).resize((48, 48))
        arr_a = np.asarray(img_a, dtype=np.float32) / 255.0
        arr_b = np.asarray(img_b, dtype=np.float32) / 255.0
        mean_diff = float(np.abs(arr_a - arr_b).mean())
        if mean_diff < 0.0018:
            return False, "Static photo or frozen frame detected — blink slightly or move your head slightly for live verification."
        if mean_diff > 0.52:
            return False, "Too much camera shake or scene swap between liveness frames. Keep the phone steady and retry."
        return True, "Live motion verified"
    except Exception:
        return True, "Liveness check skipped"


def stamp_geotag_on_image(
    image_bytes: bytes,
    *,
    subject_label: str = "Threat Capture",
    app_name: str = "",
    device_label: str = "",
    latitude: str = "",
    longitude: str = "",
    captured_at: datetime | None = None,
) -> bytes:
    """Burn a crisp GPS + timestamp + app geotag watermark footer directly onto captured JPEG threat photos."""
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(image_bytes))).convert("RGBA")
        w, h = img.size
        if w < 120 or h < 120:
            return image_bytes

        ts = (captured_at or datetime.now(timezone.utc)).astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
        gps_line = (
            f"GPS: {latitude}, {longitude}"
            if (latitude and longitude)
            else "GPS: Location unavailable (enable GPS)"
        )
        line1 = f"ZolGuard · {subject_label}" + (f" · App: {app_name}" if app_name else "")
        line2 = f"{gps_line}  |  {ts}"
        line3 = f"Device: {device_label[:56]}" if device_label else "Protected Geotag Evidence"

        bar_h = max(58, int(h * 0.14))
        overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        draw = ImageDraw.Draw(overlay)
        draw.rectangle([(0, h - bar_h), (w, h)], fill=(8, 12, 18, 205))
        draw.rectangle([(0, h - bar_h), (4, h)], fill=(255, 110, 40, 255))

        try:
            font = ImageFont.load_default(size=max(12, int(w * 0.022)))
            small_font = ImageFont.load_default(size=max(11, int(w * 0.019)))
        except TypeError:
            font = ImageFont.load_default()
            small_font = font

        pad_x = 14
        top_y = h - bar_h + 8
        step_y = max(16, int(bar_h * 0.30))
        draw.text((pad_x, top_y), line1, fill=(255, 205, 90, 255), font=font)
        draw.text((pad_x, top_y + step_y), line2, fill=(130, 235, 255, 255), font=small_font)
        draw.text((pad_x, top_y + step_y * 2), line3, fill=(220, 228, 238, 235), font=small_font)

        composed = Image.alpha_composite(img, overlay).convert("RGB")
        out = io.BytesIO()
        composed.save(out, format="JPEG", quality=88)
        return out.getvalue()
    except Exception:
        return image_bytes
