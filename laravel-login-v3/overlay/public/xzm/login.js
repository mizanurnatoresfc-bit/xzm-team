const el = selector => document.querySelector(selector);
const password = el('#password');
const eye = el('#eye');
const english = () => document.documentElement.lang === 'en';
function eyeLabel() {
    const visible = password.type === 'text';
    eye.setAttribute('aria-pressed', String(visible));
    eye.setAttribute('aria-label', english() ? (visible ? 'Hide password' : 'Show password') :
        (visible ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'));
}
eye.onclick = () => {
    password.type = password.type === 'text' ? 'password' : 'text';
    eyeLabel();
};
function language(lang) {
    document.documentElement.lang = lang;
    document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-pressed', String(b.lang === lang)));
    document.querySelectorAll('[data-en]').forEach(item => {
        item.dataset.bn ??= item.textContent;
        item.textContent = english() ? item.dataset.en : item.dataset.bn;
    });
    eyeLabel();
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
    language(b.lang);
    try { localStorage.setItem('xzmLang', b.lang); } catch {}
});
try { if (localStorage.getItem('xzmLang') === 'en') language('en'); } catch {}
for (const id of ['help','forgot']) {
    const button = el('#'+id);
    button.onclick = () => {
        el('#subject').textContent = button.textContent;
        el('#message').textContent = id === 'forgot'
          ? (english() ? 'Contact your administrator for a password reset. Never share your password.' : 'পাসওয়ার্ড পরিবর্তনের জন্য অ্যাডমিনের সঙ্গে যোগাযোগ করুন। কাউকে পাসওয়ার্ড দেবেন না।')
          : (english() ? 'Use your company ID or registered mobile number. Ask your manager to check your account if needed.' : 'কোম্পানি আইডি বা নিবন্ধিত মোবাইল নম্বর ব্যবহার করুন। প্রয়োজনে ম্যানেজারকে অ্যাকাউন্ট যাচাই করতে বলুন।');
        el('dialog').showModal();
    };
}
