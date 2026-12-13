// Makes the synthetic NID pictures used by tests/newId.browser.mjs (#383). No real person, number or address: every value is invented.
// Two layouts — the smart card (label above the value) and the old laminated card (label: value) — front and back.
// "photo" = a phone picture: on a table, tilted, in perspective, a little soft, uneven light, sensor noise. "scan" = flat and clean.
// Run from web/:  npm i --no-save @fontsource/noto-sans-bengali && node tests/fixtures/nid/make.mjs
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const font = w => `data:font/woff2;base64,${readFileSync(require.resolve(`@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-${w}-normal.woff2`)).toString('base64')}`
const css = `
@font-face{font-family:BN;font-weight:400;src:url(${font(400)})}@font-face{font-family:BN;font-weight:700;src:url(${font(700)})}
*{box-sizing:border-box}html,body{margin:0;height:100%}body{font-family:Arial,BN,sans-serif;display:grid;place-items:center}
.card{width:1012px;height:638px;border-radius:28px;background:linear-gradient(135deg,#e6f0e6,#f5ece4 60%,#e3edf3);padding:26px 34px;position:relative;color:#111;overflow:hidden}
.old{border-radius:6px;background:#eef1ea}
.hd{text-align:center;line-height:1.25}.hd b{font-size:27px}.hd div{font-size:19px}.hd .t{font-size:21px;font-weight:700;color:#064}
.row{display:flex;gap:30px;margin-top:20px}.ph{width:210px;height:260px;background:#9aa6ae;border-radius:6px;flex:none}
.f{font-size:23px;line-height:1.3}.f .l{font-size:19px;color:#333}.f b{font-size:26px}.f p{margin:0 0 7px}.red{color:#b00;font-weight:700}
.bk{font-size:20px;line-height:1.45}.bk p{margin:0 0 12px}.mrz{font-family:'Courier New',monospace;font-size:27px;letter-spacing:2px;position:absolute;bottom:24px;left:34px;line-height:1.3}
body.photo{background:radial-gradient(circle at 30% 20%,#7a6652,#3f3328)}
body.photo .card{transform:perspective(2200px) rotateX(5deg) rotateY(-4deg) rotate(2.5deg) scale(1.25);filter:blur(.6px) brightness(.93);box-shadow:0 18px 40px #0008}
body.photo::after{content:'';position:fixed;inset:0;pointer-events:none;opacity:.16;background:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/></filter><rect width='300' height='300' filter='url(%23n)'/></svg>"),linear-gradient(100deg,#0005,#fff3 55%,#0003)}
`
const hd = `<div class=hd><b>গণপ্রজাতন্ত্রী বাংলাদেশ সরকার</b><div>Government of the People's Republic of Bangladesh</div><div class=t>National ID Card / জাতীয় পরিচয় পত্র</div></div>`
const note = `<p>এই কার্ডটি গণপ্রজাতন্ত্রী বাংলাদেশ সরকারের সম্পত্তি। কার্ডটি ব্যবহারকারী ব্যতীত অন্য কোথাও পাওয়া গেলে নিকটস্থ পোস্ট অফিসে জমা দেবার জন্য অনুরোধ করা হলো।</p>`
const lt = n => '&lt;'.repeat(n)
const cards = {
  'smart-front': ['photo', 'jpg', `<div class=card>${hd}<div class=row><div class=ph></div><div class=f>
    <p><span class=l>নাম</span><br><b>মোঃ নমুনা রহমান</b></p><p><span class=l>Name</span><br><b>MD NOMUNA RAHMAN</b></p>
    <p><span class=l>পিতা</span><br>মোঃ কল্পিত আলী</p><p><span class=l>মাতা</span><br>মোছাঃ কল্পিতা বেগম</p>
    <p><span class=l>Date of Birth</span> <span class=red>15 Mar 1992</span></p><p><span class=l>NID No.</span> <b class=red>123 456 7890</b></p></div></div></div>`],
  'smart-back': ['photo', 'jpg', `<div class=card><div class=bk>${note}
    <p>ঠিকানা: বাসা/হোল্ডিং: ১২, গ্রাম/রাস্তা: নমুনা পাড়া, ডাকঘর: নাটোর - ৬৪০০,<br>নাটোর সদর, নাটোর</p>
    <p>রক্তের গ্রুপ / Blood Group: B+ &nbsp; জন্মস্থান: নাটোর</p><p>মুদ্রণ: ০১ &nbsp; প্রদানের তারিখ: ১০ জানুয়ারি ২০১৮</p></div>
    <div class=mrz>I${lt(1)}BGD1234567890${lt(17)}<br>9203152M2801106BGD${lt(11)}4<br>RAHMAN${lt(2)}MD${lt(1)}NOMUNA${lt(12)}</div></div>`],
  'old-front': ['scan', 'png', `<div class="card old">${hd}<div class=row><div class=ph style="height:230px;width:190px"></div><div class=f>
    <p>নাম: <b>মোছাঃ নমুনা খাতুন</b></p><p>Name: <b>MST. NOMUNA KHATUN</b></p><p>পিতা: মোঃ কল্পিত মিয়া</p><p>মাতা: মোছাঃ কল্পিতা বিবি</p>
    <p>Date of Birth: <span class=red>02 Jan 1985</span></p><p>ID NO: <b class=red>19856912345678901</b></p></div></div></div>`],
  'old-back': ['photo', 'jpg', `<div class="card old"><div class=bk>${note}
    <p>ঠিকানা: গ্রাম/রাস্তা: কল্পিত গ্রাম, ডাকঘর: নমুনাপুর - ৬৪০৩, বড়াইগ্রাম, নাটোর</p>
    <p>রক্তের গ্রুপ/Blood Group: O+ &nbsp;&nbsp; জন্মস্থান: নাটোর</p><p>প্রদানের তারিখ: ০৫/০৮/২০০৮</p></div></div>`],
  blank: ['photo', 'jpg', `<div class=card></div>`],
}
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
for (const [name, [mode, ext, body]] of Object.entries(cards)) {
  const photo = mode === 'photo'
  const page = await browser.newPage({ viewport: photo ? { width: 1600, height: 1200 } : { width: 1012, height: 638 } })
  await page.setContent(`<style>${css}</style><body class=${mode}>${body}`)
  await page.evaluate(() => document.fonts.ready)
  writeFileSync(new URL(`./${name}.${ext}`, import.meta.url), await page.screenshot(ext === 'png' ? { type: 'png' } : { type: 'jpeg', quality: 78 }))
  await page.close()
}
await browser.close()
