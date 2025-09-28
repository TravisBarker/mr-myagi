import os
import json
from typing import AsyncIterator, Dict, Any

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import StreamingResponse, JSONResponse, PlainTextResponse, FileResponse
from fastapi.staticfiles import StaticFiles

# ---------- App & config ----------
app = FastAPI()
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

# Where Ollama is listening
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")


# ---------- Basic routes ----------
@app.get("/")
async def index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))

@app.get("/health")
async def health():
    return {"status": "ok", "ollama_url": OLLAMA_URL}

@app.get("/models")
async def list_models():
    async with httpx.AsyncClient(timeout=30.0) as client:
        r = await client.get(f"{OLLAMA_URL}/api/tags")
        r.raise_for_status()
        data = r.json()

    # filter out common non-chat families
    def is_chat_capable(m):
        fam = (m.get("details") or {}).get("family", "") or ""
        return fam.lower() not in {"nomic-bert", "clip", "all-minilm", "snowflake-arctic-embed"}

    names = sorted([m.get("name") for m in data.get("models", []) if m.get("name") and is_chat_capable(m)])
    return {"models": names}


# ---------- Non-streamed chat (simple fallback) ----------
@app.post("/chat")
async def chat(req: Request):
    body = await req.json()
    model    = (body.get("model") or "").strip()
    messages = body.get("messages") or []
    options  = body.get("options") or {}

    if not model or not messages:
        return JSONResponse({"error": "model and messages are required"}, status_code=400)

    payload = {"model": model, "messages": messages, "options": options, "stream": False}
    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            r = await client.post(f"{OLLAMA_URL}/api/chat", json=payload)
            r.raise_for_status()
            data = r.json()
    except httpx.HTTPStatusError as e:
        body_txt = ""
        try: body_txt = e.response.text
        except Exception: pass
        return JSONResponse({"error": f"HTTP {e.response.status_code} from Ollama", "body": body_txt}, status_code=502)
    except Exception as e:
        return JSONResponse({"error": f"proxy exception: {e}"}, status_code=502)

    text = ((data or {}).get("message") or {}).get("content", "")
    return PlainTextResponse(text)


# ---------- Streamed chat ----------
async def _stream_from_ollama(payload: Dict[str, Any]) -> AsyncIterator[bytes]:
    pl = {**payload, "stream": True}
    try:
        async with httpx.AsyncClient(timeout=None) as client:
            async with client.stream("POST", f"{OLLAMA_URL}/api/chat", json=pl) as resp:
                resp.raise_for_status()
                async for line in resp.aiter_lines():
                    if not line:
                        continue
                    try:
                        obj = json.loads(line)
                        chunk = (obj.get("message") or {}).get("content", "")
                        if chunk:
                            # newline helps the browser flush
                            yield chunk.encode("utf-8")
                        if obj.get("done"):
                            break
                    except Exception:
                        # ignore non-JSON noise
                        continue
    except httpx.HTTPStatusError as e:
        body_txt = ""
        try: body_txt = e.response.text
        except Exception: pass
        yield (f"[ERROR] HTTP {e.response.status_code} from Ollama: {body_txt}\n").encode("utf-8")
    except httpx.RequestError as e:
        yield (f"[ERROR] Request to Ollama failed: {e}\n").encode("utf-8")
    except Exception as e:
        yield (f"[ERROR] Server exception: {e}\n").encode("utf-8")


@app.post("/chat_stream")
async def chat_stream(req: Request):
    body = await req.json()
    model    = (body.get("model") or "").strip()
    messages = body.get("messages") or []
    options  = body.get("options") or {}
    if not model or not messages:
        return JSONResponse({"error": "model and messages are required"}, status_code=400)

    payload = {"model": model, "messages": messages, "options": options}
    return StreamingResponse(
        _stream_from_ollama(payload),
        media_type="text/plain; charset=utf-8",
        headers={"Cache-Control": "no-cache"}
    )
    
