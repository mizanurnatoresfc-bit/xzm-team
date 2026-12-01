# UI_UX_ANDROID_STANDARD — Continuous Smart Android UI/UX Upgrade Policy

> **Status:** স্থায়ী Project Standard (Owner directive, 2026-12-01 Asia/Dhaka)।
> **Applies to:** XZM TEAM Website (`web/`) ও Android App (Capacitor, `com.xzmteam.erp`) — সকল Module, সকল ভবিষ্যৎ Development Task ও Release।
> **Referenced from:** [`AI_HANDOVER.md`](./AI_HANDOVER.md) §3, §12 · [`RELEASE_CHECKLIST.md`](./RELEASE_CHECKLIST.md)।
>
> **Final Goal:** One App, One Design Language, Native Android Experience, Continuous Smart Releases.

---

## 01 — Master Objective

সম্পূর্ণ XZM TEAM Website ও Android App-কে আধুনিক, দ্রুত, Smart এবং Native Android App-এর মতো ব্যবহারযোগ্য করে তুলতে হবে।

- এটি আলাদা কোনো নতুন প্রজেক্ট **নয়**।
- বিদ্যমান Running Development এবং প্রতিটি Module Release-এর সঙ্গে **পর্যায়ক্রমে** বাস্তবায়ন করতে হবে।
- বর্তমান Running Task বাতিল বা পুনরায় শুরু করা হবে না; সংশ্লিষ্ট Release-এর নিরাপদ Scope-এর মধ্যে এই Standard প্রয়োগ করা হবে।

## 02 — Universal Design Standard

| # | Standard | বাস্তবায়ন নোট (বিদ্যমান কোড) |
|---|---|---|
| 1 | Native Android Style UI | `web/src/app-feel.css`, `lib/nativeFeel.tsx` |
| 2 | Mobile First Responsive Design | ছোট স্ক্রিন আগে ডিজাইন; Desktop হলো বর্ধিত layout |
| 3 | Material Design 3 inspired components | `home-md3.css` pattern অনুসরণ |
| 4 | Compact Smart Cards | এক কার্ডে একটি সিদ্ধান্ত/তথ্য গুচ্ছ; সংখ্যা ট্যাপযোগ্য |
| 5 | Modern Icons ও Typography | `components/Icon.tsx`; `--font-body` / `--font-display` (Baloo Da 2 + Inter) |
| 6 | Smart Header ও Employee Avatar | `AppShell.tsx`, `MyAvatar.tsx` |
| 7 | প্রয়োজনভিত্তিক Bottom Navigation | Role ও Permission অনুযায়ী; অপ্রয়োজনীয় ট্যাব নয় |
| 8 | Bottom Sheet ও Smart Popup | মোবাইলে Dialog-এর বদলে Bottom Sheet অগ্রাধিকার |
| 9 | Smooth Page Transition | `prefers-reduced-motion` সম্মান করবে |
| 10 | Touch Feedback ও সমর্থিত Haptic Feedback | `lib/native.ts`; Haptic শুধু সমর্থিত ডিভাইসে, অন্যথায় নীরবে বাদ |
| 11 | Animated Progress Bar ও Progress Ring | Target/Performance-এ |
| 12 | Smart Timeline ও Performance Chart | বাস্তব ডেটা থেকে; কোনো সাজানো সংখ্যা নয় |
| 13 | Loading Skeleton | Spinner-এর বদলে layout-আকৃতির skeleton |
| 14 | Empty, Error, Retry ও Success State | প্রতিটি data screen-এ চারটিই বাধ্যতামূলক |
| 15 | Light ও Dark Mode compatibility | শুধু `theme.css`-এর CSS variable ব্যবহার; hard-coded রং নয় |
| 16 | Android Status Bar, Keyboard ও Safe Area | `env(safe-area-inset-*)`; keyboard খুললে input ঢাকা পড়বে না |
| 17 | Android Back Button সঠিকভাবে পরিচালনা | Sheet/Popup আগে বন্ধ → তারপর পূর্ববর্তী পেজ → Home-এ exit নিশ্চিতকরণ |
| 18 | দ্রুত Loading ও কম Data Usage | Route-level lazy load, প্রয়োজনীয় column-ই query, cache পুনর্ব্যবহার |

**Touch target:** ন্যূনতম 44×44px। **Contrast:** WCAG AA (দেখুন `docs/ACCESSIBILITY.md`)।

## 03 — Role Based Experience

প্রতিটি Role-এর কাজ অনুযায়ী আলাদা UI/UX:

