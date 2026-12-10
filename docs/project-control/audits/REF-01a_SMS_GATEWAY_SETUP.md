# REF-01a — SMS Gateway Setup (Owner-এর কাছ থেকে যা লাগবে)

`account-claim` Edge Function কর্মীর মোবাইলে ৬ অঙ্কের এককালীন কোড পাঠায়। SMS gateway না থাকলে `start` ধাপ **503 `sms_not_configured`** দেয় এবং কোনো কোড তৈরি হয় না (fail closed) — তাই gateway ছাড়া অ্যাকাউন্ট তৈরি বন্ধ থাকে, নিরাপত্তা কমে না।

## বর্তমান অবস্থা: SMS পরে চালু হবে

- SMS API সেটআপের পথ থাকবে Supabase-এর **Edge Functions → Secrets**-এ। `SMS_WEBHOOK_URL` ও প্রযোজ্য হলে `SMS_WEBHOOK_TOKEN` পরে কনফিগার করা যাবে। কোনো API key, URL-এর গোপন অংশ বা OTP অ্যাপে, GitHub-এ বা চ্যাটে রাখবেন না।
- Provider নির্বাচন, secret সেট, SMS পাঠানো এবং বাস্তব Claim পরীক্ষা আপাতত স্থগিত। Gateway অনুপস্থিত থাকলে Claim বন্ধ থাকবে; কোনো OTP bypass বা বিকল্প অ্যাকাউন্ট চালু হবে না।
- Staging-এ যৌথ migration `20261203044816_ref_01a_staging_invite_and_claim` এবং `account-claim` function আছে। এটি SMS পাঠানো বা বর্তমান PR-এর সঙ্গে পূর্ণ সামঞ্জস্যের প্রমাণ নয়।

## ১. Owner-এর সিদ্ধান্ত / তথ্য
| # | কী লাগবে | কেন |
|---|---|---|
| 1 | **SMS provider** (বাংলাদেশি: যেমন SSL Wireless, BulkSMSBD, Alpha SMS, Infobip/Twilio-এর মতো আন্তর্জাতিক) | কোড পাঠানো |
| 2 | **API endpoint URL** ও **API key/token** | `SMS_WEBHOOK_URL`, `SMS_WEBHOOK_TOKEN` secret |
| 3 | **Sender ID** — masking (যেমন `XZM TEAM`, BTRC অনুমোদন লাগে) নাকি non-masking নম্বর | গ্রহণযোগ্যতা ও delivery |
| 4 | Provider-এর request format (JSON POST / GET query / form) | নিচের adapter |
| 5 | মাসিক আনুমানিক SMS সংখ্যা ও বাজেট (প্রতি কর্মী সর্বোচ্চ ৫টি কোড) | balance |
| 6 | প্রথমে **শুধু staging**-এ পরীক্ষার অনুমতি; production পরে আলাদা অনুমোদনে | ধাপে ধাপে চালু |

## ২. Function যা পাঠায় — কোড না বদলে provider সেট করা যায়

সব সেটিং Edge Function **Secret** (`supabase/functions/account-claim/sms.ts`)। Provider বদলালে শুধু secret বদলাবেন, কোড বা অ্যাপ নয়।

| Secret | মান | Default |
|---|---|---|
| `SMS_WEBHOOK_URL` | provider-এর endpoint, **শুধু `https://`** (না থাকলে বা http হলে = SMS বন্ধ, 503) | — |
| `SMS_FORMAT` | `json` (POST JSON) · `form` (POST form) · `get` (GET query — বেশিরভাগ বাংলাদেশি bulk SMS) | `json` |
| `SMS_WEBHOOK_TOKEN` | থাকলে `Authorization: Bearer …` | — |
| `SMS_API_KEY` / `SMS_PARAM_KEY` | API key ও তার field-এর নাম | — / `api_key` |
| `SMS_SENDER_ID` / `SMS_PARAM_SENDER` | Sender ID ও field-এর নাম | — / `senderid` |
| `SMS_PARAM_TO` / `SMS_PARAM_MESSAGE` | নম্বর ও বার্তার field-এর নাম | `to` / `message` |
| `SMS_NUMBER_STYLE` | `plus` (+8801…) · `880` (8801…) · `local` (01…) | `plus` |
| `SMS_SUCCESS_TEXT` | provider HTTP 200 দিয়েও ব্যর্থ জানালে — উত্তরে এই লেখা থাকলেই "পাঠানো হয়েছে" | — |

উদাহরণ (GET ধরনের provider): `SMS_FORMAT=get`, `SMS_WEBHOOK_URL=https://<provider>/api/smsapi`, `SMS_API_KEY=…`, `SMS_SENDER_ID=…`, `SMS_PARAM_TO=number`, `SMS_NUMBER_STYLE=880`, `SMS_SUCCESS_TEXT=202`।

Default (কিছু না দিলে) আগের মতোই:
```
POST  $SMS_WEBHOOK_URL
Authorization: Bearer $SMS_WEBHOOK_TOKEN      (token থাকলে)
Content-Type: application/json
{ "to": "+8801XXXXXXXXX", "message": "XZM-TEAM: আপনার অ্যাকাউন্ট তৈরির কোড 123456 — ১০ মিনিট চালু থাকবে। কাউকে বলবেন না।" }
```
2xx (এবং `SMS_SUCCESS_TEXT` থাকলে সেটি) = পাঠানো হয়েছে; অন্য কিছু বা ১০ সেকেন্ডে উত্তর না এলে কর্মী `sms_failed` দেখেন। বাংলা বার্তা = Unicode SMS (প্রতি অংশ ৭০ অক্ষর; এটি ২ অংশ)। পরীক্ষা: `node --test --experimental-strip-types supabase/functions/account-claim/sms.test.mjs` (CI `database` job-এও চলে)।

## ৩. চালু করার ধাপ (staging, Owner অনুমোদনের পরে)
1. প্রথমে staging-এর যৌথ migration ও function-এর সঙ্গে PR-এর RPC/schema মিলিয়ে নিন। পুরোনো পৃথক migration দুটো অন্ধভাবে আবার চালাবেন না; দরকার হলে শুধু যাচাই করা পার্থক্য প্রয়োগ করুন।
2. Secret: Supabase Dashboard → Edge Functions → Secrets (বা `supabase secrets set --project-ref mbpjvqeizwjjsvnbjerb SMS_WEBHOOK_URL=… SMS_WEBHOOK_TOKEN=…`)। Key কখনো repo বা chat-এ নয়।
3. Deploy: `supabase functions deploy account-claim --project-ref mbpjvqeizwjjsvnbjerb --no-verify-jwt` (কর্মীর তখনো লগইন নেই)।
4. পরীক্ষা: DEMO কর্মীর জন্য `/app/employee/account-invite` থেকে লিংক → `/account/claim` → কোড → পাসওয়ার্ড → `/staff/login`-এ Employee ID দিয়ে প্রবেশ।
5. Production: আলাদা অনুমোদন; একই ধাপ `ndgnhvbpmtxrpplgsslz`-এ।

## ৪. নিরাপত্তা সীমা (DB-তে বাঁধা, gateway যা-ই হোক)
কোড শুধু invite-এর মোবাইলে (= কর্মীর রেকর্ডের নম্বর) · DB-তে শুধু hash · ১০ মিনিট · মিনিটে ১টি · invite-প্রতি ৫টি · ৫ ভুলে invite বাতিল · IP-প্রতি ১০ মিনিটে ১০টি অনুরোধ।
