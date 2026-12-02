# REF-01a — SMS Gateway Setup (Owner-এর কাছ থেকে যা লাগবে)

`account-claim` Edge Function কর্মীর মোবাইলে ৬ অঙ্কের এককালীন কোড পাঠায়। SMS gateway না থাকলে `start` ধাপ **503 `sms_not_configured`** দেয় এবং কোনো কোড তৈরি হয় না (fail closed) — তাই gateway ছাড়া অ্যাকাউন্ট তৈরি বন্ধ থাকে, নিরাপত্তা কমে না।

## ১. Owner-এর সিদ্ধান্ত / তথ্য
| # | কী লাগবে | কেন |
|---|---|---|
| 1 | **SMS provider** (বাংলাদেশি: যেমন SSL Wireless, BulkSMSBD, Alpha SMS, Infobip/Twilio-এর মতো আন্তর্জাতিক) | কোড পাঠানো |
| 2 | **API endpoint URL** ও **API key/token** | `SMS_WEBHOOK_URL`, `SMS_WEBHOOK_TOKEN` secret |
| 3 | **Sender ID** — masking (যেমন `XZM TEAM`, BTRC অনুমোদন লাগে) নাকি non-masking নম্বর | গ্রহণযোগ্যতা ও delivery |
| 4 | Provider-এর request format (JSON POST / GET query / form) | নিচের adapter |
| 5 | মাসিক আনুমানিক SMS সংখ্যা ও বাজেট (প্রতি কর্মী সর্বোচ্চ ৫টি কোড) | balance |
| 6 | প্রথমে **শুধু staging**-এ পরীক্ষার অনুমতি; production পরে আলাদা অনুমোদনে | ধাপে ধাপে চালু |

## ২. Function যা পাঠায়
```
POST  $SMS_WEBHOOK_URL
Authorization: Bearer $SMS_WEBHOOK_TOKEN      (token থাকলে)
Content-Type: application/json
{ "to": "+8801XXXXXXXXX", "message": "XZM-TEAM: আপনার অ্যাকাউন্ট তৈরির কোড 123456 — ১০ মিনিট চালু থাকবে। কাউকে বলবেন না।" }
```
2xx = পাঠানো হয়েছে; অন্য কিছু বা ১০ সেকেন্ডে উত্তর না এলে কর্মী `sms_failed` দেখেন। বাংলা বার্তা = Unicode SMS (প্রতি অংশ ৭০ অক্ষর; এটি ২ অংশ)। শুধু ইংরেজি চাইলে বার্তাটি ছোট করা যায়।

Provider যদি অন্য format চায় (অনেক বাংলাদেশি provider `GET ?api_key=&senderid=&number=&message=` নেয়), `supabase/functions/account-claim/index.ts`-এর `sendSms()`-এ ৫–১০ লাইনের adapter লিখতে হবে — provider জানালেই করা যাবে।

## ৩. চালু করার ধাপ (staging, Owner অনুমোদনের পরে)
1. Migration দুটি staging-এ: `20261203000100_ref_01a_employee_account_invite.sql`, `20261203000200_ref_01a_part2_account_claim.sql`.
2. Secret: Supabase Dashboard → Edge Functions → Secrets (বা `supabase secrets set --project-ref mbpjvqeizwjjsvnbjerb SMS_WEBHOOK_URL=… SMS_WEBHOOK_TOKEN=…`)। Key কখনো repo বা chat-এ নয়।
3. Deploy: `supabase functions deploy account-claim --project-ref mbpjvqeizwjjsvnbjerb --no-verify-jwt` (কর্মীর তখনো লগইন নেই)।
4. পরীক্ষা: DEMO কর্মীর জন্য `/app/employee/account-invite` থেকে লিংক → `/account/claim` → কোড → পাসওয়ার্ড → `/staff/login`-এ Employee ID দিয়ে প্রবেশ।
5. Production: আলাদা অনুমোদন; একই ধাপ `ndgnhvbpmtxrpplgsslz`-এ।

## ৪. নিরাপত্তা সীমা (DB-তে বাঁধা, gateway যা-ই হোক)
কোড শুধু invite-এর মোবাইলে (= কর্মীর রেকর্ডের নম্বর) · DB-তে শুধু hash · ১০ মিনিট · মিনিটে ১টি · invite-প্রতি ৫টি · ৫ ভুলে invite বাতিল · IP-প্রতি ১০ মিনিটে ১০টি অনুরোধ।
