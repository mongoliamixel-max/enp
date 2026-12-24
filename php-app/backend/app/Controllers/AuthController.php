<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Auth\Activation;
use App\Auth\Actor;
use App\Auth\Passwords;
use App\Security\RateLimiter;
use App\Auth\AuthService;
use App\Auth\Sessions;
use App\Http\HttpError;
use App\Http\Request;
use App\Http\Response;
use App\Security\Csrf;
use App\Support\Env;
use App\Support\Links;

/** /api/auth/* and /api/account/password (src/app/actions/auth.ts). */
final class AuthController
{
    /** Current user (or null) and a CSRF cookie for the SPA. Public. */
    public static function me(Request $req): Response
    {
        /** @var Actor|null $actor */
        $actor = $req->attrs['actor'] ?? null;
        $res = Response::json(['user' => $actor?->toArray()]);
        return self::withCsrf($req, $res);
    }

    public static function login(Request $req): Response
    {
        $login = Passwords::normalizeLogin($req->str('login', 200));
        $password = $req->str('password', 200);
        // A Timely employee may type their phone number + the admin-issued code
        // straight into the login form: continue with activation step 2.
        if (preg_match('/^\d{8}$/', $login) && preg_match('/^[a-z2-9]{4}-?[a-z2-9]{4}$/i', $password) && RateLimiter::hit("activate:{$req->ip}", 10, 15 * 60 * 1000)) {
            $c = Activation::check($password);
            if ($c['ok'] && $c['phoneLogin'] && $c['suggestedLogin'] === $login) {
                return Response::json(['step' => 2, 'code' => $password, 'firstName' => $c['firstName'], 'suggestedLogin' => $login, 'phoneLogin' => true, 'reset' => $c['purpose'] === 'RESET']);
            }
        }
        $r = AuthService::verifyLogin($login, $password, $req->ip);
        if (!$r['ok']) {
            throw new HttpError($r['message'], 400, 'LOGIN_FAILED');
        }
        return self::startSession($req, $r['employeeId'], Links::safeNext($req->str('next', 300)));
    }

    /** Two-step activation / password recovery with an admin-issued code. Public. */
    public static function activate(Request $req): Response
    {
        if (!RateLimiter::hit("activate:{$req->ip}", 10, 15 * 60 * 1000)) {
            throw new HttpError('Хэт олон оролдлого хийлээ. 15 минутын дараа дахин оролдоно уу.', 429, 'RATE_LIMITED', ['step' => 1]);
        }
        $code = $req->str('code', 40);
        if ($req->str('step', 2) !== '2') {
            $c = Activation::check($code);
            if (!$c['ok']) {
                throw new HttpError($c['message'], 400, 'INVALID_CODE', ['step' => 1]);
            }
            return Response::json(['step' => 2, 'code' => $code, 'firstName' => $c['firstName'], 'suggestedLogin' => $c['suggestedLogin'], 'phoneLogin' => $c['phoneLogin'], 'reset' => $c['purpose'] === 'RESET']);
        }
        $r = Activation::complete($code, $req->str('loginName', 200), $req->str('password', 200), $req->str('confirm', 200));
        if (!$r['ok']) {
            throw new HttpError($r['message'], 400, 'ACTIVATION_FAILED', ['step' => 2]);
        }
        return self::startSession($req, $r['employeeId'], '/?ok=activated');
    }

    private static function startSession(Request $req, string $employeeId, string $next): Response
    {
        $s = Sessions::create($employeeId, $req->header('user-agent'));
        $res = Response::json(['next' => $next]);
        $res->cookie(Sessions::COOKIE, $s['token'], [
            'httpOnly' => true,
            'secure' => self::secure($req),
            'sameSite' => 'Lax',
            'expires' => $s['expiresAt']->getTimestamp(),
        ]);
        // Fresh CSRF token after login (session fixation hygiene).
        $res->cookie(Csrf::COOKIE, Csrf::newToken(), ['httpOnly' => false, 'secure' => self::secure($req), 'sameSite' => 'Lax']);
        return $res;
    }

    public static function logout(Request $req): Response
    {
        $token = $req->cookie(Sessions::COOKIE);
        if ($token) {
            Sessions::destroy($token);
        }
        $res = Response::json(['next' => '/login?bye=1']);
        $res->forgetCookie(Sessions::COOKIE, self::secure($req));
        return $res;
    }

    public static function changePassword(Request $req): Response
    {
        /** @var Actor $actor */
        $actor = $req->attrs['actor'];
        $msg = AuthService::changePassword($actor, (string) $req->attrs['sessionId'], $req->str('current', 200), $req->str('password', 200), $req->str('confirm', 200));
        return Response::ok($msg);
    }

    public static function withCsrf(Request $req, Response $res): Response
    {
        if (!$req->cookie(Csrf::COOKIE)) {
            $res->cookie(Csrf::COOKIE, Csrf::newToken(), ['httpOnly' => false, 'secure' => self::secure($req), 'sameSite' => 'Lax']);
        }
        return $res;
    }

    private static function secure(Request $req): bool
    {
        return Env::isProduction() || $req->isSecure();
    }
}
