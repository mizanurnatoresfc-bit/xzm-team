<?php

namespace Tests\Unit;

use App\Domain\Access\EmployeeFileAccess;
use PHPUnit\Framework\TestCase;

final class EmployeeFileAccessTest extends TestCase
{
    public function test_staff_submission_does_not_grant_export_or_cross_hub_access(): void
    {
        $grants = [[
            'permission' => 'employee.id.submit', 'active' => true,
            'role' => 'staff', 'scope' => 'hub', 'zone_id' => 'z1', 'hub_id' => 'h1',
        ]];
        self::assertTrue(EmployeeFileAccess::allows('employee.id.submit', 'z1', 'h1', $grants));
        self::assertFalse(EmployeeFileAccess::allows('employee.id.submit', 'z1', 'h2', $grants));
        self::assertFalse(EmployeeFileAccess::allows('employee.format.download', 'z1', 'h1', $grants));
    }

    public function test_export_requires_explicit_zonal_grant_and_matching_zone(): void
    {
        $grant = [
            'permission' => 'employee.format.download', 'active' => true,
            'role' => 'zonal_manager', 'scope' => 'zone', 'zone_id' => 'z1',
        ];
        self::assertTrue(EmployeeFileAccess::allows('employee.format.download', 'z1', 'h1', [$grant]));
        self::assertFalse(EmployeeFileAccess::allows('employee.format.download', 'z2', 'h1', [$grant]));
        self::assertFalse(EmployeeFileAccess::allows('employee.format.download', 'z1', 'h1', [array_replace($grant, ['active' => false])]));
        self::assertFalse(EmployeeFileAccess::allows('employee.format.download', 'z1', 'h1', [array_replace($grant, ['role' => 'staff'])]));
        self::assertFalse(EmployeeFileAccess::allows('employee.format.download', 'z1', 'h1', []));
    }
}
