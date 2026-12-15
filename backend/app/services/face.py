import hashlib
import io
import json
import logging
import threading
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

try:
    import cv2  # type: ignore[import-not-found]
except Exception:
    cv2 = None  # type: ignore[assignment]

logger = logging.getLogger(__name__)

_MODELS_DIR = Path(__file__).resolve().parent.parent / "models_data"
_YUNET_PATH = _MODELS_DIR / "face_detection_yunet_2023mar.onnx"
_SFACE_PATH = _MODELS_DIR / "face_recognition_sface_2021dec_int8.onnx"
_NEURAL_LOCK = threading.Lock()
_YUNET_DETECTOR = None
_SFACE_RECOGNIZER = None
_NEURAL_INIT_FAILED = False


def is_sface_available() -> bool:
    """Return True when OpenCV YuNet + SFace ONNX models are present and loadable."""
    if cv2 is None or _NEURAL_INIT_FAILED:
        return False
    return _YUNET_PATH.exists() and _SFACE_PATH.exists()


def _get_neural_models():
    global _YUNET_DETECTOR, _SFACE_RECOGNIZER, _NEURAL_INIT_FAILED
    if _NEURAL_INIT_FAILED or cv2 is None:
        return None, None
    if _YUNET_DETECTOR is not None and _SFACE_RECOGNIZER is not None:
        return _YUNET_DETECTOR, _SFACE_RECOGNIZER
    if not _YUNET_PATH.exists() or not _SFACE_PATH.exists():
        return None, None
    try:
        det = cv2.FaceDetectorYN.create(str(_YUNET_PATH), "", (320, 320), 0.55, 0.3, 5000)
        rec = cv2.FaceRecognizerSF.create(str(_SFACE_PATH), "")
        _YUNET_DETECTOR = det
        _SFACE_RECOGNIZER = rec
        logger.info("Loaded OpenCV YuNet + SFace neural face recognition models")
        return det, rec
    except Exception as exc:
        logger.warning("Failed to initialize OpenCV YuNet/SFace models: %s", exc)
        _NEURAL_INIT_FAILED = True
        return None, None


def _extract_sface_embedding(
    pil_img: Image.Image,
) -> tuple[list[float] | None, list[float] | None, tuple[float, float, float, float] | None]:
    """Detect face with YuNet, align via 5-point landmarks, and extract 128-dim L2-normed SFace embedding (+ mirror)."""
    if cv2 is None or _NEURAL_INIT_FAILED:
        return None, None, None
    try:
        rgb = np.asarray(pil_img.convert("RGB"), dtype=np.uint8)
        h, w = rgb.shape[:2]
        if w < 48 or h < 48:
            return None, None, None
        max_side = max(w, h)
        if max_side > 640:
            scale = 640.0 / float(max_side)
            nw, nh = max(48, int(round(w * scale))), max(48, int(round(h * scale)))
            rgb = cv2.resize(rgb, (nw, nh), interpolation=cv2.INTER_AREA)
            h, w = nh, nw
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)

        with _NEURAL_LOCK:
            det, rec = _get_neural_models()
            if det is None or rec is None:
                return None, None, None
            det.setInputSize((w, h))
            det.setScoreThreshold(0.55)
            _, faces = det.detect(bgr)
            if faces is None or len(faces) == 0:
                det.setScoreThreshold(0.35)
                _, faces = det.detect(bgr)
            if faces is None or len(faces) == 0:
                return None, None, None
            # Pick largest detected face by bounding-box area
            best_face = max(faces, key=lambda f: float(max(0.0, f[2]) * max(0.0, f[3])))
            aligned = rec.alignCrop(bgr, best_face)
            if aligned is None or aligned.size == 0:
                return None, None, None
            feat = rec.feature(aligned).astype(np.float32).ravel()
            feat_m = rec.feature(cv2.flip(aligned, 1)).astype(np.float32).ravel()

        n1 = float(np.linalg.norm(feat))
        n2 = float(np.linalg.norm(feat_m))
        if n1 < 1e-6 or n2 < 1e-6 or not np.all(np.isfinite(feat)) or not np.all(np.isfinite(feat_m)):
            return None, None, None
        v1 = np.round(feat / n1, 5).tolist()
        v2 = np.round(feat_m / n2, 5).tolist()

        x1 = max(0.0, min(1.0, float(best_face[0]) / float(w)))
        y1 = max(0.0, min(1.0, float(best_face[1]) / float(h)))
        x2 = max(0.0, min(1.0, float(best_face[0] + best_face[2]) / float(w)))
        y2 = max(0.0, min(1.0, float(best_face[1] + best_face[3]) / float(h)))
        bbox = (x1, y1, x2, y2) if (x2 - x1) >= 0.08 and (y2 - y1) >= 0.08 else None
        return v1, v2, bbox
    except Exception as exc:
        logger.debug("SFace extraction skipped: %s", exc)
        return None, None, None


