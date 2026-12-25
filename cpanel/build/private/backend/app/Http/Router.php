<?php

declare(strict_types=1);

namespace App\Http;

/**
 * Tiny router: method + path pattern ("/api/tasks/{id}") → handler.
 * Route flags:
 *   auth  'public' | 'user' (default) | 'manager' | 'admin'
 *   csrf  true for state-changing methods (default), false to skip (login keeps
 *         an Origin check)
 *   allowForcedChange  reachable while mustChangePassword is set
 */
final class Router
{
    /** @var list<array{method:string,regex:string,names:list<string>,handler:callable,opts:array<string,mixed>}> */
    private array $routes = [];

    /** @param callable(Request):Response $handler */
    public function add(string $method, string $pattern, callable $handler, array $opts = []): void
    {
        $names = [];
        $regex = preg_replace_callback('/\{(\w+)\}/', function ($m) use (&$names) {
            $names[] = $m[1];
            return '([^/]+)';
        }, $pattern);
        $this->routes[] = ['method' => strtoupper($method), 'regex' => '#^' . $regex . '$#', 'names' => $names, 'handler' => $handler, 'opts' => $opts];
    }

    public function get(string $p, callable $h, array $o = []): void { $this->add('GET', $p, $h, $o); }
    public function post(string $p, callable $h, array $o = []): void { $this->add('POST', $p, $h, $o); }
    public function put(string $p, callable $h, array $o = []): void { $this->add('PUT', $p, $h, $o); }
    public function patch(string $p, callable $h, array $o = []): void { $this->add('PATCH', $p, $h, $o); }
    public function delete(string $p, callable $h, array $o = []): void { $this->add('DELETE', $p, $h, $o); }

    /** @return array{0:callable,1:array<string,mixed>,2:array<string,string>}|null; throws 405 when only the method differs */
    public function match(string $method, string $path): ?array
    {
        $allowed = [];
        foreach ($this->routes as $r) {
            if (!preg_match($r['regex'], $path, $m)) {
                continue;
            }
            if ($r['method'] !== $method && !($method === 'HEAD' && $r['method'] === 'GET')) {
                $allowed[] = $r['method'];
                continue;
            }
            $params = [];
            foreach ($r['names'] as $i => $n) {
                $params[$n] = rawurldecode($m[$i + 1]);
            }
            return [$r['handler'], $r['opts'], $params];
        }
        if ($allowed) {
            throw new HttpError('Энэ хаягт ийм хүсэлт хийх боломжгүй.', 405, 'METHOD_NOT_ALLOWED', ['allow' => array_values(array_unique($allowed))]);
        }
        return null;
    }
}
