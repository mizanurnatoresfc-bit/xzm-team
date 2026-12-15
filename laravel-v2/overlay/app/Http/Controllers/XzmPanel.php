<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\{DB, Hash, Mail, RateLimiter};
use Illuminate\Validation\Rule;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Str;

final class XzmPanel
{
    const ROLES = ['zonal','manager','staff','rider'];
    const PERMISSIONS = ['attendance.self','expenses.approve','employee.submit','employee.export'];

    private function admin(Request $r): ?object
    {
        if (!$r->session()->has('admin_id')) return null;
        return DB::table('xzm_admins')->where([
            'id'=>$r->session()->get('admin_id'), 'revision'=>$r->session()->get('revision'),
            'active'=>true,
        ])->first(['id','employee_id']);
    }

    private function limit(string $key, int $max, int $seconds): void
    {
        abort_if(RateLimiter::tooManyAttempts($key, $max), 429);
        RateLimiter::hit($key,$seconds);
    }

    private function back(Request $r)
    {
        return redirect('/admin?lang='.($r->input('lang')==='en'?'en':'bn'));
    }

    public function login(Request $r)
    {
        $r->validate(['identity'=>'required|string|max:30','password'=>'required|string|max:100']);
        $id = strtoupper(trim($r->input('identity')));
        $field = preg_match('/^01[3-9][0-9]{8}$/D',$id) ? 'mobile' : 'employee_id';
        $key = 'xzm-login:'.hash('sha256',$id);
        $this->limit('xzm-ip:'.$r->ip(),25,600);
        $this->limit($key,6,600);
        $user=DB::table('xzm_admins')->where($field,$id)->where('active',true)->first();
        $dummy='$2y$12$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2uheWG/igi.';
        $valid=Hash::check($r->input('password'),$user->password??$dummy);
        if (!$valid || empty($user->password)) return $this->back($r)->with('notice','invalid');
        RateLimiter::clear($key);
        $r->session()->invalidate();
        $r->session()->regenerateToken();
        $r->session()->put(['admin_id'=>$user->id,'revision'=>$user->revision]);
        return $this->back($r);
    }

    public function logout(Request $r)
    {
        $r->session()->invalidate();
        $r->session()->regenerateToken();
        return $this->back($r);
    }

    public function reset(Request $r)
    {
        $r->validate(['email'=>'required|email|max:200']);
        $email=strtolower(trim($r->input('email')));
        $this->limit('xzm-reset:'.$r->ip(),8,900);
        $this->limit('xzm-email:'.hash('sha256',$email),3,3600);
        $user=DB::table('xzm_admins')->where(['email'=>$email,'active'=>true])->first();
        if ($user) {
            $token=Str::random(64);
            $hash=hash('sha256',$token);
            DB::table('xzm_admins')->where('id',$user->id)->update([
                'reset_hash'=>$hash,'reset_until'=>now()->addMinutes(20),
            ]);
            try {
                $url=rtrim(config('app.url'),'/').'/admin#reset='.$token;
                Mail::raw("XZM TEAM\nপাসওয়ার্ড সেট করুন। লিংকটি ২০ মিনিট কার্যকর।\n".$url,
                    fn($m)=>$m->to($user->email)->subject('XZM TEAM | Set password'));
            } catch (\Throwable) {
                DB::table('xzm_admins')->where('reset_hash',$hash)->update(['reset_hash'=>null,'reset_until'=>null]);
                logger()->warning('XZM password email delivery failed.');
            }
        }
        return $this->back($r)->with('notice','sent');
    }

    public function password(Request $r)
    {
        $this->limit('xzm-new:'.$r->ip(),12,900);
        $password=$r->input('password');
        $token=$r->input('reset_key');
        if (!is_string($password) || !is_string($token) || strlen($token)!==64 ||
            mb_strlen($password)<12 || strlen($password)>72 || $password!==$r->input('password_confirmation')) {
            return $this->back($r)->with('notice','retry');
        }
        $changed=DB::table('xzm_admins')->where('active',true)->where('reset_hash',hash('sha256',$token))
            ->where('reset_until','>',now())->update([
                'password'=>Hash::make($password),'revision'=>DB::raw('revision+1'),
                'reset_hash'=>null,'reset_until'=>null,'updated_at'=>now(),
            ]);
        $r->session()->invalidate(); $r->session()->regenerateToken();
        return $this->back($r)->with('notice',$changed?'changed':'expired');
    }

