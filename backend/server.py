import atexit
import base64
import gc
import io
import json
import os
import re
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import List, Dict, Any, Optional, Tuple

import cv2
import numpy as np
from PIL import Image
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, FileResponse, Response
from pydantic import BaseModel
from rapidocr_onnxruntime import RapidOCR

app = FastAPI(title="Manga Local OCR & Inpaint Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

CLOUD_MODE = os.environ.get("CLOUD_MODE", "0") == "1"

# use_cls=False avoids extra angle-classifier pass on every box; lower threads/side_len in CLOUD_MODE fits 512MB RAM free tiers (e.g. Render)
ocr_engine = RapidOCR(
    det_limit_side_len=960 if CLOUD_MODE else 1280,
    det_thresh=0.2,
    det_box_thresh=0.35,
    use_cls=False,
    intra_op_num_threads=int(os.environ.get("OCR_THREADS", "1" if CLOUD_MODE else "4")),
)


class ProcessRequest(BaseModel):
    base64: str
    mimeType: str = "image/jpeg"
    provider: Optional[str] = None
    visionOcr: Optional[bool] = None


class OpenCodeTranslateRequest(BaseModel):
    model: Optional[str] = None
    blocks: List[Dict[str, Any]]
    extraContext: str = ""
    tone: str = "natural"
    glossary: str = ""
    contextBase64: Optional[str] = None
    opencodeUrl: Optional[str] = None
    opencodePassword: Optional[str] = None
    mode: str = "manga"


TONE_INSTRUCTIONS = {
    "natural": "Use natural, modern Thai dialogue (ฉัน/นาย/เธอ/ผม) that reads smoothly.",
    "rough": "Use raw, rough, edgy, street-slang Thai dialogue (กู/มึง/แก/ไอ้เวร/แม่ง) with strong attitude and punchy phrasing.",
    "royal": "Use noble, royal, fantasy-aristocratic Thai (ข้า/ท่าน/ฝ่าบาท/หม่อมฉัน/กระหม่อม) with elegant, dignified wording.",
    "wuxia": "Use classic Chinese martial arts / murim Thai style (ข้า/เจ้า/ศิษย์พี่/ผู้น้อย/ประมุข/ยุทธภพ) with dramatic wuxia flair.",
    "romcom": "Use cute, lively, casual youth Thai dialogue with warm romantic-comedy charm.",
    "mature_sweet": "Use warm, intimate, affectionate Thai dialogue for mature romance manga.",
    "mature_shy": "Use shy, gentle, hesitant, soft-spoken Thai dialogue with tender emotional nuance.",
    "mature_bold": "Use direct, passionate, emotionally expressive Thai dialogue for mature manga.",
    "mature_raw": "Use raw, unfiltered, intense spoken Thai dialogue matching dramatic mature manga.",
}


# ---------------------------------------------------------------------------
# Persistent OpenCode HTTP Server + Reusable Session Pool (eliminates CLI cold start)
# ---------------------------------------------------------------------------
class OpenCodePool:
    def __init__(self):
        self._lock = threading.Lock()
        self._server_proc: Optional[subprocess.Popen] = None
        self._server_url: Optional[str] = None
        self._sessions: Dict[Tuple[str, str], List[Dict[str, Any]]] = {}
        self._cached_password: Optional[str] = None
        self._models_cache: Tuple[float, List[str]] = (0.0, [])
        atexit.register(self.shutdown)

    def get_default_password(self) -> str:
        if self._cached_password is not None:
            return self._cached_password
        try:
            cfg_path = os.path.expanduser("~/.config/opencode/service.json")
            if os.path.exists(cfg_path):
                with open(cfg_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    pw = str(data.get("password") or "")
                    self._cached_password = pw
                    return pw
        except Exception:
            pass
        self._cached_password = ""
        return ""

    @staticmethod
    def _auth_header(password: str) -> str:
        token = base64.b64encode(f"opencode:{password}".encode("utf-8")).decode("ascii")
        return f"Basic {token}"

    def _http_json(
        self,
        method: str,
        url: str,
        password: str,
        body: Optional[Dict[str, Any]] = None,
        timeout: float = 20.0,
    ) -> Any:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"}
        if password:
            headers["Authorization"] = self._auth_header(password)
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace").strip()
            if not raw:
                return None
            return json.loads(raw)

    def _is_alive(self, base_url: str, password: str) -> bool:
        try:
            self._http_json("GET", f"{base_url}/api/session", password, timeout=2.0)
            return True
        except Exception:
            return False

    def ensure_server(self, base_url: str, password: str) -> Tuple[str, str]:
        base = (base_url or "http://127.0.0.1:4096").rstrip("/")
        pw = password or self.get_default_password()

        if self._is_alive(base, pw):
            return base, pw

        # If our dedicated local pool server is already alive, reuse it immediately (0ms wait!)
        if self._server_url and self._is_alive(self._server_url, "mtt_pool_local"):
            return self._server_url, "mtt_pool_local"

        with self._lock:
            if self._is_alive(base, pw):
                return base, pw
            if self._server_url and self._is_alive(self._server_url, "mtt_pool_local"):
                return self._server_url, "mtt_pool_local"

            parsed = urllib.parse.urlparse(base)
            host = parsed.hostname or "127.0.0.1"
            if host not in ("127.0.0.1", "localhost"):
                return base, pw

            # Spin up ONE dedicated persistent opencode serve on port 4099 with OPENCODE_SERVER_PASSWORD
            # (avoids 401 collisions with any existing OpenCode Desktop/CLI server on port 4096!)
            pool_port = 4099
            pool_pw = "mtt_pool_local"
            pool_url = f"http://127.0.0.1:{pool_port}"
            if self._server_proc is None or self._server_proc.poll() is not None:
                env = os.environ.copy()
                env["OPENCODE_SERVER_PASSWORD"] = pool_pw
                env["OPENCODE_PASSWORD"] = pool_pw
                env["OPENCODE_CONFIG_CONTENT"] = '{"mcp":{"servers":{}}}'
                creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
                self._server_proc = subprocess.Popen(
                    ["opencode", "serve", "--hostname", "127.0.0.1", "--port", str(pool_port)],
                    env=env,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    shell=True,
                    creationflags=creation_flags,
                )
                self._server_url = pool_url

            deadline = time.time() + 10.0
            while time.time() < deadline:
                if self._is_alive(pool_url, pool_pw):
                    return pool_url, pool_pw
                time.sleep(0.20)

        return base, pw

    @staticmethod
    def _parse_model(model_spec: str) -> Dict[str, str]:
        # Format: provider/model[#variant]
        # Only Qwen models support variant="none" cleanly; DeepSeek hangs if variant="none" is sent!
        spec = (model_spec or "opencode-go/deepseek-v4.1-flash").strip()
        variant = None
        if "#" in spec:
            spec, variant = spec.rsplit("#", 1)
        if "/" in spec:
            provider_id, model_id = spec.split("/", 1)
        else:
            provider_id, model_id = "opencode-go", spec
        obj = {"providerID": provider_id, "id": model_id}
        if variant:
            obj["variant"] = variant
        elif "qwen" in model_id.lower():
            obj["variant"] = "none"
        return obj

    def _checkout_session(self, base_url: str, password: str, model_spec: str) -> Dict[str, Any]:
        key = (base_url, model_spec)
        with self._lock:
            bucket = self._sessions.get(key)
            if bucket:
                return bucket.pop()

        model_obj = self._parse_model(model_spec)
        sid = f"ses_mtt_{uuid.uuid4().hex[:12]}"
        try:
            resp = self._http_json(
                "POST",
                f"{base_url}/api/session",
                password,
                body={"id": sid, "model": model_obj},
                timeout=15.0,
            )
        except Exception:
            # Fallback to variant="low" if a model doesn't support variant="none"
            model_obj["variant"] = "low"
            resp = self._http_json(
                "POST",
                f"{base_url}/api/session",
                password,
                body={"id": sid, "model": model_obj},
                timeout=15.0,
            )
        real_sid = (resp or {}).get("data", {}).get("id") or sid
        return {"sid": real_sid, "seen_ids": set(), "uses": 0, "key": key}

    def _release_session(self, base_url: str, password: str, sess: Dict[str, Any], discard: bool = False):
        if discard or sess["uses"] >= 20:
            try:
                self._http_json("DELETE", f"{base_url}/api/session/{sess['sid']}", password, timeout=5.0)
            except Exception:
                pass
            return
        with self._lock:
            self._sessions.setdefault(sess["key"], []).append(sess)

    def prompt(self, base_url: str, password: str, model_spec: str, text: str, timeout: float = 60.0) -> str:
        base, pw = self.ensure_server(base_url, password)
        sess = self._checkout_session(base, pw, model_spec)
        discard = False
        try:
            msg_id = f"msg_mtt_{uuid.uuid4().hex[:12]}"
            self._http_json(
                "POST",
                f"{base}/api/session/{sess['sid']}/prompt",
                pw,
                body={"id": msg_id, "text": text},
                timeout=30.0,
            )

            deadline = time.time() + timeout
            while time.time() < deadline:
                time.sleep(0.08)
                msgs_resp = self._http_json(
                    "GET", f"{base}/api/session/{sess['sid']}/message", pw, timeout=15.0
                )
                msgs = (msgs_resp or {}).get("data") or []
                for m in reversed(msgs):
                    mid = m.get("id")
                    if m.get("type") != "assistant" or not mid or mid in sess["seen_ids"]:
                        continue
                    err_obj = m.get("error")
                    if err_obj:
                        sess["seen_ids"].add(mid)
                        discard = True
                        err_msg = err_obj.get("message") if isinstance(err_obj, dict) else str(err_obj)
                        err_type = err_obj.get("type", "") if isinstance(err_obj, dict) else ""
                        raise RuntimeError(f"OPENCODE_ERR:{err_type}:{err_msg}")
                    t_info = m.get("time") or {}
                    if not t_info.get("completed"):
                        continue
                    sess["seen_ids"].add(mid)
                    sess["uses"] += 1
                    content = m.get("content")
                    if isinstance(content, list):
                        text_parts = [
                            str(c.get("text") or "")
                            for c in content
                            if isinstance(c, dict) and c.get("type") == "text"
                        ]
                        if text_parts:
                            return "\n".join(text_parts).strip()
                    if isinstance(m.get("text"), str) and m["text"].strip():
                        return m["text"].strip()
                    return ""
            discard = True
            raise TimeoutError("OpenCode HTTP response timed out")
        except Exception:
            discard = True
            raise
        finally:
            self._release_session(base, pw, sess, discard=discard)

    def list_models(self) -> List[str]:
        now = time.time()
        ts, cached = self._models_cache
        if cached and (now - ts) < 120.0:
            return cached
        proc = subprocess.run(
            ["opencode", "models"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
            shell=True,
        )
        lines = sorted(
            set(
                ln.strip()
                for ln in (proc.stdout or "").splitlines()
                if "/" in ln.strip() and not ln.strip().startswith("{")
            )
        )
        if lines:
            self._models_cache = (now, lines)
        return lines

    def shutdown(self):
        if self._server_proc and self._server_proc.poll() is None:
            try:
                self._server_proc.terminate()
            except Exception:
                pass


opencode_pool = OpenCodePool()


def ollama_vision_ocr(
    crop_bgr: np.ndarray,
    model: str = "qwen2.5vl:7b",
    keep_alive: str = "5m",
) -> Optional[str]:
    """Use local Ollama Vision model to accurately read vertical CJK/Japanese/Korean manga bubbles."""
    try:
        # Downscale oversized crops so VLM processes 3-4x fewer vision tokens with crisp readability
        ch, cw = crop_bgr.shape[:2]
        max_side = 448
        if max(ch, cw) > max_side:
            scale = max_side / float(max(ch, cw))
            crop_bgr = cv2.resize(
                crop_bgr,
                (max(1, int(cw * scale)), max(1, int(ch * scale))),
                interpolation=cv2.INTER_AREA,
            )

        ok, buf = cv2.imencode(".jpg", crop_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
        if not ok:
            return None
        b64 = base64.b64encode(buf.tobytes()).decode("ascii")
        payload = json.dumps({
            "model": model,
            "prompt": "Transcribe ALL text inside this manga speech bubble accurately in reading order (vertical right-to-left if Chinese/Japanese). Output ONLY the transcribed text, no explanation or quotes.",
            "images": [b64],
            "stream": False,
            "keep_alive": keep_alive,
            "options": {"temperature": 0.1, "num_predict": 96, "num_ctx": 1024},
        }).encode("utf-8")
        req = urllib.request.Request(
            "http://127.0.0.1:11434/api/generate",
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=25) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            txt = (data.get("response") or "").strip().strip('"\' ')
            return txt if txt else None
    except Exception:
        return None


@app.get("/", response_class=HTMLResponse)
def root_page(request: Request):
    base_url = str(request.base_url).rstrip("/")
    mode_label = "☁️ 24/7 Cloud Mode (Hugging Face / Docker)" if CLOUD_MODE else "💻 Local Mode"
    return f"""<!doctype html>
<html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Manga Thai Translator Backend</title>
<style>
  body{{font-family:-apple-system,sans-serif;background:#0f111a;color:#f1f5f9;margin:0;padding:24px;line-height:1.6;}}
  .card{{max-width:520px;margin:24px auto;background:#181c2a;border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:24px;}}
  h1{{font-size:20px;margin:0 0 8px;}}
  .badge{{display:inline-block;background:rgba(124,92,255,.2);color:#c4b5fd;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;margin-bottom:14px;}}
  .btn{{display:block;text-align:center;background:linear-gradient(135deg,#7c5cff,#e11d48);color:#fff;text-decoration:none;font-weight:700;padding:12px;border-radius:12px;margin:14px 0;font-size:15px;}}
  code{{background:#0b0d14;padding:3px 8px;border-radius:6px;color:#34d399;word-break:break-all;}}
  p{{color:#cbd5e1;font-size:14px;}}
</style></head><body><div class="card">
  <h1>Manga & Video Thai Translator Backend</h1>
  <div class="badge">{mode_label} • Online</div>
  <p>คัดลอก URL นี้ไปวางในช่อง <b>Cloud Backend URL (24 ชม.)</b> ใน Chrome Extension หรือ iOS Safari:</p>
  <p><code>{base_url}</code></p>
  <a class="btn" href="/ios">📱 ติดตั้งบน iPhone / iOS Safari</a>
  <p style="font-size:12px;color:#94a3b8;">Health Check: <a href="/health" style="color:#a78bfa;">/health</a></p>
</div></body></html>"""


@app.get("/ping")
def ping():
    return {"ok": True}


@app.get("/health")
def health():
    return {
        "ok": True,
        "cloud": CLOUD_MODE,
        "engine": "RapidOCR + Fast ROI Inpaint" + (" (Cloud 24/7)" if CLOUD_MODE else " + OpenCode HTTP Pool"),
    }


@app.get("/ios", response_class=HTMLResponse)
def ios_install_page():
    return """<!doctype html>
<html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ติดตั้ง Manga & Video Thai Translator บน iOS</title>
<style>
  body{font-family:-apple-system,sans-serif;background:#0f111a;color:#f1f5f9;margin:0;padding:24px;line-height:1.6;}
  .card{max-width:460px;margin:0 auto;background:#181c2a;border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:22px;}
  h1{font-size:20px;margin:0 0 10px;}
  .btn{display:block;text-align:center;background:linear-gradient(135deg,#7c5cff,#e11d48);color:#fff;text-decoration:none;font-weight:700;padding:14px;border-radius:12px;margin:16px 0;font-size:16px;}
  ol{padding-left:20px;color:#cbd5e1;font-size:14px;}
  li{margin-bottom:8px;}
  code{background:#0b0d14;padding:2px 6px;border-radius:6px;color:#a78bfa;}
</style></head><body><div class="card">
  <h1>📱 ติดตั้งระบบแปลไทยบน iOS Safari</h1>
  <a class="btn" href="/ios/manga-sub-ios.user.js" download="manga-sub-ios.user.js">⬇️ ดาวน์โหลดสคริปต์ (.user.js)</a>
  <ol>
    <li>กดปุ่มดาวน์โหลดด้านบน แล้วกด <b>Download</b></li>
    <li>เปิดแอป <b>Files (ไฟล์)</b> → โฟลเดอร์ <b>Downloads</b></li>
    <li>ย้ายไฟล์ <code>manga-sub-ios.user.js</code> ไปวางไว้ใน <b>On My iPhone → Userscripts</b></li>
    <li>ไปที่ <b>Settings → Apps → Safari → Extensions → Userscripts</b> → เปิดสวิตช์และเลือก <b>Allow</b> ทุกเว็บไซต์</li>
    <li>เปิด Safari เข้าเว็บมังงะ / YouTube / Patreon จะเห็นปุ่มวงกลม <b>แปล</b> มุมขวาล่างทันที!</li>
  </ol>
</div></body></html>"""


@app.get("/ios/manga-sub-ios.user.js")
def ios_userscript_file(request: Request):
    script_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "ios", "manga-sub-ios.user.js"))
    if not os.path.exists(script_path):
        raise HTTPException(status_code=404, detail="iOS userscript not found")
    # If served from a Cloud HTTPS host (e.g. Hugging Face Spaces), pre-fill DEFAULT_CLOUD_URL automatically!
    if CLOUD_MODE:
        with open(script_path, "r", encoding="utf-8") as f:
            content = f.read()
        base_url = str(request.base_url).rstrip("/")
        if base_url.startswith("http://") and ("hf.space" in base_url or "onrender.com" in base_url):
            base_url = "https://" + base_url[len("http://"):]
        content = content.replace("const DEFAULT_CLOUD_URL = '';", f"const DEFAULT_CLOUD_URL = '{base_url}';", 1)
        return Response(
            content=content,
            media_type="text/javascript; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="manga-sub-ios.user.js"'},
        )
    return FileResponse(
        script_path,
        media_type="text/javascript; charset=utf-8",
        filename="manga-sub-ios.user.js",
    )


@app.get("/opencode/models")
def list_opencode_models():
    try:
        return {"models": opencode_pool.list_models()}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


def extract_translations_json(raw: str) -> Optional[Dict[str, Any]]:
    cleaned = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", raw or "").strip()
    for pattern in [r"```(?:json)?\s*(\{[\s\S]*?\})\s*```", r"(\{[\s\S]*?\"translations\"[\s\S]*?\})"]:
        for m in re.finditer(pattern, cleaned):
            try:
                obj = json.loads(m.group(1))
                if isinstance(obj, dict) and isinstance(obj.get("translations"), list):
                    return obj
            except Exception:
                continue
    m = re.search(r"\{[\s\S]*\}", cleaned)
    if m:
        try:
            obj = json.loads(m.group(0))
            if isinstance(obj, dict) and isinstance(obj.get("translations"), list):
                return obj
        except Exception:
            pass
    return None


@app.post("/opencode/translate")
def translate_with_opencode(req: OpenCodeTranslateRequest):
    if not req.blocks:
        return {"translations": []}

    tone_guide = TONE_INSTRUCTIONS.get(req.tone) or (
        req.tone if req.tone and req.tone != "natural" else TONE_INSTRUCTIONS["natural"]
    )
    if req.mode == "subtitle":
        prompt = "\n".join(
            filter(
                None,
                [
                    "You are an expert Thai subtitle translator for YouTube/Patreon videos and reactions.",
                    f"STYLE: {tone_guide}",
                    "STRICT RULES:",
                    "- Input lines are consecutive spoken English subtitles in chronological order. Translate each line into natural, concise, fluent spoken Thai so consecutive lines flow smoothly together.",
                    "- Translate EVERY line (NEVER return empty string for exclamations like Whoa, Wait, Oh my god, Boom).",
                    "- Output 100% THAI SCRIPT ONLY (plus basic punctuation/numbers if needed). NEVER output Chinese, Arabic, Japanese, Korean, or Russian characters.",
                    "- Fix minor speech-to-text auto-caption typos using context.",
                    f"Video Title: {req.extraContext or 'Video'}",
                    f"GLOSSARY: {req.glossary}" if req.glossary else "",
                    'Reply ONLY with valid JSON (no markdown, no explanation): {"translations": [{"id": 1, "thai": "..."}]}',
                    "Lines:\n"
                    + json.dumps(
                        [{"id": b.get("id"), "text": b.get("original", "")} for b in req.blocks],
                        ensure_ascii=False,
                    ),
                ],
            )
        )
    else:
        prompt = "\n".join(
            filter(
                None,
                [
                    "You are an expert manga/manhwa/manhua translator specializing in natural, idiomatic Thai.",
                    "The OCR blocks below are ordered top-to-bottom on the same comic page. Read ALL blocks together first for consistent pronouns and dialogue continuity, then translate every block into crisp, natural Thai.",
                    f"TRANSLATION TONE/STYLE: {tone_guide}",
                    'RULES: Output 100% THAI SCRIPT ONLY (NEVER output Chinese, Arabic, Japanese, Korean, or Russian characters). NEVER flip subject/object. Rejoin any hyphenated English words split across lines (e.g., "HUN- NI- GAN" = "Hunnigan"). TRANSLATE EVERY SINGLE BLOCK — NEVER return empty string "" (even short shouts, gasps, or sound words like ARGH, GASP, CRASH, HMPH must be translated into Thai like อ๊าก!, เฮือก!, โครม!, หึ! so no speech bubble is ever left blank). Fix minor OCR typos from context. Keep each Thai line concise to fit cleanly inside its speech bubble.',
                    f"Context/Title: {req.extraContext or 'Manga'}",
                    f"STRICT GLOSSARY: {req.glossary}" if req.glossary else "",
                    'Reply ONLY with valid JSON (no markdown, no explanation): {"translations": [{"id": 0, "thai": "..."}]}',
                    "Blocks:\n"
                    + json.dumps(
                        [{"id": b.get("id"), "original": b.get("original", "")} for b in req.blocks],
                        ensure_ascii=False,
                    ),
                ],
            )
        )

    effective_model = req.model or "opencode-go/deepseek-v4.1-flash"
    foreign_re = re.compile(r"[^\u0E00-\u0E7F\u0000-\u007F\u2000-\u206F]+")

    def sanitize_parsed(parsed_obj: Dict[str, Any]) -> Dict[str, Any]:
        for t in parsed_obj.get("translations", []):
            if isinstance(t, dict) and isinstance(t.get("thai"), str):
                if foreign_re.search(t["thai"]):
                    t["thai"] = re.sub(r"\s+", " ", foreign_re.sub("", t["thai"])).strip()
        return parsed_obj

    # Primary fast path: Persistent OpenCode v2 HTTP API with reusable session (1.9-2.8s!)
    # If a -free model hits provider.free-limit, automatically fallback to the matching opencode-go/ model!
    candidate_models = [effective_model]
    if effective_model.startswith("opencode/") and effective_model.endswith("-free"):
        candidate_models.append("opencode-go/" + effective_model[len("opencode/"):-len("-free")])

    for cand_model in candidate_models:
        try:
            output = opencode_pool.prompt(
                base_url=req.opencodeUrl or "http://127.0.0.1:4096",
                password=req.opencodePassword or "",
                model_spec=cand_model,
                text=prompt,
                timeout=25.0,
            )
            parsed = extract_translations_json(output)
            if parsed:
                return sanitize_parsed(parsed)
        except RuntimeError as rt_err:
            if "provider.free-limit" in str(rt_err) and cand_model != candidate_models[-1]:
                continue
            break
        except Exception:
            break

    # Fallback: CLI opencode run (if serve API is unavailable or returned non-JSON)
    model_cli = effective_model if "#" in effective_model else f"{effective_model}#low"
    cmd = ["opencode", "run", "-m", model_cli]
    temp_img_path = None
    try:
        attach_image = bool(req.contextBase64) and not (req.tone or "").startswith("mature_")
        if attach_image:
            fd, temp_img_path = tempfile.mkstemp(suffix=".jpg", prefix="mtt_ctx_")
            os.close(fd)
            with open(temp_img_path, "wb") as f:
                f.write(base64.b64decode(req.contextBase64))
            cmd += ["-f", temp_img_path]

        proc = subprocess.run(
            cmd,
            input=prompt,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=90,
            shell=True,
        )
        output = (proc.stdout or "").strip()
        parsed = extract_translations_json(output)

        if not parsed and temp_img_path:
            proc = subprocess.run(
                ["opencode", "run", "-m", model_cli],
                input=prompt,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=90,
                shell=True,
            )
            output = (proc.stdout or "").strip()
            parsed = extract_translations_json(output)

        if not parsed:
            raise HTTPException(
                status_code=500,
                detail=f"OpenCode ไม่ได้ส่ง JSON กลับมา: {(output or proc.stderr)[:160]}",
            )
        return sanitize_parsed(parsed)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if temp_img_path and os.path.exists(temp_img_path):
            try:
                os.remove(temp_img_path)
            except OSError:
                pass


def group_ocr_boxes(
    items: List[Dict[str, Any]], img_w: int, img_h: int, gray: Optional[np.ndarray] = None
) -> List[Dict[str, Any]]:
    """Group nearby OCR text lines that belong to the same speech bubble."""
    if not items:
        return []

    def has_vertical_border(a: Dict[str, Any], b: Dict[str, Any]) -> bool:
        if gray is None:
            return False
        left_x = int(min(a["x2"], b["x2"]))
        right_x = int(max(a["x1"], b["x1"]))
        if right_x - left_x < 2:
            return False
        y1 = max(0, int(min(a["y1"], b["y1"])))
        y2 = min(img_h, int(max(a["y2"], b["y2"])))
        x1 = max(0, left_x)
        x2 = min(img_w, right_x)
        if y2 - y1 < 4 or x2 - x1 < 2:
            return False
        strip = gray[y1:y2, x1:x2]
        dark_ratio_per_col = np.mean(strip < 90, axis=0)
        return bool(np.max(dark_ratio_per_col) > 0.45)

    n = len(items)
    parent = list(range(n))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(i, j):
        ri, rj = find(i), find(j)
        if ri != rj:
            parent[ri] = rj

    for i in range(n):
        a = items[i]
        ah = max(12.0, a["y2"] - a["y1"])
        aw = max(12.0, a["x2"] - a["x1"])
        for j in range(i + 1, n):
            b = items[j]
            bh = max(12.0, b["y2"] - b["y1"])
            bw = max(12.0, b["x2"] - b["x1"])
            ref_h = max(ah, bh)

            h_overlap = min(a["x2"], b["x2"]) - max(a["x1"], b["x1"])
            v_overlap = min(a["y2"], b["y2"]) - max(a["y1"], b["y1"])
            h_gap = max(0.0, -h_overlap)
            v_gap = max(0.0, -v_overlap)

            cx_a = (a["x1"] + a["x2"]) * 0.5
            cx_b = (b["x1"] + b["x2"]) * 0.5
            is_stacked = (
                h_overlap >= min(aw, bw) * 0.45
                and abs(cx_a - cx_b) <= max(aw, bw) * 0.45
                and v_gap <= ref_h * 1.15
                and v_overlap < ref_h * 0.5
            )
            is_vertical_cols = (
                ah > aw * 1.4
                and bh > bw * 1.4
                and v_overlap >= min(ah, bh) * 0.30
                and h_gap <= max(aw, bw) * 0.95
                and not has_vertical_border(a, b)
            )

            if is_stacked or is_vertical_cols:
                union(i, j)

    groups: Dict[int, List[Dict[str, Any]]] = {}
    for i in range(n):
        r = find(i)
        groups.setdefault(r, []).append(items[i])

    blocks = []
    for idx, grp in enumerate(groups.values()):
        vert_count = sum(1 for it in grp if (it["y2"] - it["y1"]) > (it["x2"] - it["x1"]) * 1.35)
        is_vertical = vert_count > len(grp) / 2
        if is_vertical:
            grp.sort(key=lambda it: (-it["x1"], it["y1"]))
        else:
            grp.sort(key=lambda it: (it["y1"], it["x1"]))
        x1 = min(it["x1"] for it in grp)
        y1 = min(it["y1"] for it in grp)
        x2 = max(it["x2"] for it in grp)
        y2 = max(it["y2"] for it in grp)
        parts = [it["text"].strip() for it in grp if it["text"].strip()]
        # Smart de-hyphenation for English manga bubbles split across lines (e.g. "HUN-" + "NI-" + "GAN," -> "HUNNIGAN,")
        text = ""
        for p in parts:
            if not text:
                text = p
            elif (
                not is_vertical
                and re.search(r"[A-Za-z]-$", text)
                and not text.endswith("--")
                and re.match(r"^[A-Za-z]", p)
            ):
                text = text[:-1] + p
            else:
                text = text + " " + p
        if not text:
            continue
        avg_score = sum(float(it.get("score", 1.0)) for it in grp) / max(1, len(grp))

        blocks.append({
            "id": idx,
            "x1": int(x1),
            "y1": int(y1),
            "x2": int(x2),
            "y2": int(y2),
            "box_2d": [
                int(round((y1 / img_h) * 1000)),
                int(round((x1 / img_w) * 1000)),
                int(round((y2 / img_h) * 1000)),
                int(round((x2 / img_w) * 1000)),
            ],
            "original": text,
            "is_vertical": is_vertical,
            "avg_score": avg_score,
        })

    blocks.sort(key=lambda b: (b["y1"], b["x1"]))
    for idx, b in enumerate(blocks):
        b["id"] = idx
    return blocks


@app.post("/process")
def process_image(req: ProcessRequest):
    try:
        img_bytes = base64.b64decode(req.base64)
        np_arr = np.frombuffer(img_bytes, np.uint8)
        img = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
        if img is None:
            try:
                pil_img = Image.open(io.BytesIO(img_bytes)).convert("RGB")
                img = cv2.cvtColor(np.array(pil_img), cv2.COLOR_RGB2BGR)
            except Exception:
                raise HTTPException(status_code=400, detail="Invalid image data")

        H, W = img.shape[:2]

        slice_h = max(1400, int(W * 2.0))
        raw_items = []
        mask = np.zeros((H, W), dtype=np.uint8)

        if H <= W * 2.4:
            slices = [(0, H)]
        else:
            slices = []
            step = slice_h - 120
            y = 0
            while y < H:
                y_end = min(H, y + slice_h)
                slices.append((y, y_end))
                if y_end == H:
                    break
                y += step

        VALID_SHORT_WORDS = {
            "I", "A", "IM", "ID", "NO", "OK", "GO", "HI", "OH", "AH", "ME", "UP", "IN", "ON",
            "IT", "IS", "HE", "WE", "DO", "SO", "MY", "BY", "TO", "OF", "IF", "OR",
            "AM", "BE", "AT", "AS", "AN", "US", "HA", "EH", "HM", "YO", "OW", "UH",
            "YA", "YE", "NA", "AW", "SH",
        }

        seen_centers = []
        for sy, ey in slices:
            crop = img[sy:ey, 0:W]
            result, _ = ocr_engine(crop)
            if not result:
                continue
            for poly, text, score in result:
                t = (text or "").strip()
                if score < 0.50 or not t:
                    continue
                if re.fullmatch(r"[A-Za-z]{0,2}\d{1,3}[A-Za-z]{0,1}", t):
                    continue
                alpha_only = re.sub(r"[^A-Za-z]", "", t)
                has_cjk = bool(re.search(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]", t))
                if not alpha_only and not has_cjk:
                    continue
                if not alpha_only and has_cjk and score < 0.55:
                    continue
                if alpha_only and len(alpha_only) == 1 and alpha_only.upper() not in {"I", "A"}:
                    continue
                # Keep 2-letter hyphenated word syllables (e.g. "NI-" in "HUN-NI-GAN")!
                is_hyphen_part = t.endswith("-") or t.startswith("-")
                if alpha_only and len(alpha_only) == 2 and not is_hyphen_part and score < 0.82 and alpha_only.upper() not in VALID_SHORT_WORDS:
                    continue
                pts = np.array(poly, dtype=np.float32)
                pts[:, 1] += sy

                x1, y1 = float(np.min(pts[:, 0])), float(np.min(pts[:, 1]))
                x2, y2 = float(np.max(pts[:, 0])), float(np.max(pts[:, 1]))
                cx, cy = (x1 + x2) / 2.0, (y1 + y2) / 2.0

                if any(abs(cx - ox) < 15 and abs(cy - oy) < 15 for ox, oy in seen_centers):
                    continue
                seen_centers.append((cx, cy))

                cv2.fillPoly(mask, [pts.astype(np.int32)], 255)

                raw_items.append({
                    "x1": x1,
                    "y1": y1,
                    "x2": x2,
                    "y2": y2,
                    "text": text.strip(),
                    "score": float(score),
                })

        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        blocks = group_ocr_boxes(raw_items, W, H, gray)
        cleaned = img.copy()

        # Phase 1: Whiten closed white speech bubbles FIRST (instant, avoids expensive cv2.inpaint on them!)
        cleaned_block_ids = set()
        vision_jobs: List[Tuple[Dict[str, Any], int, int, int, int, int]] = []
        drop_block_ids = set()
        bubble_blocks_map: Dict[int, List[Dict[str, Any]]] = {}
        bubble_geom_map: Dict[int, Tuple[int, int, int, int]] = {}

        if blocks:
            white_bin = (gray > 220).astype(np.uint8) * 255
            _, labels, stats, _ = cv2.connectedComponentsWithStats(white_bin, connectivity=4)
            cleaned_bubbles = set()
            cjk_bubble_owner: Dict[int, int] = {}
            cjk_bubble_siblings: Dict[int, List[int]] = {}
            erode_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))

            for b in blocks:
                roi_lbls = labels[max(0, b["y1"]):min(H, b["y2"]), max(0, b["x1"]):min(W, b["x2"])]
                nz = roi_lbls[roi_lbls > 0]
                if nz.size == 0:
                    continue
                vals, counts = np.unique(nz, return_counts=True)
                lbl = int(vals[np.argmax(counts)])

                # If another block in this same closed white bubble is queued for full-bubble Vision OCR, track sibling
                if lbl in cjk_bubble_owner:
                    cjk_bubble_siblings.setdefault(lbl, []).append(b["id"])
                    cleaned_block_ids.add(b["id"])
                    bubble_blocks_map.setdefault(lbl, []).append(b)
                    continue
                if lbl in cleaned_bubbles:
                    cleaned_block_ids.add(b["id"])
                    bubble_blocks_map.setdefault(lbl, []).append(b)
                    continue

                bx, by, bw, bh, area = map(int, stats[lbl])
                touches_edge = (bx <= 1 or by <= 1 or (bx + bw) >= W - 1 or (by + bh) >= H - 1)
                if not touches_edge and 1200 < area < (W * H * 0.35) and bw > 30 and bh > 30:
                    cleaned_bubbles.add(lbl)
                    cleaned_block_ids.add(b["id"])
                    bubble_blocks_map.setdefault(lbl, []).append(b)
                    bubble_geom_map[lbl] = (bx, by, bw, bh)
                    sub_mask = (labels[by:by + bh, bx:bx + bw] == lbl).astype(np.uint8) * 255
                    contours, _ = cv2.findContours(sub_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                    filled = np.zeros_like(sub_mask)
                    cv2.drawContours(filled, contours, -1, 255, -1)
                    inner = cv2.erode(filled, erode_k, iterations=1)
                    cleaned[by:by + bh, bx:bx + bw][inner > 0] = (255, 255, 255)
                    # Clear mask inside whitened bubble so Phase 2 ROI inpaint skips it completely
                    mask[by:by + bh, bx:bx + bw][inner > 0] = 0

                    # Smart Vision OCR trigger: ONLY call Qwen2.5-VL for vertical CJK or low-confidence CJK
                    # (skip high-confidence horizontal CJK/Korean where RapidOCR is already fast & accurate)
                    orig_txt = b.get("original", "")
                    has_cjk = bool(re.search(r"[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]", orig_txt))
                    needs_vision = (
                        not CLOUD_MODE
                        and has_cjk
                        and (req.visionOcr is not False)
                        and (
                            b.get("is_vertical", False)
                            or bh > bw * 1.25
                            or b.get("avg_score", 1.0) < 0.80
                            or len(orig_txt.strip()) <= 2
                        )
                    )
                    if needs_vision:
                        cjk_bubble_owner[lbl] = b["id"]
                        vision_jobs.append((b, lbl, bx, by, bw, bh))

            # Smart Speech Bubble Expansion: for single-block closed white bubbles, gently expand the text box
            # into the clean white interior so Thai dialogue has natural scanlation margins and readable font size!
            for lbl, b_list in bubble_blocks_map.items():
                if len(b_list) != 1 or lbl not in bubble_geom_map:
                    continue
                b = b_list[0]
                bx, by, bw, bh = bubble_geom_map[lbl]
                # Only expand if the bubble isn't a huge panel background
                if bw <= W * 0.72 and bh <= H * 0.35:
                    pad_x = max(8, int(bw * 0.14))
                    pad_y = max(8, int(bh * 0.16))
                    safe_x1 = bx + pad_x
                    safe_y1 = by + pad_y
                    safe_x2 = bx + bw - pad_x
                    safe_y2 = by + bh - pad_y
                    if safe_x2 - safe_x1 > 28 and safe_y2 - safe_y1 > 22:
                        # Blend safe bubble interior with OCR box (never shrink below OCR box)
                        b["x1"] = min(b["x1"], safe_x1)
                        b["y1"] = min(b["y1"], safe_y1)
                        b["x2"] = max(b["x2"], safe_x2)
                        b["y2"] = max(b["y2"], safe_y2)
                        b["box_2d"] = [
                            int(round((b["y1"] / H) * 1000)),
                            int(round((b["x1"] / W) * 1000)),
                            int(round((b["y2"] / H) * 1000)),
                            int(round((b["x2"] / W) * 1000)),
                        ]

        # Run queued Vision OCR jobs; release VRAM immediately on last bubble if provider == "ollama"
        if vision_jobs:
            is_ollama_provider = (req.provider == "ollama")
            for idx_j, (b, lbl, bx, by, bw, bh) in enumerate(vision_jobs):
                is_last = (idx_j == len(vision_jobs) - 1)
                ka = "0" if (is_ollama_provider and is_last) else ("30s" if is_ollama_provider else "5m")
                v_text = ollama_vision_ocr(img[by:by + bh, bx:bx + bw], keep_alive=ka)
                if v_text:
                    b["original"] = v_text
                    pad_x = max(6, int(bw * 0.08))
                    pad_y = max(6, int(bh * 0.08))
                    b["x1"] = bx + pad_x
                    b["y1"] = by + pad_y
                    b["x2"] = bx + bw - pad_x
                    b["y2"] = by + bh - pad_y
                    b["box_2d"] = [
                        int(round((b["y1"] / H) * 1000)),
                        int(round((b["x1"] / W) * 1000)),
                        int(round((b["y2"] / H) * 1000)),
                        int(round((b["x2"] / W) * 1000)),
                    ]
                    for sib_id in cjk_bubble_siblings.get(lbl, []):
                        drop_block_ids.add(sib_id)

        # Phase 2: Paint ellipses ONLY for blocks NOT already whitened by closed white bubble fill
        for b in blocks:
            if b["id"] in cleaned_block_ids:
                continue
            bx1, by1, bx2, by2 = b["x1"], b["y1"], b["x2"], b["y2"]
            bh = max(12, by2 - by1)
            extra_bottom = min(40, max(14, int(bh * 0.22)))
            sub_y2 = min(H, by2 + extra_bottom)
            sub_x1 = max(0, bx1 + int((bx2 - bx1) * 0.2))
            sub_x2 = min(W, bx2 - int((bx2 - bx1) * 0.2))
            if sub_y2 > by2 + 4 and sub_x2 > sub_x1 + 4:
                below_strip = gray[by2:sub_y2, sub_x1:sub_x2]
                bright_ratio = float(np.mean(below_strip > 200))
                dark_ratio = float(np.mean(below_strip < 90))
                if bright_ratio > 0.65 and dark_ratio > 0.02:
                    by2 = sub_y2
            cx = (bx1 + bx2) // 2
            cy = (by1 + by2) // 2
            rx = max(4, (bx2 - bx1) // 2)
            ry = max(4, (by2 - by1) // 2)
            cv2.ellipse(mask, (cx, cy), (rx, ry), 0, 0, 360, 255, -1)

        # Phase 3: Fast ROI-only cv2.inpaint ONLY on remaining masked regions (artwork/dark bg/open bubbles)
        if np.any(mask):
            kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13))
            dilated_mask = cv2.dilate(mask, kernel, iterations=1)
            m_contours, _ = cv2.findContours(dilated_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            pad = 16
            for cnt in m_contours:
                rx, ry, rw, rh = cv2.boundingRect(cnt)
                y1 = max(0, ry - pad)
                y2 = min(H, ry + rh + pad)
                x1 = max(0, rx - pad)
                x2 = min(W, rx + rw + pad)
                sub_m = dilated_mask[y1:y2, x1:x2]
                if not np.any(sub_m):
                    continue
                cleaned[y1:y2, x1:x2] = cv2.inpaint(cleaned[y1:y2, x1:x2], sub_m, 3, cv2.INPAINT_TELEA)
                sub_m[:] = 0

        if drop_block_ids:
            blocks = [b for b in blocks if b["id"] not in drop_block_ids]
            for idx, b in enumerate(blocks):
                b["id"] = idx

        # Detect whether each block sits on a dark background using the cleaned image
        for b in blocks:
            roi = cleaned[max(0, b["y1"]):min(H, b["y2"]), max(0, b["x1"]):min(W, b["x2"])]
            if roi.size > 0:
                mean_lum = float(np.mean(cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)))
                b["is_dark_bg"] = mean_lum < 120.0
            else:
                b["is_dark_bg"] = False

        ok, buf = cv2.imencode(".jpg", cleaned, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
        if not ok:
            raise HTTPException(status_code=500, detail="Failed to encode cleaned image")

        cleaned_b64 = base64.b64encode(buf.tobytes()).decode("ascii")
        if CLOUD_MODE:
            del img, cleaned, gray, mask
            gc.collect()

        return {
            "cleaned_base64": cleaned_b64,
            "mimeType": "image/jpeg",
            "blocks": [
                {
                    "id": b["id"],
                    "box_2d": b["box_2d"],
                    "px_box": [b["x1"], b["y1"], b["x2"], b["y2"]],
                    "original": b["original"],
                    "is_dark_bg": b["is_dark_bg"],
                }
                for b in blocks
            ],
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", "8765"))
    uvicorn.run(app, host="0.0.0.0", port=port)
