<?php

declare(strict_types=1);

use App\Controllers\AccountController;
use App\Controllers\AuthController;
use App\Controllers\WorkController;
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
    $r->post('/api/auth/activate', [AuthController::class, 'activate'], ['auth' => 'public']);
    $r->post('/api/account/password', [AuthController::class, 'changePassword'], ['allowForcedChange' => true]);

    // ---- shell / account
    $r->get('/api/shell', [AccountController::class, 'shell']);
    $r->get('/api/account', [AccountController::class, 'account']);
    $r->get('/api/management/me', [AccountController::class, 'managementMe'], ['auth' => 'admin']);

    // ---- work: tasks, requests, inbox (src/app/(app)/*, actions/work.ts)
    $r->get('/api/home', [WorkController::class, 'home']);
    $r->get('/api/tasks', [WorkController::class, 'tasks']);
    $r->post('/api/tasks', [WorkController::class, 'createTask']);
    $r->get('/api/tasks/new-form', [WorkController::class, 'taskNewForm']);
    $r->get('/api/tasks/{id}', [WorkController::class, 'task']);
    $r->post('/api/tasks/{id}', [WorkController::class, 'updateTask']);
    $r->get('/api/tasks/{id}/edit-form', [WorkController::class, 'taskEditForm']);
    $r->post('/api/tasks/{id}/cancel', [WorkController::class, 'cancelTask']);
    $r->post('/api/assignments/{id}/status', [WorkController::class, 'changeStatus']);
    $r->post('/api/assignments/{id}/review', [WorkController::class, 'review']);
    $r->get('/api/requests', [WorkController::class, 'requests']);
    $r->post('/api/requests', [WorkController::class, 'createRequest']);
    $r->get('/api/requests/form', [WorkController::class, 'requestForm']);
    $r->post('/api/requests/{id}/decide', [WorkController::class, 'decideRequest']);
    $r->post('/api/requests/{id}/cancel', [WorkController::class, 'cancelRequest']);
    $r->get('/api/notifications', [WorkController::class, 'inbox']);
    $r->post('/api/notifications/read-all', [WorkController::class, 'markAllRead']);
    $r->post('/api/notifications/{id}/read', [WorkController::class, 'markRead']);
    // Notification deep link (not under /api; handles its own session redirect)
    $r->get('/n/{id}', [WorkController::class, 'openNotification'], ['auth' => 'public']);
};
