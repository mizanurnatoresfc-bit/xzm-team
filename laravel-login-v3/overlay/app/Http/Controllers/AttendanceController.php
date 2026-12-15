<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class AttendanceController extends Controller
{
    private function today()
    {
        return now('Asia/Dhaka')->toDateString();
    }

    public function index(Request $request)
    {
        $scope = $request->attributes->get('xzm');
        $u = $scope['u'];
        $day = $this->today();
        $personal = in_array($u->role, ['staff', 'rider'], true);

        // Display only the most recent attempt, keeping earlier decisions for audit.
        $latest = DB::table('attendance_requests')->where('work_date', $day)
            ->selectRaw('MAX(id)')->groupBy('user_id');
        $rows = DB::table('users as p')
            ->join('hubs as h', 'h.id', '=', 'p.hub_id')
            ->whereColumn('h.zone_id', 'p.zone_id')
            ->where('p.is_active', true)->whereIn('p.role', ['staff', 'rider'])
            ->leftJoin('attendance_requests as a', function ($join) use ($latest) {
                $join->on('a.user_id', '=', 'p.id')->on('a.hub_id', '=', 'p.hub_id')
                    ->whereIn('a.id', $latest);
            })
            ->when($personal, fn ($q) => $q->where('p.id', $u->id))
            ->when($u->role === 'manager', fn ($q) => $q->where('p.hub_id', $u->hub_id))
            ->when($u->role === 'zonal_manager', fn ($q) => $q->where('p.zone_id', $u->zone_id))
            ->select('p.name', 'p.id as employee', 'h.name as location', 'a.id', 'a.status', 'a.reason')
            ->orderByRaw("CASE WHEN a.status = 'pending' THEN 0 ELSE 1 END")
            ->orderBy('p.id')->simplePaginate(30);

        return view('xzm-attendance', $scope + compact('rows', 'personal', 'day'));
    }

    public function submit(Request $request)
    {
        $u = $request->user();
        abort_unless(in_array($u->role, ['staff', 'rider'], true), 403);
        $day = $this->today();
        DB::transaction(function () use ($u, $day) {
            $this->lockMember($u->id, $u);
            $last = DB::table('attendance_requests')->where('user_id', $u->id)
                ->where('work_date', $day)->latest('id')->lockForUpdate()->first();
            abort_if($last && ($last->status !== 'returned' || $last->hub_id != $u->hub_id),
                409, 'আজকের হাজিরা আগে জমা হয়েছে।');
            DB::table('attendance_requests')->insert([
                'user_id' => $u->id, 'hub_id' => $u->hub_id, 'work_date' => $day,
                'attempt' => ($last?->attempt ?? 0) + 1,
                'created_at' => now(), 'updated_at' => now(),
            ]);
        });
        return to_route('attendance')->with('notice', 'হাজিরা ম্যানেজারের কাছে পাঠানো হয়েছে।');
    }

    private function lockMember($id, $actor): void
    {
        $member = DB::table('users')->where('id', $id)->where('is_active', true)
            ->whereIn('role', ['staff', 'rider'])->where('hub_id', $actor->hub_id)
            ->where('zone_id', $actor->zone_id)->lockForUpdate()->first();
        abort_unless($member, 403);
    }

    public function review(Request $request, int $id)
    {
        $u = $request->user();
        abort_unless($u->role === 'manager', 403);
        $data = $request->validate([
            'decision' => 'required|in:approved,returned',
            'reason' => 'required_if:decision,returned|nullable|string|max:300',
        ]);
        DB::transaction(function () use ($u, $id, $data) {
            $query = DB::table('attendance_requests')->where('id', $id)
                ->where('hub_id', $u->hub_id)->where('work_date', $this->today());
            $row = $query->first();
            abort_unless($row, 404);
            $this->lockMember($row->user_id, $u);
            $changed = $query->where('status', 'pending')->update([
                'reviewer_id' => $u->id, 'status' => $data['decision'],
                'reason' => $data['decision'] === 'returned' ? $data['reason'] : null,
                'updated_at' => now(),
            ]);
            abort_unless($changed, 409, 'আগেই যাচাই করা হয়েছে।');
        });
        return to_route('attendance')->with('notice', 'সিদ্ধান্ত সংরক্ষিত হয়েছে।');
    }
}
