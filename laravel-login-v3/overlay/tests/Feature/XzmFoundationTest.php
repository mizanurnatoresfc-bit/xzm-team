<?php
namespace Tests\Feature;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;
class XzmFoundationTest extends TestCase {
    use RefreshDatabase;
    public function test_guest_cannot_view_dashboard(): void { $this->get('/dashboard')->assertRedirect('/login'); }
    public function test_default_user_is_blocked(): void { $this->actingAs(User::factory()->create())->get('/dashboard')->assertForbidden(); }
    public function test_active_admin_can_view_dashboard(): void {
        $u=User::factory()->create(['role'=>'super_admin','is_active'=>true]);
        $this->actingAs($u)->get('/dashboard')->assertOk()->assertSee('সিস্টেম নিয়ন্ত্রণ');
    }
    public function test_staff_without_hub_is_blocked(): void {
        $u=User::factory()->create(['role'=>'staff','is_active'=>true]);
        $this->actingAs($u)->get('/dashboard')->assertForbidden();
    }
    public function test_staff_sees_only_assigned_menu(): void {
        $z=DB::table('zones')->insertGetId(['name'=>'DEMO Zone']);
        $h=DB::table('hubs')->insertGetId(['zone_id'=>$z,'name'=>'DEMO Hub']);
        $u=User::factory()->create(['role'=>'staff','is_active'=>true,'zone_id'=>$z,'hub_id'=>$h]);
        $this->actingAs($u)->get('/dashboard')->assertOk()->assertSee('DEMO Hub')->assertDontSee('সিস্টেম নিয়ন্ত্রণ');
    }
    public function test_inactive_account_cannot_login(): void {
        $u=User::factory()->create(['company_id'=>'01234']);
        $this->post('/login',['login'=>$u->company_id,'password'=>'password'])->assertSessionHasErrors('login');
        $this->assertGuest();
    }
}