    public function index(Request $r)
    {
        $admin=$this->admin($r);
        $en=$r->query('lang')==='en';
        $view=['admin'=>$admin,'en'=>$en];
        if ($admin) {
            $companies=DB::table('xzm_companies')->orderBy('id')->get();
            $cid=(int)$r->session()->get('company_id',0);
            if (!$companies->contains('id',$cid)) $cid=(int)$companies->first()->id;
            $r->session()->put('company_id',$cid);
            $scope=fn($name)=>DB::table("xzm_$name")->where('company_id',$cid);
            $zones=$scope('zones')->orderBy('name')->get()->keyBy('id');
            $hubs=$scope('hubs')->orderBy('name')->get()->keyBy('id');
            $counts=$scope('people')->selectRaw('status, count(*) as total')->groupBy('status')->pluck('total','status');
            $pending=$scope('people')->where('status','pending')->oldest('id')->limit(20)->get();
            $q=mb_substr((string)$r->query('q',''),0,60);
            $people=$scope('people')->when($q!=='',fn($query)=>$query->where(fn($w)=>$w->where('name','like',"%$q%")->orWhere('employee_id','like',"%$q%")))->latest('id')->simplePaginate(25)->withQueryString();
            $grants=$scope('permissions')->get()->groupBy('role');
            $activity=$scope('activity')->latest('id')->limit(40)->get();
            $view+=compact('companies','cid','zones','hubs','counts','pending','people','q','grants','activity');
        }
        return response()->view('xzm-panel',$view)->withHeaders([
            'Cache-Control'=>'private, no-store','X-Frame-Options'=>'DENY','X-Robots-Tag'=>'noindex',
            'Referrer-Policy'=>'no-referrer','X-Content-Type-Options'=>'nosniff',
            'Content-Security-Policy'=>"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
        ]);
    }

    public function action(Request $r)
    {
        $admin=$this->admin($r); abort_unless($admin,403);
        $cid=(int)$r->session()->get('company_id');
        abort_unless($cid && $cid===$r->integer('company_id'),409);
        $op=$r->input('op');
        $r->validate(['op'=>['required',Rule::in(['switch','company','zone','hub','person','approve','return','access'])]]);
        if ($op==='switch') {
            $r->validate(['to'=>'required|integer|exists:xzm_companies,id']);
            $r->session()->put('company_id',$r->integer('to'));
            return $this->back($r);
        }
        if (in_array($op,['company','zone','hub','person'])) $r->validate(['name'=>'required|string|max:90']);
        $name=trim((string)$r->input('name',''));
        try {
            $new=DB::transaction(function () use ($op,$r,$admin,$cid,$name) {
                $target=$name;
                $record=['company_id'=>$cid,'name'=>$name];
                if ($op==='company') {
                    $cid=DB::table('xzm_companies')->insertGetId(['name'=>$name,'created_at'=>now(),'updated_at'=>now()]);
                } elseif ($op==='zone') {
                    DB::table('xzm_zones')->insert($record);
                } elseif ($op==='hub') {
                    $r->validate(['zone_id'=>['required','integer',Rule::exists('xzm_zones','id')->where('company_id',$cid)]]);
                    DB::table('xzm_hubs')->insert($record+['zone_id'=>$r->integer('zone_id')]);
                } elseif ($op==='person') {
                    $r->validate(['hub_id'=>['required','integer',Rule::exists('xzm_hubs','id')->where('company_id',$cid)],
                        'employee_id'=>'required|string|alpha_dash:ascii|max:30','role'=>['required',Rule::in(self::ROLES)]]);
                    $target=strtoupper($r->input('employee_id'));
                    DB::table('xzm_people')->insert($record+['employee_id'=>$target,'hub_id'=>$r->integer('hub_id'),
                        'role'=>$r->input('role'),'created_at'=>now(),'updated_at'=>now()]);
                } elseif ($op==='access') {
                    $r->validate(['role'=>['required',Rule::in(self::ROLES)],'permissions'=>'sometimes|array',
                        'permissions.*'=>['distinct',Rule::in(self::PERMISSIONS)]]);
                    $target=$r->input('role'); $perms=$r->input('permissions',[]);
                    abort_if(in_array('employee.export',$perms,true)&&$target!=='zonal',403);
                    DB::table('xzm_companies')->where('id',$cid)->lockForUpdate()->first();
                    DB::table('xzm_permissions')->where(['company_id'=>$cid,'role'=>$target])->delete();
                    foreach($perms as $perm) DB::table('xzm_permissions')->insert(['company_id'=>$cid,'role'=>$target,'permission'=>$perm]);
                } else {
                    $r->validate(['person_id'=>'required|integer','reason'=>'required_if:op,return|nullable|string|max:220']);
                    $person=DB::table('xzm_people')->where(['company_id'=>$cid,'id'=>$r->integer('person_id'),'status'=>'pending'])->lockForUpdate()->first();
                    abort_unless($person,409); $target=$person->employee_id;
                    DB::table('xzm_people')->where('id',$person->id)->update(['status'=>$op==='approve'?'active':'returned',
                        'reason'=>$op==='return'?$r->input('reason'):null,'updated_at'=>now()]);
                }
                DB::table('xzm_activity')->insert(['admin_id'=>$admin->id,'company_id'=>$cid,'event'=>$op,'target'=>$target,'created_at'=>now()]);
                return $cid;
            });
        } catch (UniqueConstraintViolationException) {
            return $this->back($r)->with('notice','duplicate');
        }
        if ($op==='company') $r->session()->put('company_id',$new);
        return $this->back($r)->with('notice','saved');
    }
}