| Role | Experience |
|---|---|
| Super Admin | Smart System Control |
| Zonal Manager | Mobile Command Center |
| Hub Manager | Daily Operations Dashboard |
| Staff | Task & Work Dashboard |
| Data Entry Staff | Gamified Productivity Dashboard |
| Rider | Native Courier Rider Experience |

- অপ্রয়োজনীয় মেনু, পেজ, তথ্য ও বাটন দেখাবে না।
- **বিদ্যমান Permission System অনুসরণ করবে** — UI কখনো permission-এর বিকল্প নয়; লুকানো বাটন মানে নিরাপত্তা নয়, backend/RLS check অপরিবর্তিত থাকবে।

## 04 — Smart Interaction

- সংখ্যা ক্লিক করলে সংশ্লিষ্ট বিস্তারিত ও কর্মীর নাম দেখাবে।
- গুরুত্বপূর্ণ কাজ Dashboard থেকেই করা যাবে।
- বড় Form প্রয়োজন অনুযায়ী ছোট ও সহজ করবে (step / section / smart default)।
- অপ্রয়োজনীয় ক্লিক কমাবে।
- বিদ্যমান কার্যকর ফাংশন (component, RPC, hook) পুনর্ব্যবহার করবে।
- **কোনো Fake Data বা Dummy Action থাকবে না।** যে বাটন কাজ করে না, সেটি দেখানো হবে না।
- সকল সময় **Asia/Dhaka** অনুসরণ করবে।
- User-facing UI **বাংলায়** থাকবে।

## 05 — Release Based Continuous Upgrade

প্রতিটি চলমান Module Release-এর সঙ্গে সংশ্লিষ্ট UI/UX উন্নয়ন সম্পন্ন করো। প্রতিটি Release Package-এ থাকবে:

1. Functional Improvement
2. Smart UI/UX
3. Mobile & Android Compatibility
4. Bug Fix
5. Role Permission Verification
6. Performance Optimization
7. Testing & Release Evidence

নিয়ম:

- কাজ **মাঝারি থেকে বড় এবং ব্যবহারযোগ্য Package** আকারে ভাগ করবে।
- পুরো App একবারে redesign করবে **না**।
- কোনো মডিউলের Release অন্য মডিউলের UI Upgrade-এর জন্য আটকে থাকবে **না**।

## 06 — Parallel AI Development

ChatGPT, Claude Work এবং Claude AI Agent সমান্তরালে কাজ করবে।

- Separate Branch।
- Separate File Ownership (দেখুন `TASK_TRACKER.md` ও খোলা PR)।
- No duplicate development।
- Shared Component (`AppShell.tsx`, Navigation, `theme.css`, `styles.css`, `components/*`) পরিবর্তনের আগে সমন্বয়।
- Existing PR ও Running Work সংরক্ষণ।
- কোনো কাজ আটকে গেলে স্বাধীন অন্য কাজ গ্রহণ।
- অপ্রয়োজনীয় Master Audit নয়।

## 07 — Testing Standard

প্রতিটি Release-এর আগে:

- 320px, 360px, 390px, 430px Mobile Test।
- Android WebView Compatibility।
- Typecheck ও Build (`npm run typecheck`, `npm run build` in `web/`)।
- Functional Workflow Test।
- Role Permission Test।
- Regression Test (সংশ্লিষ্ট `npm run test:*` suite)।
- Mobile Screenshot (`docs/screenshots/`)।
- বাস্তব Android Test যেখানে সম্ভব।

**Mock Test এবং Real Staging Test আলাদাভাবে রিপোর্ট করবে** (`TEST_REPORT.md`-এ দুটি পৃথক অংশ)।

## 08 — Release Safety

- বিদ্যমান Backend, RPC ও Permission অকারণে পরিবর্তন করবে না।
- Shared AppShell ও Navigation-এর জন্য আলাদা সমন্বিত PR রাখবে।
- Owner Approval ছাড়া Production পরিবর্তন করবে না।
- সরাসরি `main`-এ Push করবে না।
- পরীক্ষায় ব্যর্থ হলে Release আটকে রাখবে এবং সংশ্লিষ্ট সমস্যা সমাধান করবে।

## 09 — Permanent Project Standard

- এই ফাইলটি XZM TEAM-এর স্থায়ী UI/UX ও Android Standard।
- `AI_HANDOVER.md` ও `RELEASE_CHECKLIST.md`-এ এর Reference আছে।
- পরবর্তী সকল Development Task ও Release এই Standard অনুসরণ করবে।
- প্রতিটি PR description-এ উল্লেখ থাকবে: "UI_UX_ANDROID_STANDARD প্রযোজ্য অংশ: …" এবং কোন অংশ এই Release-এর scope-এর বাইরে রাখা হয়েছে।
