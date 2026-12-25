<?php

declare(strict_types=1);

namespace App\Auth;

/** The signed-in employee (src/server/access.ts Actor). */
final class Actor
{
    public const ROLE_CODES = ['SYSTEM_ADMIN', 'MANAGER', 'EMPLOYEE'];

    /** @param list<string> $roles */
    public function __construct(
        public readonly string $id,
        public readonly string $fullName,
        public readonly ?string $firstName,
        public readonly ?string $lastName,
        public readonly array $roles,
        public readonly ?string $departmentId,
        public readonly bool $mustChangePassword = false,
    ) {
    }

    public function isAdmin(): bool
    {
        return in_array('SYSTEM_ADMIN', $this->roles, true);
    }

    public function isManager(): bool
    {
        return in_array('MANAGER', $this->roles, true);
    }

    /** @return array<string,mixed> */
    public function toArray(): array
    {
        return [
            'id' => $this->id,
            'fullName' => $this->fullName,
            'firstName' => $this->firstName,
            'lastName' => $this->lastName,
            'roles' => $this->roles,
            'departmentId' => $this->departmentId,
            'mustChangePassword' => $this->mustChangePassword,
            'isAdmin' => $this->isAdmin(),
            'isManager' => $this->isManager(),
        ];
    }
}
