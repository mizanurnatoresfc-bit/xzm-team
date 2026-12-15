<?php

namespace Tests\Feature;

use Tests\TestCase;

class FoundationTest extends TestCase
{
    public function test_demo_home_is_explicitly_not_live(): void
    {
        $this->get('/')->assertOk()
            ->assertSee('XZM TEAM 2.0')
            ->assertSee('শুধু ফাউন্ডেশন ডেমো')
            ->assertSee('হাবের খাতা')
            ->assertSee('হিসাব ও খরচ');
    }

    public function test_health_does_not_claim_production_readiness(): void
    {
        $this->getJson('/api/v1/health')->assertOk()
            ->assertExactJson([
                'service' => 'xzm-team-laravel',
                'mode' => 'foundation-demo',
                'production_ready' => false,
                'database_connected' => false,
            ]);
    }

    public function test_unimplemented_write_routes_are_not_exposed(): void
    {
        $this->postJson('/api/v1/employees', [])->assertNotFound();
        $this->postJson('/api/v1/accounts', [])->assertNotFound();
    }
}
