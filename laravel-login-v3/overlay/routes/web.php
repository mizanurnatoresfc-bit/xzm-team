<?php
use App\Http\Controllers\XzmAuthController;
use Illuminate\Http\Request;
use App\Http\Middleware\XzmScope;
use App\Http\Controllers\AttendanceController;
use Illuminate\Support\Facades\Route;
Route::redirect('/', '/dashboard');
Route::middleware('guest')->group(function () {
    Route::view('/login','xzm-login')->name('login');
    Route::post('/login',[XzmAuthController::class,'login'])->middleware('throttle:60,1');
});
Route::post('/logout',[XzmAuthController::class,'logout'])->middleware('auth')->name('logout');

Route::middleware(['auth', XzmScope::class])->group(function () {
    Route::get('/dashboard', function (Request $request) {
        $scope = $request->attributes->get('xzm');
        $modules = array_filter(config('xzm.modules'),
            fn ($module) => in_array($scope['u']->role, $module[1], true));
        return view('xzm-dashboard', $scope + compact('modules'));
    })->name('dashboard');

    Route::get('/attendance', [AttendanceController::class, 'index'])->name('attendance');
    Route::post('/attendance', [AttendanceController::class, 'submit'])->name('attendance.submit');
    Route::post('/attendance/{id}', [AttendanceController::class, 'review'])
        ->whereNumber('id')->name('attendance.review');
});
