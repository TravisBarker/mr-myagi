#!/usr/bin/env bash
set -euo pipefail

hr() { printf '%*s\n' "${COLUMNS:-80}" '' | tr ' ' -; }

# ---- CPU ----
CPU_MODEL="$(lscpu | awk -F: '/Model name/ {sub(/^[ \t]+/,"",$2); print $2}' || true)"
CPU_THREADS="$(nproc || echo 0)"
CPU_MHZ="$(lscpu | awk -F: '/CPU MHz/ {sub(/^[ \t]+/,"",$2); print int($2)}' | head -1 || true)"

# ---- RAM ----
RAM_KB="$(awk '/MemTotal/ {print $2}' /proc/meminfo)"
RAM_GB=$(( (RAM_KB + 1024*1024 - 1) / (1024*1024) ))

# ---- GPU / VRAM (NVIDIA, AMD/ROCm, or unknown) ----
GPU_NAME=""
VRAM_MB=0

if command -v nvidia-smi >/dev/null 2>&1; then
  GPU_NAME="$(nvidia-smi --query-gpu=name --format=csv,noheader | head -1 || true)"
  VRAM_MB="$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits | head -1 || echo 0)"
elif [ -r /sys/class/drm/card0/device/mem_info_vram_total ]; then
  # AMD (amdgpu)
  GPU_NAME="$(lspci | grep -Ei 'VGA|3D' | head -1 | sed 's/.*: //')"
  VRAM_B="$(cat /sys/class/drm/card0/device/mem_info_vram_total || echo 0)"
  VRAM_MB=$(( VRAM_B / 1024 / 1024 ))
else
  # Fallback: try to name whatever GPU we can see
  GPU_NAME="$(lspci | grep -Ei 'VGA|3D' | head -1 | sed 's/.*: //')"
  VRAM_MB=0
fi

# ---- Simple recommendation logic ----
# Priority is GPU VRAM; if none, fall back to CPU+RAM.
RECOMMEND_MODEL=""
RECOMMEND_NOTE=""

if [ "$VRAM_MB" -ge 68000 ]; then
  RECOMMEND_MODEL="llama3.1:70b-instruct (Q4_K_M)  — highest local quality if you can tolerate latency"
  RECOMMEND_NOTE="Needs ~64–80GB VRAM or lots of CPU RAM with offload."
elif [ "$VRAM_MB" -ge 32000 ]; then
  RECOMMEND_MODEL="gemma2:27b-instruct (Q4_K_M)  or  qwen2.5:32b-instruct (Q4_K_M)"
  RECOMMEND_NOTE="Great general quality. Expect decent speed."
elif [ "$VRAM_MB" -ge 20000 ]; then
  RECOMMEND_MODEL="qwen2.5:14b-instruct (Q4_K_M)  — sweet spot vs 7B; strong coding/Q&A"
  RECOMMEND_NOTE="Nice jump over 7B. Good balance."
elif [ "$VRAM_MB" -ge 12000 ]; then
  RECOMMEND_MODEL="llama3.1:8b-instruct (Q4_K_M)  or  qwen2.5:7b-instruct (Q4_K_M)"
  RECOMMEND_NOTE="Fast and capable for many tasks."
else
  # CPU path based on system RAM
  if [ "$RAM_GB" -ge 64 ]; then
    RECOMMEND_MODEL="qwen2.5:14b-instruct (Q4_K_M)  — CPU-only (slower but good quality)"
    RECOMMEND_NOTE="You have enough RAM to run 14B quantized on CPU."
  elif [ "$RAM_GB" -ge 32 ]; then
    RECOMMEND_MODEL="llama3.1:8b-instruct (Q4_K_M)  — CPU-only"
    RECOMMEND_NOTE="Keeps latency reasonable on CPU."
  else
    RECOMMEND_MODEL="qwen2.5:7b-instruct (Q4_K_M)  — CPU-only minimal"
    RECOMMEND_NOTE="Smallest reasonable size for low-RAM systems."
  fi
fi

# ---- Output ----
hr
echo "CPU        : ${CPU_MODEL:-unknown}  (${CPU_THREADS} threads, ~${CPU_MHZ:-?} MHz)"
echo "RAM        : ${RAM_GB} GB"
echo "GPU        : ${GPU_NAME:-unknown}"
if [ "$VRAM_MB" -gt 0 ]; then
  printf "VRAM       : %d MB (%.1f GB)\n" "$VRAM_MB" "$(awk -v m="$VRAM_MB" 'BEGIN{printf "%.1f", m/1024}')"
else
  echo "VRAM       : not detected"
fi
hr
echo "Recommended model:"
echo "  $RECOMMEND_MODEL"
echo "Note:"
echo "  $RECOMMEND_NOTE"
hr
echo "Ollama pull examples:"
case "$RECOMMEND_MODEL" in
  *"70b-instruct"*)
    echo "  ollama pull llama3.1:70b-instruct"
    ;;
  *"gemma2:27b-instruct"*)
    echo "  ollama pull gemma2:27b-instruct"
    ;;
  *"qwen2.5:32b-instruct"*)
    echo "  ollama pull qwen2.5:32b-instruct"
    ;;
  *"qwen2.5:14b-instruct"*)
    echo "  ollama pull qwen2.5:14b-instruct"
    ;;
  *"llama3.1:8b-instruct"*)
    echo "  ollama pull llama3.1:8b-instruct"
    ;;
  *"qwen2.5:7b-instruct"*)
    echo "  ollama pull qwen2.5:7b-instruct"
    ;;
  *)
    echo "  ollama pull llama3.1:8b-instruct"
    ;;
esac
echo
echo "Tip: add a quantized tag for memory-constrained setups, e.g.:"
echo "  ollama pull qwen2.5:14b-instruct-q4_K_M"
hr
