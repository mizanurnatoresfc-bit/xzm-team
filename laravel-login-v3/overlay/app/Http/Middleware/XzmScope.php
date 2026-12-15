<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class XzmScope
{
    public function handle(Request $request, Closure $next)
    {
        $u=$request->user();
        abort_unless($u->is_active && array_key_exists($u->role,config('xzm.roles')),403);
        $hub=$u->hub_id ? DB::table('hubs')->where('id',$u->hub_id)->first() : null;
        $zone=$u->zone_id ? DB::table('zones')->where('id',$u->zone_id)->value('name') : null;
        abort_if($u->hub_id && (!$hub || (int)$hub->zone_id !== (int)$u->zone_id),403);
        abort_if($u->role==='zonal_manager' && !$zone,403);
        abort_if(in_array($u->role,['manager','staff','rider'],true) && !$hub,403);
        $request->attributes->set('xzm', compact('u', 'zone', 'hub'));
        return $next($request);
    }
}
