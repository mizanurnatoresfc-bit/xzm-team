<?php

use Illuminate\Support\Facades\Route;

Route::get('/', function () {
    return view('xzm-foundation', [
        'modules' => [
            'কর্মী ও নতুন আইডি' => 'Employee Management / ID & Files',
            'হাজিরা ও ছুটি' => 'Attendance & Leave',
            'হাবের খাতা' => 'Hub Registers',
            'হিসাব ও খরচ' => 'Accounts',
            'অনুমোদন কেন্দ্র' => 'Approval Center',
            'ডাটা এন্ট্রি' => 'Data Entry',
            'রুট ও রাইডার' => 'Route Planning',
            'সর্টিং সেন্টার' => 'Sorting Center',
            'ড্রাইভার ও হেল্পার' => 'Transport',
            'সমস্যা ও অপারেশন' => 'Problem / Operations Center',
            'রিপোর্ট ও নোটিফিকেশন' => 'Reports / Notifications',
            'সিস্টেম নিয়ন্ত্রণ' => 'System Control / Audit',
        ],
        'businessDate' => now('Asia/Dhaka')->format('d-m-Y'),
    ]);
})->name('foundation');

Route::get('/api/v1/health', fn () => response()->json([
    'service' => 'xzm-team-laravel',
    'mode' => 'foundation-demo',
    'production_ready' => false,
    'database_connected' => false,
]));

require __DIR__.'/panel.php';
