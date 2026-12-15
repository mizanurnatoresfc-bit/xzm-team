<?php

namespace App\Http\Controllers;

use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\RateLimiter;

class XzmAuthController extends Controller
{
    public function login(Request $request)
    {
        $data = $request->validate([
            'login' => ['required', 'string', 'max:64'],
            'password' => ['required', 'string', 'max:1024'],
        ]);
        $id = strtr(trim($data['login']), array_combine(
            preg_split('//u', '০১২৩৪৫৬৭৮৯', -1, PREG_SPLIT_NO_EMPTY), range(0, 9)
        ));
        $number = preg_replace('/[\s-]+/', '', $id);
        $mobile = preg_match('/^(?:\+?88)?(01[3-9][0-9]{8})$/D', $number, $match)
            ? $match[1] : null;

        $key = 'xzm-login:'.hash('sha256', $request->ip().'|'.($mobile ?? strtolower($id)));
        $failure = fn () => back()->withErrors(['login' => 'invalid'])->onlyInput('login');
        if (RateLimiter::tooManyAttempts($key, 5)) {
            return back()->withErrors(['login' => 'limited'])->onlyInput('login');
        }
        RateLimiter::hit($key, 60);
        $matches = User::where(function ($query) use ($id, $mobile) {
            $query->where('company_id', $id);
            if ($mobile !== null) {
                $query->orWhere('mobile', $mobile);
            }
        })->limit(2)->get();
        if ($matches->count() !== 1 || !Auth::attempt([
            'id' => $matches->first()->id,
            'is_active' => true,
            'password' => $data['password'],
        ])) {
            return $failure();
        }
        RateLimiter::clear($key);
        $request->session()->regenerate();
        return redirect()->intended(route('dashboard'));
    }

    public function logout(Request $request)
    {
        Auth::logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();
        return redirect()->route('login');
    }
}
