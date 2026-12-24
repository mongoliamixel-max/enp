<?php

declare(strict_types=1);

use App\Controllers\AuthController;
use App\Http\Router;

/*
 * API route table. Options:
 *   auth: public | user (default) | manager | admin
 *   csrf: false = Origin check only
 *   allowForcedChange: usable while mustChangePassword is pending
 * Inventory and migration status: docs/php-migration-inventory.md
 */
return static function (Router $r): void {
    // ---- authentication (src/app/actions/auth.ts)
    $r->get('/api/auth/me', [AuthController::class, 'me'], ['auth' => 'public']);
    $r->post('/api/auth/login', [AuthController::class, 'login'], ['auth' => 'public']);
    $r->post('/api/auth/logout', [AuthController::class, 'logout'], ['allowForcedChange' => true]);
    $r->post('/api/account/password', [AuthController::class, 'changePassword'], ['allowForcedChange' => true]);
};