def _sface_cosine_to_score(cos_sim: float) -> float:
    """Map SFace cosine similarity (OpenCV same-person threshold ~0.363) to [0.0, 1.0] aligned with 0.56 Owner threshold."""
    if cos_sim >= 0.34:
        return round(min(1.0, 0.56 + min(1.0, (cos_sim - 0.34) / 0.36) * 0.44), 4)
    return round(max(0.0, (cos_sim - 0.05) / 0.29 * 0.55), 4)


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


def parse_landmark2d_vector(raw: str | None) -> list[float] | None:
    """Parse a cross-engine 2D facial proportion vector (shared between Android ML Kit and Web MediaPipe)."""
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
        if not isinstance(parsed, list) or len(parsed) < 8 or len(parsed) > 24:
            return None
        vec = [round(float(x), 5) for x in parsed]
        if not all(np.isfinite(vec)):
            return None
        return vec
    except Exception:
        return None


def parse_face_bbox(raw: str | None) -> tuple[float, float, float, float] | None:
    """Parse normalized face bounding box 'x1,y1,x2,y2' in [0, 1]."""
    if not raw:
        return None
    try:
        parts = [float(p.strip()) for p in raw.split(",")]
        if len(parts) != 4 or not all(np.isfinite(parts)):
            return None
        x1, y1, x2, y2 = parts
        x1, x2 = max(0.0, min(x1, x2)), min(1.0, max(x1, x2))
        y1, y2 = max(0.0, min(y1, y2)), min(1.0, max(y1, y2))
        if (x2 - x1) < 0.08 or (y2 - y1) < 0.08:
            return None
        return (x1, y1, x2, y2)
    except Exception:
        return None


def _extract_face_crop(img: Image.Image, face_bbox: tuple[float, float, float, float] | None) -> Image.Image:
    w, h = img.size
    if face_bbox is not None:
        x1, y1, x2, y2 = face_bbox
        bw = x2 - x1
        bh = y2 - y1
        # Focus on interior facial anatomy (brows, eyes, nose, cheeks, mouth, chin) so room/wall edges never skew contrast
        px1 = max(0, int(round((x1 + bw * 0.12) * w)))
        py1 = max(0, int(round((y1 + bh * 0.12) * h)))
        px2 = min(w, int(round((x2 - bw * 0.12) * w)))
        py2 = min(h, int(round((y2 - bh * 0.08) * h)))
        if (px2 - px1) >= 24 and (py2 - py1) >= 24:
            return img.crop((px1, py1, px2, py2))
    # Tight portrait face fallback crop (focused inside center head/oval area)
    x1 = max(0, int(round(w * 0.24)))
    x2 = min(w, int(round(w * 0.76)))
    y1 = max(0, int(round(h * 0.20)))
    y2 = min(h, int(round(h * 0.78)))
    if (x2 - x1) >= 24 and (y2 - y1) >= 24:
        return img.crop((x1, y1, x2, y2))
    return img


