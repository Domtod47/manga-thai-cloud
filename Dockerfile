# Hugging Face Spaces / Docker 24/7 Free OCR & Inpaint Backend
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    CLOUD_MODE=1 \
    PORT=7860

# System libs required by OpenCV & RapidOCR (onnxruntime)
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# Create non-root user (required by Hugging Face Spaces)
RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH

WORKDIR $HOME/app

COPY --chown=user backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r ./backend/requirements.txt

COPY --chown=user backend/server.py ./backend/server.py
COPY --chown=user ios/manga-sub-ios.user.js ./ios/manga-sub-ios.user.js

# Pre-warm RapidOCR ONNX models at build time so cold starts are instant
RUN python -c "from rapidocr_onnxruntime import RapidOCR; RapidOCR(use_cls=False)"

EXPOSE 7860

CMD ["python", "backend/server.py"]
