<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class XzmAttendanceTest extends TestCase
{
    use RefreshDatabase;

    private function hub()
    {
        $zone = DB::table('zones')->insertGetId(['name'=>'DEMO Zone']);
        $hub = DB::table('hubs')->insertGetId(['name'=>'DEMO Hub','zone_id'=>$zone]);
        return ['zone_id'=>$zone, 'hub_id'=>$hub, 'is_active'=>true];
    }

    public function test_return_retry_and_final_review(): void
    {
        $scope = $this->hub();
        $staff = User::factory()->create($scope + ['role'=>'staff']);
        $manager = User::factory()->create($scope + ['role'=>'manager']);
        $this->actingAs($staff)->post('/attendance')->assertRedirect('/attendance');
        $this->post('/attendance')->assertStatus(409);
        $id = DB::table('attendance_requests')->value('id');
        $this->post("/attendance/$id", ['decision'=>'approved'])->assertForbidden();
        $this->actingAs($manager)->get('/attendance')->assertSee($staff->name);
        $this->post("/attendance/$id", ['decision'=>'returned'])->assertSessionHasErrors('reason');
        $this->post("/attendance/$id", ['decision'=>'returned','reason'=>'যাচাই করুন'])->assertRedirect();
        $this->actingAs($staff)->get('/attendance')->assertSee('যাচাই করুন');
        $this->post('/attendance')->assertRedirect();
        $second = DB::table('attendance_requests')->max('id');
        $this->actingAs($manager)->post("/attendance/$second", ['decision'=>'approved'])->assertRedirect();
        $this->post("/attendance/$second", ['decision'=>'approved'])->assertStatus(409);
        $this->actingAs($staff)->get('/attendance')->assertSee('অনুমোদিত');
        $this->assertDatabaseCount('attendance_requests', 2);
    }

    public function test_other_hub_and_zone_are_isolated(): void
    {
        $scope = $this->hub();
        $other = $this->hub();
        $rider = User::factory()->create($scope + ['role'=>'rider','name'=>'DemoRider']);
        $this->actingAs($rider)->post('/attendance')->assertRedirect();
        $id = DB::table('attendance_requests')->value('id');
        foreach (['manager','zonal_manager'] as $role) {
            $this->actingAs(User::factory()->create($other + ['role'=>$role]))
                ->get('/attendance')->assertOk()->assertDontSee('DemoRider');
            $this->post("/attendance/$id", ['decision'=>'approved'])->assertStatus($role === 'manager' ? 404 : 403);
        }
        $admin = User::factory()->create(['role'=>'super_admin','is_active'=>true]);
        $this->actingAs($admin)->get('/attendance')->assertOk()->assertSee('DemoRider');
        $this->post('/attendance')->assertForbidden();
    }
}
