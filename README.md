# 📡 FATCAT Relay

ตัวกลางจิ๋วเชื่อม **LINE บอท** กับ **FATCAT Content Studio** (โปรแกรมทำวิดีโอบนเครื่อง)
**แยกเดี่ยว 100% — ไม่รู้จัก ไม่แตะ ไม่พึ่งพาระบบร้าน (office) ใดๆ ทั้งสิ้น**

```
มือถือ: พิมพ์ #คลิป ใส่บอท ──▶ Relay (Render) เก็บคิว ──▶ Studio ที่บ้านมาดึงไปทำ
มือถือ: ◀── รูปพรีวิว + ปุ่มยืนยัน ◀── Relay ◀── Studio ส่งผลกลับ
```

Studio เป็นฝ่าย "ยิงออก" หา Relay อย่างเดียว → เครื่องบ้านไม่ต้องเปิด port อะไรเลย

## วิธี Deploy (ครั้งเดียวจบ)

### 1. สร้าง LINE บอทใหม่ (แยกจาก OA ร้าน)
1. [developers.line.biz/console](https://developers.line.biz/console) → Login ด้วย LINE
2. Create **Provider** (ชื่ออะไรก็ได้) → Create **Channel** แบบ **Messaging API** ชื่อ เช่น `FATCAT Studio Bot`
3. แท็บ **Basic settings** → ก๊อป `Channel secret`
4. แท็บ **Messaging API** → กด Issue → ก๊อป `Channel access token`

### 2. Deploy ขึ้น Render
1. เอาโฟลเดอร์นี้ขึ้น GitHub (บอก Claude ทำให้ได้)
2. [dashboard.render.com](https://dashboard.render.com) → **New → Web Service** → เลือก repo นี้
3. แผน **Free** ได้ · Build: `npm install` · Start: `npm start` (Render อ่านจาก package.json ให้เอง)
4. ตั้ง **Environment** 3 ตัวก่อน:

| ตัวแปร | ค่า |
|---|---|
| `BRIDGE_KEY` | รหัสลับตั้งเอง ยาวๆ เดายาก (ต้องตรงกับหน้าตั้งค่า Studio) |
| `LINE_CHANNEL_SECRET` | จากข้อ 1.3 |
| `LINE_CHANNEL_ACCESS_TOKEN` | จากข้อ 1.4 |

### 3. ต่อ webhook
1. กลับหน้า LINE Developers → แท็บ Messaging API → **Webhook URL** = `https://<ชื่อ-relay>.onrender.com/webhook` → กด Verify → เปิด **Use webhook**
2. ปิด **Auto-reply messages** (ลิงก์ในหน้าเดียวกัน จะพาไป LINE Official Account Manager)

### 4. ลงทะเบียนตัวเองเป็นแอดมิน
1. แอดบอทเป็นเพื่อน (QR อยู่ในแท็บ Messaging API)
2. พิมพ์ `#คลิป` ใส่บอท → บอทตอบ **userId** ของคุณกลับมา
3. Render → Environment → เพิ่ม `LINE_ADMIN_USER_ID` = userId นั้น → Save

### 5. ฝั่ง Studio
⚙️ ตั้งค่า → แผง **📱 สั่งงานผ่าน LINE** → ใส่ URL relay + BRIDGE_KEY → เปิดสวิตช์ → สถานะขึ้น 🟢 = พร้อม

## คำสั่งในไลน์
`#คลิป หัวข้อ…` (ละครสั้น) · `#เพลง หัวข้อ…` (MV) · `#คลิป ชื่อช่อง หัวข้อ…` · `#ช่อง` · `#สถานะ`

## ความปลอดภัย
- ไม่ตั้ง `BRIDGE_KEY` = ทุก endpoint ปิด (404)
- รับคำสั่งเฉพาะ userId ที่ตั้งใน `LINE_ADMIN_USER_ID` + แชทเดี่ยวเท่านั้น
- webhook ตรวจลายเซ็น LINE (`x-line-signature`) เมื่อตั้ง secret แล้ว
- ไฟล์พรีวิว/วิดีโอ ชื่อสุ่มเดาไม่ได้ + ลบเองใน 3 วัน (Render Free ดิสก์ชั่วคราวอยู่แล้ว — โหลดวิดีโอเก็บทันทีถ้าต้องการเก็บ)

## หมายเหตุ Render Free
เครื่องฟรีจะ "หลับ" เมื่อไม่มีใครเรียก ~15 นาที — ตอน Studio เปิดอยู่มันจะ poll ทุก 20 วิ = ปลุกค้างไว้ตลอด · ถ้าพิมพ์คำสั่งตอน Studio ปิด ข้อความแรกอาจช้า ~1 นาที (รอเครื่องตื่น) แล้วก็ปกติ