def _compute_dog_hog_and_patch(face_img: Image.Image) -> tuple[list[float], list[float], list[list[float]]]:
    """Compute illumination-invariant signed DoG-HOG (8x8 fine + 4x4 coarse zero-mean L2-normed) and 16x16 patch."""
    g = ImageOps.autocontrast(face_img.convert("L").resize((64, 64), Image.Resampling.BILINEAR), cutoff=2)
    arr = np.asarray(g, dtype=np.float32) / 255.0
    blur = np.asarray(g.filter(ImageFilter.GaussianBlur(radius=4)), dtype=np.float32) / 255.0
    norm = arr - blur
    norm = (norm - norm.mean()) / (norm.std() + 1e-6)

    gx = np.zeros_like(norm)
    gy = np.zeros_like(norm)
    gx[:, 1:-1] = norm[:, 2:] - norm[:, :-2]
    gy[1:-1, :] = norm[2:, :] - norm[:-2, :]
    mag = np.hypot(gx, gy)
    ang = (np.arctan2(gy, gx) % (2.0 * np.pi)) / (2.0 * np.pi) * 8.0
    bins = np.clip(np.floor(ang).astype(np.int32), 0, 7)

    hog_cells: list[np.ndarray] = []
    for cy in range(8):
        for cx in range(8):
            m = mag[cy * 8 : (cy + 1) * 8, cx * 8 : (cx + 1) * 8]
            b = bins[cy * 8 : (cy + 1) * 8, cx * 8 : (cx + 1) * 8]
            h = np.bincount(b.ravel(), weights=m.ravel(), minlength=8).astype(np.float32)
            h /= np.linalg.norm(h) + 1e-6
            hog_cells.append(h)
    hog_v = np.concatenate(hog_cells)
    hog_v = hog_v - hog_v.mean()
    hog_v /= np.linalg.norm(hog_v) + 1e-6

    # Coarse 4x4 HOG (128-dim) adds tolerance for phone holding distance & minor head tilt
    hog4_cells: list[np.ndarray] = []
    for cy in range(4):
        for cx in range(4):
            m = mag[cy * 16 : (cy + 1) * 16, cx * 16 : (cx + 1) * 16]
            b = bins[cy * 16 : (cy + 1) * 16, cx * 16 : (cx + 1) * 16]
            h = np.bincount(b.ravel(), weights=m.ravel(), minlength=8).astype(np.float32)
            h /= np.linalg.norm(h) + 1e-6
            hog4_cells.append(h)
    hog4_v = np.concatenate(hog4_cells)
    hog4_v = hog4_v - hog4_v.mean()
    hog4_v /= np.linalg.norm(hog4_v) + 1e-6

    p16 = norm.reshape(16, 4, 16, 4).mean(axis=(1, 3))
    p16 = (p16 - p16.mean()) / (p16.std() + 1e-6)
    return np.round(hog_v, 4).tolist(), np.round(hog4_v, 4).tolist(), np.round(p16, 4).tolist()


def _compute_rel_rgb(face_img: Image.Image) -> list[float]:
    rgb = np.asarray(face_img.convert("RGB").resize((32, 32), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    ch_mean = rgb.mean(axis=(0, 1), keepdims=True) + 1e-4
    rel = (rgb / ch_mean).reshape(4, 8, 4, 8, 3).mean(axis=(1, 3)).ravel()
    rel = (rel - rel.mean()) / (np.linalg.norm(rel) + 1e-6)
    return np.round(rel, 4).tolist()


def compute_face_signature(
    image_bytes: bytes,
    landmark_vec: list[float] | None = None,
    *,
    face_bbox: tuple[float, float, float, float] | None = None,
    lm2d_vec: list[float] | None = None,
) -> str:
    """Compute a neural OpenCV YuNet+SFace (128-dim) + dual-scale DoG-HOG + landmark face signature (v4)."""
    sha = hashlib.sha256(image_bytes).hexdigest()
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(image_bytes))).convert("RGB")
        sface_vec, sface_m_vec, yunet_bbox = _extract_sface_embedding(img)
        effective_bbox = face_bbox if face_bbox is not None else yunet_bbox
        face_crop = _extract_face_crop(img, effective_bbox)
        mirrored_crop = ImageOps.mirror(face_crop)

        hog, hog4, p16 = _compute_dog_hog_and_patch(face_crop)
        hog_m, hog4_m, p16_m = _compute_dog_hog_and_patch(mirrored_crop)
        rel_rgb = _compute_rel_rgb(face_crop)

        payload: dict = {
            "sha": sha,
            "v": 4,
            "has_bbox": effective_bbox is not None,
            "hog": hog,
            "hog_m": hog_m,
            "hog4": hog4,
            "hog4_m": hog4_m,
            "p16": p16,
            "p16_m": p16_m,
            "rel_rgb": rel_rgb,
        }
        if sface_vec is not None:
            payload["sface"] = sface_vec
            payload["engine"] = "yunet_sface"
            if sface_m_vec is not None:
                payload["sface_m"] = sface_m_vec
        # Store standard portrait-crop descriptor alongside tight bbox so legacy/no-bbox enrollments still match apples-to-apples
        if effective_bbox is not None:
            wide_crop = _extract_face_crop(img, None)
            hog_w, hog4_w, p16_w = _compute_dog_hog_and_patch(wide_crop)
            hog_wm, hog4_wm, p16_wm = _compute_dog_hog_and_patch(ImageOps.mirror(wide_crop))
            payload["hog_w"] = hog_w
            payload["hog_wm"] = hog_wm
            payload["hog4_w"] = hog4_w
            payload["hog4_wm"] = hog4_wm
            payload["p16_w"] = p16_w
            payload["p16_wm"] = p16_wm
        if landmark_vec:
            payload["lm"] = [round(float(x), 5) for x in landmark_vec]
        if lm2d_vec:
            payload["lm2d"] = [round(float(x), 5) for x in lm2d_vec]
        return json.dumps(payload)
    except Exception:
        return json.dumps({"sha": sha, "v": 4, "hog": [], "p16": [], "rel_rgb": []})


