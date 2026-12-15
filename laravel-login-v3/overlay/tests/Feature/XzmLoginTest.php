<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class XzmLoginTest extends TestCase
{
    use RefreshDatabase;

    public function test_page_and_both_identifiers(): void
    {
        $this->get('/login')->assertOk()->assertSee('XZM');
        $user = User::factory()->create(['company_id'=>'00123', 'mobile'=>'01700000000',
            'role'=>'super_admin', 'is_active'=>true]);
        foreach (['০০১২৩', '+880 1700-000000', '01700000000'] as $login) {
            $this->post('/login', ['login'=>$login,'password'=>'password'])->assertRedirect('/dashboard');
            $this->assertAuthenticatedAs($user);
            $this->post('/logout');
        }
    }

    public function test_ambiguous_login_and_wrong_password_fail(): void
    {
        User::factory()->create(['company_id'=>'01700000000','is_active'=>true]);
        User::factory()->create(['mobile'=>'01700000000','company_id'=>'ABC','is_active'=>true]);
        foreach ([['01700000000','password'], ['ABC','wrong']] as [$login,$password]) {
            $this->post('/login', compact('login','password'))->assertSessionHasErrors('login');
            $this->assertGuest();
        }
    }
}
