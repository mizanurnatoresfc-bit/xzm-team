<header><strong>XZM TEAM</strong><form method="POST" action="{{ route('logout') }}">@csrf<button>লগআউট</button></form></header>
<div class="scope">{{ $zone ?? 'সকল অনুমোদিত জোন' }} / {{ $hub?->name ?? 'নির্দিষ্ট হাব নেই' }}</div>
