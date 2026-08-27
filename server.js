// 📡 FATCAT Relay — ตัวกลางจิ๋วเชื่อม LINE OA ↔ FATCAT Content Studio (เครื่องบ้าน)
// แยกเดี่ยวจากระบบร้านโดยสิ้นเชิง — ไม่รู้จัก ไม่แตะ ไม่พึ่งพา office ใดๆ ทั้งสิ้น
//
// หน้าที่มีแค่ 3 อย่าง:
//   1. รับข้อความจาก LINE OA (webhook) → เก็บคำสั่ง #คลิป/#เพลง/ปุ่มยืนยัน เข้าคิว
//   2. ให้ Studio ที่เครื่องบ้านมาดึงคิวไปทำ (Studio ยิงออกอย่างเดียว ไม่ต้องเปิด port)
//   3. รับผลงานจาก Studio (ข้อความ/รูป/วิดีโอ) แล้วส่งเข้า LINE ให้
//
// Environment (ตั้งบน Render):
//   BRIDGE_KEY                = รหัสลับ ตรงกับที่ใส่ในหน้าตั้งค่า Studio (ไม่ตั้ง = ทุกอย่างปิด)
//   LINE_CHANNEL_SECRET       = จาก LINE Developers → ช่อง Basic settings
//   LINE_CHANNEL_ACCESS_TOKEN = จาก LINE Developers → ช่อง Messaging API
//   LINE_ADMIN_USER_ID        = userId ของเจ้าของ (พิมพ์ #คลิป ใส่บอท 1 ครั้ง บอทจะตอบให้ก๊อป)
import express from 'express'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const KEY = process.env.BRIDGE_KEY || ''
const LINE_SECRET = process.env.LINE_CHANNEL_SECRET || ''
const LINE_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN || ''
const ADMIN = process.env.LINE_ADMIN_USER_ID || ''
const PORT = process.env.PORT || 3998
// Render free tier = ดิสก์ชั่วคราว (หายตอน deploy/restart) — โอเคเพราะทุกไฟล์ที่นี่เป็นของชั่วคราวอยู่แล้ว
const DIR = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'))
fs.mkdirSync(DIR, { recursive: true })

const QUEUE_FILE = path.join(DIR, 'queue.json')
const LOG_FILE = path.join(DIR, 'notify-log.json')
const publicBase = () => (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/+$/, '')

const readJson = (p, dft) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return dft } }
const writeJson = (p, v) => { fs.writeFileSync(p + '.tmp', JSON.stringify(v, null, 2)); fs.renameSync(p + '.tmp', p) }

function enqueue(cmd) {
  const q = readJson(QUEUE_FILE, [])
  q.push({ id: 'c' + Date.now() + crypto.randomBytes(3).toString('hex'), at: Date.now(), ...cmd })
  writeJson(QUEUE_FILE, q.slice(-50))
}
function logNotify(rec) {
  const l = readJson(LOG_FILE, [])
  l.push({ at: Date.now(), ...rec })
  writeJson(LOG_FILE, l.slice(-30))
}

// ---------- ส่งเข้า LINE (reply ฟรีถ้าทัน ไม่งั้น push) ----------
async function sendLine(to, messages, replyToken) {
  if (!LINE_TOKEN) { logNotify({ to, pushed: false, reason: 'no-line-creds', messages }); return false }
  const hdr = { 'content-type': 'application/json', authorization: 'Bearer ' + LINE_TOKEN }
  if (replyToken) {
    try {
      const r = await fetch('https://api.line.me/v2/bot/message/reply', {
        method: 'POST', headers: hdr, body: JSON.stringify({ replyToken, messages }), signal: AbortSignal.timeout(15000),
      })
      if (r.ok) { logNotify({ to, pushed: true, via: 'reply', messages }); return true }
    } catch { /* ตกไปใช้ push */ }
  }
  try {
    const r = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST', headers: hdr, body: JSON.stringify({ to, messages }), signal: AbortSignal.timeout(15000),
    })
    logNotify({ to, pushed: r.ok, via: 'push', status: r.status, messages })
    return r.ok
  } catch (e) { logNotify({ to, pushed: false, reason: e.message, messages }); return false }
}

const CMD_PREFIXES = ['#คลิป', '#เพลง', '#ช่อง', '#สถานะ', '#studio']
const isCommand = (t) => CMD_PREFIXES.some((p) => String(t || '').trim().startsWith(p))

const app = express()
app.use(express.json({ limit: '2mb', verify: (req, _res, buf) => { req.rawBody = buf } }))

app.get('/', (_req, res) => res.send('📡 FATCAT Relay OK'))

// ---------- LINE webhook ----------
function verifySignature(rawBody, signature) {
  if (!LINE_SECRET) return true // ยังไม่ตั้ง secret = ข้ามการตรวจ (ช่วงเซ็ตอัพ)
  if (!rawBody || !signature) return false
  const computed = crypto.createHmac('sha256', LINE_SECRET).update(rawBody).digest('base64')
  try { return crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(signature)) } catch { return false }
}

