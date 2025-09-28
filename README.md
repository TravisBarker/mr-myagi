# Mr MyAGI (local)

Pronounced like **Mr. Miyagi** (Karate Kid). Local web UI for your Ollama models.

**Features**
- Model picker
- System prompt & temperature
- Streaming responses (with buffered fallback)
- Multi-chat (stored in localStorage)

## Run

    python3 -m venv .venv && source .venv/bin/activate
    pip install -r requirements.txt
    export OLLAMA_URL="http://127.0.0.1:11434"
    python -m uvicorn server:app --host 127.0.0.1 --port 7860 --reload

Open http://127.0.0.1:7860

## Notes
- First run of a model may take time in Ollama.
- Chat history is saved locally in your browser (localStorage).
- `/chat_stream` provides token streaming; falls back to `/chat`.

## Docker (Linux)
On Linux, `host.docker.internal` may not resolve. Use one of:
- `--network=host` with `OLLAMA_URL=http://127.0.0.1:11434`
- `--add-host=host.docker.internal:host-gateway` and keep `OLLAMA_URL=http://host.docker.internal:11434`
- Set `OLLAMA_URL` to your docker bridge IP, e.g. `http://172.17.0.1:11434`


## License
MIT — see LICENSE.
