---
title: Manga Thai Translator Backend
emoji: 💬
colorFrom: purple
colorTo: pink
sdk: docker
app_port: 7860
pinned: false
---

# Manga & Video Thai Translator (24/7 Free Cloud + Local GPU)

ส่วนขยาย Chrome และ Userscript สำหรับ iPhone (Safari) แปลมังงะ/มังฮวา/เว็บตูน และซับไทยวิดีโอ (YouTube / Patreon) เป็นภาษาไทยอัตโนมัติ

## จุดเด่น
- **รันฟรี 24 ชม. โดยไม่ต้องเปิดคอม**:
  - **OCR + ลบข้อความในบอลลูน**: รันบน **Hugging Face Spaces (Docker ฟรี RAM 16 GB)**
  - **AI แปลภาษาฟรี 24 ชม.**: รองรับ **Groq API (ฟรี เร็วมาก)**, **OpenRouter (`:free`)**, และ **Gemini API (Free Tier)**
- **โหมด Local บนคอม (GPU 100%)**: เวลาเปิดคอมสามารถกด `เปิดระบบแปล.bat` เพื่อใช้ **Ollama (Local GPU)** หรือ **OpenCode (Local)** ได้เหมือนเดิม
- **Auto-Fallback อัจฉริยะ**: ถ้าปิดคอมหรือไม่ได้เปิด `เปิดระบบแปล.bat` ตัว Extension จะสลับไปใช้ Cloud Backend บน Hugging Face Spaces ให้อัตโนมัติ (ไม่ขึ้น `Failed to fetch`)
- **ใช้บน iPhone Safari ได้ทุกที่**: เข้าลิงก์ `https://ชื่อของคุณ.hf.space/ios` เพื่อโหลดสคริปต์ (ผูก Cloud URL ให้อัตโนมัติ ไม่ต้องเปิด Cloudflare Tunnel)

---

## วิธี Deploy ฟรี 24 ชม. (GitHub + Hugging Face Spaces)

### ขั้นที่ 1: เอาโค้ดขึ้น Hugging Face Spaces (เพื่อเปิด OCR Backend 24 ชม. ฟรี)
1. สมัคร/เข้าสู่ระบบที่ [huggingface.co](https://huggingface.co) (ฟรี)
2. กด **+ New → Space**
   - **Space name**: เช่น `manga-thai-backend`
   - **SDK**: เลือก **Docker** → เลือก **Blank**
   - **Hardware**: **CPU basic (2 vCPU · 16 GB) — Free**
   - กด **Create Space**
3. อัปโหลดไฟล์เข้า Space (ผ่านหน้าเว็บ **Files → + Contribute → Upload files** หรือใช้ Git):
   - `Dockerfile`
   - `README.md` (ไฟล์นี้)
   - โฟลเดอร์ `backend/` (เฉพาะ `server.py` และ `requirements.txt` — **ไม่ต้องอัปโหลด `venv/`**)
   - โฟลเดอร์ `ios/` (`manga-sub-ios.user.js`)
4. รอ Space build ประมาณ 2–3 นาที จนขึ้นสถานะ **Running**
5. คัดลอกลิงก์ Direct URL ของ Space (เช่น `https://username-manga-thai-backend.hf.space` — กดที่เมนู `⋮` มุมขวาบนของ Space → **Embed this Space** จะเห็น Direct URL)

### ขั้นที่ 2: ขอ API Key ฟรี (เลือกอย่างน้อย 1 ตัว)
- **Groq (แนะนำ — ฟรี เร็วสุด ~0.5–1 วิ/หน้า)**: สมัครที่ [console.groq.com/keys](https://console.groq.com/keys) → กด Create API Key
- **OpenRouter (ฟรีหลายโมเดล)**: สมัครที่ [openrouter.ai/keys](https://openrouter.ai/keys)
- **Gemini (ฟรี)**: สมัครที่ [aistudio.google.com/apikey](https://aistudio.google.com/apikey)

### ขั้นที่ 3: ตั้งค่าใน Chrome Extension (บนคอม)
1. เปิด `chrome://extensions/` → เปิด **Developer mode** → กด **Load unpacked** เลือกโฟลเดอร์นี้ (หรือกดปุ่มรีโหลด ↻ ถ้าเคยลงไว้แล้ว)
2. กดไอคอน Extension → กด **⚙️ ตั้งค่า**
3. วางลิงก์ Space ในช่อง **Cloud OCR Backend URL (24 ชม.)** แล้วกด **ทดสอบ**
4. เลือก Provider เป็น **Groq API (ฟรี 24 ชม.)** (หรือ OpenRouter / Gemini) → วาง API Key → กด **บันทึก**

### ขั้นที่ 4: ติดตั้งบน iPhone Safari (ใช้ได้ 24 ชม. ตอนปิดคอม)
1. เปิด Safari บน iPhone เข้าลิงก์ `https://username-manga-thai-backend.hf.space/ios`
2. กดดาวน์โหลด `manga-sub-ios.user.js` ไปวางใน **On My iPhone → Userscripts** (ตัวสคริปต์จะใส่ Cloud URL ให้อัตโนมัติ)
3. เปิดเว็บมังงะ → กดปุ่ม **แปล** → **⚙️** → วาง Groq / OpenRouter / Gemini API Key → **บันทึก**

### (เสริม) เอาขึ้น GitHub เพื่อเก็บโค้ดสำรอง
สร้าง Repository ใหม่บน [github.com/new](https://github.com/new) แล้วอัปโหลดไฟล์ทั้งหมดได้เลย (มี `.gitignore` กันโฟลเดอร์ `backend/venv/` ให้แล้ว)
