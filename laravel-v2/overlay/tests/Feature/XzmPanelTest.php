<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\{DB,Hash};
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class XzmPanelTest extends TestCase
{
    use RefreshDatabase;
    private int $company;
    private int $other;

    protected function setUp(): void
    {
        parent::setUp();
        $this->company=DB::table('xzm_companies')->insertGetId(['name'=>'Pilot']);
        $this->other=DB::table('xzm_companies')->insertGetId(['name'=>'Other']);
        DB::table('xzm_admins')->insert(['employee_id'=>'P-1','mobile'=>'01700000000',
            'email'=>'owner@example.test','password'=>Hash::make('sample-test-login')]);
    }

    private function enter(string $identity='P-1'): void
    {
        $this->post('/admin/login',compact('identity')+['password'=>'sample-test-login'])->assertRedirect();
        $this->get('/admin')->assertOk()->assertSee('ড্যাশবোর্ড');
    }

    private function action(array $payload)
    {
        return $this->post('/admin/action',$payload+['company_id'=>$this->company]);
    }

    public function test_anonymous_denial_dual_login_and_logout(): void
    {
        $this->get('/admin')->assertOk()->assertDontSee('Pilot');
        $this->action(['op'=>'zone','name'=>'a'])->assertForbidden();
        $this->post('/admin/login',['identity'=>'P-1','password'=>'wrong'])->assertSessionMissing('admin_id');
        $this->enter('01700000000');
        $this->post('/admin/logout')->assertSessionMissing('admin_id');
        $this->enter();
        $this->get('/admin?lang=en')->assertSee('Dashboard');
    }

    public function test_approval_and_duplicate_protection(): void
    {
        $this->enter();
        $this->action(['op'=>'zone','name'=>'North'])->assertRedirect();
        $this->action(['op'=>'hub','name'=>'HQ','zone_id'=>DB::table('xzm_zones')->value('id')])->assertRedirect();
        $this->action(['op'=>'person','name'=>'Tester','employee_id'=>'E1','role'=>'staff','hub_id'=>DB::table('xzm_hubs')->value('id')])->assertRedirect();
        $this->get('/admin')->assertOk()->assertSee('Tester');
        $id=DB::table('xzm_people')->value('id');
        $this->action(['op'=>'return','person_id'=>$id])->assertSessionHasErrors('reason');
        $this->action(['op'=>'approve','person_id'=>$id])->assertRedirect();
        $this->action(['op'=>'approve','person_id'=>$id])->assertStatus(409);
        $this->assertDatabaseCount('xzm_activity',4);
        $this->assertDatabaseHas('xzm_people',['id'=>$id,'status'=>'active']);
    }

    public function test_company_boundary_and_role_restrictions(): void
    {
        $this->enter();
        $z=DB::table('xzm_zones')->insertGetId(['name'=>'Outside','company_id'=>$this->other]);
        $this->action(['op'=>'hub','zone_id'=>$z,'name'=>'Invalid'])->assertSessionHasErrors('zone_id');
        $this->action(['op'=>'access','role'=>'staff','permissions'=>['employee.export']])->assertForbidden();
        $this->action(['op'=>'access','role'=>'zonal','permissions'=>['employee.export']])->assertRedirect();
        $this->action(['op'=>'switch','to'=>$this->other])->assertRedirect();
        $this->action(['op'=>'zone','name'=>'Wrong company'])->assertStatus(409);
        $this->assertDatabaseCount('xzm_hubs',0);
    }

    public function test_reset_is_one_time_and_revokes_old_sessions(): void
    {
        $this->enter();
        $token=str_repeat('a',64);
        DB::table('xzm_admins')->update(['reset_hash'=>hash('sha256',$token),'reset_until'=>now()->addMinutes(20)]);
        $r=['password'=>'new-login-456','password_confirmation'=>'new-login-456','reset_key'=>$token];
        $this->post('/admin/password',$r)->assertSessionHas('notice','changed')->assertSessionMissing('admin_id');
        $this->withSession(['admin_id'=>DB::table('xzm_admins')->value('id'),'revision'=>1])->get('/admin')->assertDontSee('Pilot');
        $this->post('/admin/password',$r)->assertSessionHas('notice','expired');
    }
}