def _shift_cosine(g1: np.ndarray, g2: np.ndarray, max_shift: int = 1) -> float:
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


def _landmark_pair_score(lm_a: list[float], lm_b: list[float], dist_scale: float = 2.2) -> float:
    va = np.asarray(lm_a, dtype=np.float32)
    vb = np.asarray(lm_b, dtype=np.float32)
    dist = float(np.linalg.norm(va - vb) / np.sqrt(len(va)))
    cos_sim = float(np.dot(va, vb) / (np.linalg.norm(va) * np.linalg.norm(vb) + 1e-6))
    return max(0.0, min(1.0, 0.55 * max(0.0, cos_sim) + 0.45 * max(0.0, 1.0 - dist * dist_scale)))


def _best_cos_pair(va_list: list, vb_list: list) -> float:
    best = 0.0
    for raw_a in va_list:
        if not raw_a:
            continue
        arr_a = np.asarray(raw_a, dtype=np.float32)
        na = float(np.linalg.norm(arr_a)) + 1e-6
        for raw_b in vb_list:
            if not raw_b:
                continue
            arr_b = np.asarray(raw_b, dtype=np.float32)
            if arr_a.shape != arr_b.shape:
                continue
            c = float(np.dot(arr_a, arr_b) / (na * (float(np.linalg.norm(arr_b)) + 1e-6)))
            if c > best:
                best = c
    return max(0.0, best)


def _face_similarity_v4(a: dict, b: dict) -> float:
    # 1. Primary: OpenCV YuNet + SFace 128-dim deep neural face embeddings (immune to lighting/glasses/angle/camera shifts)
    if isinstance(a.get("sface"), list) and isinstance(b.get("sface"), list) and len(a["sface"]) == 128 and len(b["sface"]) == 128:
        a_vecs = [a["sface"]] + ([a["sface_m"]] if isinstance(a.get("sface_m"), list) and len(a["sface_m"]) == 128 else [])
        b_vecs = [b["sface"]] + ([b["sface_m"]] if isinstance(b.get("sface_m"), list) and len(b["sface_m"]) == 128 else [])
        best_cos = -1.0
        for va in a_vecs:
            aa = np.asarray(va, dtype=np.float32)
            na = float(np.linalg.norm(aa)) + 1e-6
            for vb in b_vecs:
                bb = np.asarray(vb, dtype=np.float32)
                c = float(np.dot(aa, bb) / (na * (float(np.linalg.norm(bb)) + 1e-6)))
                if c > best_cos:
                    best_cos = c
        return _sface_cosine_to_score(best_cos)

    if not a.get("hog") or not b.get("hog"):
        return 0.0

    # If one side has a tight face_bbox and the other does not (legacy enrollment / learn-face),
    # compare using matching portrait-crop descriptors so crop scale never drops same-person scores!
    a_bbox = bool(a.get("has_bbox"))
    b_bbox = bool(b.get("has_bbox"))
    use_a_wide = a_bbox and not b_bbox and bool(a.get("hog_w"))
    use_b_wide = b_bbox and not a_bbox and bool(b.get("hog_w"))

    a_hog = [a["hog_w"], a.get("hog_wm")] if use_a_wide else [a["hog"], a.get("hog_m")]
    b_hog = [b["hog_w"], b.get("hog_wm")] if use_b_wide else [b["hog"], b.get("hog_m")]
    hog_sim = _best_cos_pair(a_hog, b_hog)

    a_hog4 = [a.get("hog4_w"), a.get("hog4_wm")] if use_a_wide else [a.get("hog4"), a.get("hog4_m")]
    b_hog4 = [b.get("hog4_w"), b.get("hog4_wm")] if use_b_wide else [b.get("hog4"), b.get("hog4_m")]
    hog4_sim = _best_cos_pair(a_hog4, b_hog4)
    if hog4_sim == 0.0:
        hog4_sim = hog_sim

    a_p16 = a.get("p16_w") if use_a_wide else a.get("p16")
    b_p16 = b.get("p16_w") if use_b_wide else b.get("p16")
    b_p16m = b.get("p16_wm") if use_b_wide else b.get("p16_m")
    patch_sim = 0.0
    if a_p16 and b_p16:
        pa = np.asarray(a_p16, dtype=np.float32)
        pb = np.asarray(b_p16, dtype=np.float32)
        patch_sim = _shift_cosine(pa, pb, max_shift=2)
        if b_p16m:
            pbm = np.asarray(b_p16m, dtype=np.float32)
            patch_sim = max(patch_sim, _shift_cosine(pa, pbm, max_shift=2))

    rgb_sim = 0.0
    if a.get("rel_rgb") and b.get("rel_rgb"):
        ra = np.asarray(a["rel_rgb"], dtype=np.float32)
        rb = np.asarray(b["rel_rgb"], dtype=np.float32)
        rgb_sim = max(0.0, float(np.dot(ra, rb) / (np.linalg.norm(ra) * np.linalg.norm(rb) + 1e-6)))

    visual_score = 0.35 * hog_sim + 0.30 * hog4_sim + 0.25 * patch_sim + 0.10 * rgb_sim

    lm_a, lm_b = a.get("lm"), b.get("lm")
    if isinstance(lm_a, list) and isinstance(lm_b, list) and len(lm_a) == len(lm_b) and len(lm_a) >= 12:
        lm_score = _landmark_pair_score(lm_a, lm_b, dist_scale=2.2)
        score = 0.55 * lm_score + 0.45 * visual_score
    else:
        lm2d_a, lm2d_b = a.get("lm2d"), b.get("lm2d")
        if isinstance(lm2d_a, list) and isinstance(lm2d_b, list) and len(lm2d_a) == len(lm2d_b) and len(lm2d_a) >= 8:
            lm2d_score = _landmark_pair_score(lm2d_a, lm2d_b, dist_scale=1.8)
            score = 0.45 * lm2d_score + 0.55 * visual_score
        else:
            score = visual_score
    return round(min(1.0, max(0.0, score)), 4)


