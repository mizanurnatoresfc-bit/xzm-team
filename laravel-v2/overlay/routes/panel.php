<?php

use App\Http\Controllers\XzmPanel as Panel;
use Illuminate\Support\Facades\Route;

Route::prefix('admin')->middleware('throttle:120,1')->group(function () {
    Route::get('/', [Panel::class, 'index']);
    Route::post('/login', [Panel::class, 'login']);
    Route::post('/logout', [Panel::class, 'logout']);
    Route::post('/reset', [Panel::class, 'reset']);
    Route::post('/password', [Panel::class, 'password']);
    Route::post('/action', [Panel::class, 'action']);
});