app.post('/webhook', async (req, res) => {
  if (!verifySignature(req.rawBody, req.headers['x-line-signature'])) return res.status(401).end()
  res.status(200).end() // ตอบ LINE ทันที แล้วค่อยประมวลผล
  if (!KEY) return
  for (const e of req.body?.events || []) {
    const userId = e.source?.userId || ''
    const inGroup = !!(e.source?.groupId || e.source?.roomId)
    if (inGroup) continue // รับเฉพาะแชทเดี่ยว

    if (e.type === 'message' && e.message?.type === 'text') {
      const text = String(e.message.text || '').trim()
      if (!isCommand(text)) {
        // บอทตัวนี้มีไว้สั่งงานอย่างเดียว — คนแปลกหน้า/ข้อความอื่นตอบวิธีใช้สั้นๆ
        if (userId === ADMIN) await sendLine(userId, [{ type: 'text', text: '✍️ คำสั่ง: #คลิป หัวข้อ… · #เพลง หัวข้อ… · #คลิป ชื่อช่อง หัวข้อ… · #ช่อง · #สถานะ' }], e.replyToken)
        continue
      }
      if (!ADMIN) {
        await sendLine(userId, [{ type: 'text', text: `🔐 ยังไม่ได้ตั้งแอดมิน\nuserId ของคุณคือ:\n${userId}\n\nเอาไปใส่ env LINE_ADMIN_USER_ID บน Render แล้วพิมพ์คำสั่งใหม่อีกครั้ง` }], e.replyToken)
        continue
      }
      if (userId !== ADMIN) continue
      enqueue({ kind: 'text', text, to: userId })
      await sendLine(userId, [{ type: 'text', text: '📥 รับคำสั่งแล้ว — รอ Studio ที่เครื่องมารับงาน (ต้องเปิดโปรแกรมไว้)' }], e.replyToken)
    }

    if (e.type === 'postback') {
      const data = String(e.postback?.data || '')
      if (!data.startsWith('studio:')) continue
      if (!ADMIN || userId !== ADMIN) continue
      enqueue({ kind: 'postback', data, to: userId })
    }
  }
})

// ---------- REST สำหรับ Studio ----------
const guard = (req, res, next) => {
  if (!KEY) return res.status(404).end()
  if (req.headers['x-bridge-key'] !== KEY) return res.status(401).json({ error: 'bad bridge key' })
  next()
}

app.get('/api/studio-bridge/pull', guard, (_req, res) => {
  const q = readJson(QUEUE_FILE, [])
  if (q.length) writeJson(QUEUE_FILE, [])
  res.json({ commands: q })
})

app.post('/api/studio-bridge/notify', guard, async (req, res) => {
  const { to, text, imageBase64, buttons, videoUrl, previewUrl, buttonText } = req.body || {}
  if (!to) return res.status(400).json({ error: 'ไม่มีปลายทาง (to)' })
  const messages = []
  if (imageBase64) {
    const name = crypto.randomBytes(12).toString('hex') + '.jpg'
    fs.writeFileSync(path.join(DIR, name), Buffer.from(imageBase64, 'base64'))
    const url = publicBase() + '/api/studio-bridge/img/' + name
    messages.push({ type: 'image', originalContentUrl: url, previewImageUrl: url })
  }
  if (videoUrl) messages.push({ type: 'video', originalContentUrl: videoUrl, previewImageUrl: previewUrl || videoUrl })
  if (text) messages.push({ type: 'text', text: String(text).slice(0, 4900) })
  if (Array.isArray(buttons) && buttons.length) {
    messages.push({
      type: 'template', altText: 'เลือกรายการ',
      template: { type: 'buttons', text: (buttonText || 'เลือกรายการ').slice(0, 158), actions: buttons.slice(0, 4).map((b) => ({ type: 'postback', label: String(b.label).slice(0, 20), data: String(b.data).slice(0, 300), displayText: String(b.label).slice(0, 20) })) },
    })
  }
  if (!messages.length) return res.status(400).json({ error: 'ไม่มีอะไรให้ส่ง' })
  res.json({ ok: await sendLine(to, messages.slice(0, 5)) })
})

app.post('/api/studio-bridge/upload', guard, express.raw({ type: '*/*', limit: '80mb' }), (req, res) => {
  const ext = String(req.query.ext || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'bin'
  if (!req.body?.length) return res.status(400).json({ error: 'ไฟล์ว่าง' })
  const name = crypto.randomBytes(12).toString('hex') + '.' + ext
  fs.writeFileSync(path.join(DIR, name), req.body)
  res.json({ url: publicBase() + '/api/studio-bridge/img/' + name })
})

app.get('/api/studio-bridge/img/:name', (req, res) => {
  const name = String(req.params.name)
  if (!/^[a-f0-9]{24}\.[a-z0-9]{1,5}$/i.test(name)) return res.status(400).end()
  const p = path.join(DIR, name)
  if (!fs.existsSync(p)) return res.status(404).end()
  try { // ล้างไฟล์เก่ากว่า 3 วัน
    const now = Date.now()
    for (const f of fs.readdirSync(DIR)) {
      if (/^[a-f0-9]{24}\./.test(f) && now - fs.statSync(path.join(DIR, f)).mtimeMs > 3 * 86400e3) fs.rmSync(path.join(DIR, f))
    }
  } catch { /* ล้างไม่ได้ไม่เป็นไร */ }
  res.sendFile(p)
})

// เทส/ดีบัก
app.post('/api/studio-bridge/test-cmd', guard, (req, res) => {
  const { text, data, to = 'TESTUSER' } = req.body || {}
  if (text) enqueue({ kind: 'text', text, to })
  else if (data) enqueue({ kind: 'postback', data, to })
  else return res.status(400).json({ error: 'ต้องมี text หรือ data' })
  res.json({ ok: true })
})
app.get('/api/studio-bridge/log', guard, (_req, res) => res.json(readJson(LOG_FILE, [])))

app.listen(PORT, () => {
  console.log(`📡 FATCAT Relay: port ${PORT}${KEY ? '' : '  ⚠️ ยังไม่ตั้ง BRIDGE_KEY — ทุกอย่างปิดอยู่'}${LINE_TOKEN ? '' : '  ⚠️ ยังไม่ตั้ง LINE_CHANNEL_ACCESS_TOKEN'}`)
})
