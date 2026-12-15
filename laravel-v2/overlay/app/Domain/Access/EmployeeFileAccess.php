<?php

namespace App\Domain\Access;

/**
 * Pure policy prototype. The future authenticated adapter must supply grants
 * from trusted server-side storage, never from the request body.
 * Not wired to any production endpoint.
 */
final class EmployeeFileAccess
{
    public static function allows(
        string $action,
        string $targetZone,
        string $targetHub,
        array $grants,
    ): bool {
        if ($targetZone === '' || $targetHub === '') {
            return false;
        }

        if (!in_array($action, ['employee.id.submit', 'employee.format.download'], true)) {
            return false;
        }

        foreach ($grants as $grant) {
            if (($grant['permission'] ?? null) !== $action
                || ($grant['active'] ?? false) !== true) {
                continue;
            }

            // Company-format export is reserved for the zonal manager.
            if ($action === 'employee.format.download'
                && ($grant['role'] ?? null) !== 'zonal_manager') {
                continue;
            }

            if (($grant['zone_id'] ?? null) !== $targetZone) {
                continue;
            }

            $scope = $grant['scope'] ?? null;
            if ($scope === 'zone' && ($grant['role'] ?? null) === 'zonal_manager') {
                return true;
            }
            if ($scope === 'hub' && ($grant['hub_id'] ?? null) === $targetHub) {
                return true;
            }
        }
        return false;
    }
}