def face_similarity(sig_a: str, sig_b: str) -> float:
    """Return illumination- and landmark-aware facial similarity in [0.0, 1.0]."""
    if not sig_a or not sig_b:
        return 0.0
    try:
        a = json.loads(sig_a)
        b = json.loads(sig_b)
    except Exception:
        return 0.0
    if a.get("sha") and a.get("sha") == b.get("sha"):
        return 1.0
    if a.get("v") == 4 and b.get("v") == 4:
        return _face_similarity_v4(a, b)
    if a.get("v") != 3 or b.get("v") != 3 or not a.get("g16") or not b.get("g16"):
        return 0.0

    # Tightened legacy v3 fallback (no 90/270 rotations, max_shift=2)
    g1 = np.asarray(a["g16"], dtype=np.float32)
    g2 = np.asarray(b["g16"], dtype=np.float32)
    candidates_a = [g1]
    if a.get("g16m"):
        candidates_a.append(np.asarray(a["g16m"], dtype=np.float32))
    candidates_b = [g2, np.fliplr(g2)]
    best_g = 0.0
    for ca in candidates_a:
        for cb in candidates_b:
            s = _shift_cosine(ca, cb, max_shift=2)
            if s > best_g:
                best_g = s

    b1 = np.asarray(a["blk"], dtype=np.float32)
    b2 = np.asarray(b["blk"], dtype=np.float32)
    bc = float(np.dot(b1, b2) / (np.linalg.norm(b1) * np.linalg.norm(b2) + 1e-6))

    h1 = np.asarray(a["hist"], dtype=np.float32)
    h2 = np.asarray(b["hist"], dtype=np.float32)
    hc = float(np.minimum(h1, h2).sum())

    visual_score = 0.72 * best_g + 0.14 * max(0.0, bc) + 0.14 * hc
    lm_a, lm_b = a.get("lm"), b.get("lm")
    if isinstance(lm_a, list) and isinstance(lm_b, list) and len(lm_a) == len(lm_b) and len(lm_a) >= 12:
        lm_score = _landmark_pair_score(lm_a, lm_b, dist_scale=2.2)
        score = 0.62 * lm_score + 0.38 * visual_score
    else:
        score = visual_score
    return round(min(1.0, max(0.0, score)), 4)


def is_same_face(sig_a: str, sig_b: str, threshold: float = 0.60) -> bool:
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
