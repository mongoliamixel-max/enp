"use client";
// Reusable employee selector (task assignment, notification recipients,
// manager assignment, automation recipients).
//   * desktop (≥768px): popover under the field — search, department filter,
//     scrollable list, "Сонгох (N)" confirmation;
//   * phone: full-height drawer with a large search box, comfortable rows and
//     a fixed confirmation button; it stays open while selecting.
// The list itself is built and filtered on the SERVER (src/server/directory.ts)
// and every submitted id is re-checked there. This component only presents it.
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { searchPeople, type SearchPerson } from "@/lib/employee-search";

export type PickPerson = SearchPerson;

const RENDER_LIMIT = 300;

function useIsDesktop() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia("(min-width: 768px)");
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia("(min-width: 768px)").matches,
    () => true,
  );
}

export function EmployeePicker({
  name,
  people,
  defaultSelected = [],
  multiple = true,
  label,
  hint,
  placeholder = "Ажилтан сонгох",
  emptyText = "Сонгох боломжтой ажилтан алга.",
  onChange,
  required,
}: {
  name: string;
  people: PickPerson[];
  defaultSelected?: string[];
  multiple?: boolean;
  label: string;
  hint?: string;
  placeholder?: string;
  emptyText?: string;
  onChange?: (ids: string[]) => void;
  required?: boolean;
}) {
  const id = useId();
  const desktop = useIsDesktop();
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const [selected, setSelected] = useState<string[]>(() => defaultSelected.filter((x) => byId.has(x)));
  const [draft, setDraft] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("");
  const [active, setActive] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const departments = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of people) if (p.departmentId && p.department) m.set(p.departmentId, p.department);
    return [...m].map(([value, text]) => ({ value, text })).sort((a, b) => a.text.localeCompare(b.text, "mn"));
  }, [people]);

  const phoneSearch = people.some(p => Boolean(p.phone));
  const filtered = useMemo(() => searchPeople(people, q, dept), [people, q, dept]);
  const shown = filtered.slice(0, RENDER_LIMIT);

  const commit = useCallback(
    (ids: string[]) => {
      setSelected(ids);
      onChange?.(ids);
    },
    [onChange],
  );

  const openPicker = () => {
    setDraft(new Set(selected));
    setQ("");
    setActive(0);
    setOpen(true);
  };
  const close = useCallback(() => setOpen(false), []);
  const confirm = () => {
    commit(people.filter((p) => draft.has(p.id)).map((p) => p.id));
    setOpen(false);
  };

  const toggle = (pid: string) => {
    if (!multiple) {
      commit(selected[0] === pid ? [] : [pid]);
      setOpen(false);
      return;
    }
    setDraft((prev) => {
      const next = new Set(prev);
      if (next.has(pid)) next.delete(pid);
      else next.add(pid);
      return next;
    });
  };

  // Mobile drawer uses a native modal <dialog> (focus trap, Esc, backdrop).
  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !desktop && !d.open) d.showModal();
    if ((!open || desktop) && d.open) d.close();
  }, [open, desktop]);

  // Desktop popover: close on outside click / Escape.
  useEffect(() => {
    if (!open || !desktop) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, desktop, close]);

  useEffect(() => {
    if (open) setTimeout(() => searchRef.current?.focus(), 30);
  }, [open, desktop]);

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, shown.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (shown[active]) toggle(shown[active].id);
    }
  };

  const isOn = (pid: string) => (multiple ? draft.has(pid) : selected[0] === pid);
  const listId = `${id}-list`;

  const panel = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 border-b border-border p-3">
        <div className="relative">
          <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={searchRef}
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={shown[active] ? `${id}-opt-${shown[active].id}` : undefined}
            aria-label={phoneSearch ? "Утасны дугаар эсвэл нэрээр хайх" : "Нэрээр хайх"}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={onSearchKey}
            placeholder={phoneSearch ? "Утасны дугаар, нэр, хэлтэс, албан тушаал" : "Нэр, хэлтэс, албан тушаалаар хайх"}
            className="min-h-11 md:min-h-9 w-full rounded-[var(--radius-md)] border border-input bg-white pl-10 pr-3 text-base focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
        </div>
        {departments.length > 1 && (
          <select
            value={dept}
            onChange={(e) => {
              setDept(e.target.value);
              setActive(0);
            }}
            aria-label="Хэлтсээр шүүх"
            className="min-h-11 w-full rounded-[var(--radius-md)] border border-input bg-white px-3 text-sm"
          >
            <option value="">Бүх хэлтэс</option>
            {departments.map((d) => (
              <option key={d.value} value={d.value}>
                {d.text}
              </option>
            ))}
          </select>
        )}
        {multiple && filtered.length > 1 && (
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>{filtered.length} ажилтан</span>
            <button
              type="button"
              className="min-h-9 rounded-md px-2 font-semibold text-primary hover:bg-primary-soft"
              onClick={() =>
                setDraft((prev) => {
                  const next = new Set(prev);
                  const allOn = filtered.every((p) => next.has(p.id));
                  for (const p of filtered) {
                    if (allOn) next.delete(p.id);
                    else next.add(p.id);
                  }
                  return next;
                })
              }
            >
              {filtered.every((p) => draft.has(p.id)) ? "Харагдаж буйг болиулах" : "Харагдаж буйг сонгох"}
            </button>
          </div>
        )}
      </div>
      <ul id={listId} role="listbox" aria-multiselectable={multiple} aria-label={label} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {shown.map((p, i) => {
          const on = isOn(p.id);
          return (
            <li
              key={p.id}
              id={`${id}-opt-${p.id}`}
              role="option"
              aria-selected={on}
              onClick={() => toggle(p.id)}
              onMouseEnter={() => setActive(i)}
              className={cn("flex min-h-11 cursor-pointer items-center gap-2 px-3 py-1 text-[13px]", i === active && "bg-muted", on && "bg-primary-soft")}
            >
              <span className={cn("flex h-5 w-5 shrink-0 items-center justify-center border-2", multiple ? "rounded-[6px]" : "rounded-full", on ? "border-primary bg-primary text-white" : "border-[#bdbdbd] bg-white")} aria-hidden>
                {on && <Icon name="check" size={14} strokeWidth={3.5} />}
              </span>
              <span className="min-w-0">
                <span className="block font-semibold">{p.name}{p.phone && <span className="ml-2 text-sm font-normal tabular-nums">{p.phone}</span>}</span>
                {(p.department || p.position) && <span className="block truncate text-xs text-muted-foreground">{[p.department, p.position].filter(Boolean).join(" · ")}</span>}
              </span>
            </li>
          );
        })}
        {!shown.length && <li className="px-4 py-6 text-center text-sm text-muted-foreground">{people.length ? "Илэрц олдсонгүй." : emptyText}</li>}
        {filtered.length > RENDER_LIMIT && <li className="px-4 py-3 text-center text-sm text-muted-foreground">Эхний {RENDER_LIMIT}-г харуулж байна. Хайлтаа нарийсгана уу.</li>}
      </ul>
      {multiple && (
        <div className="flex gap-2 border-t border-border p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <Button variant="ghost" onClick={() => setDraft(new Set())} disabled={!draft.size}>
            Цэвэрлэх
          </Button>
          <Button className="flex-1" onClick={confirm}>
            Сонгох ({draft.size})
          </Button>
        </div>
      )}
    </div>
  );

  const chips = selected.map((sid) => byId.get(sid)).filter((p): p is PickPerson => Boolean(p));

  return (
    <div ref={wrapRef} className="relative">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span id={`${id}-label`} className="text-sm font-semibold">
          {label}
        </span>
        {multiple && <span className="text-sm text-muted-foreground">{selected.length} сонгосон</span>}
      </div>
      {selected.map((sid) => (
        <input key={sid} type="hidden" name={name} value={sid} />
      ))}
      <button
        type="button"
        onClick={() => (open ? close() : openPicker())}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${id}-label`}
        className="flex min-h-12 w-full items-center justify-between gap-2 rounded-[var(--radius-md)] border border-input bg-white px-4 text-left text-base hover:border-[#cfcfcf] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
      >
        <span className={cn("truncate", !chips.length && "text-[#8a8a8a]")}>
          {chips.length ? (multiple ? `${chips.length} ажилтан сонгосон` : chips[0].name) : placeholder}
        </span>
        <Icon name="chevronDown" className="shrink-0 text-muted-foreground" />
      </button>
      {required && <input tabIndex={-1} aria-hidden className="pointer-events-none absolute h-0 w-0 opacity-0" required value={selected.length ? "ok" : ""} onChange={() => {}} />}
      {multiple && chips.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2" aria-label="Сонгосон ажилтнууд">
          {chips.slice(0, 30).map((p) => (
            <li key={p.id} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-primary/30 bg-primary-soft py-1 pl-3 pr-1 text-[14px] font-semibold text-primary">
              {p.name}{p.phone && ` · ${p.phone}`}
              <button type="button" onClick={() => commit(selected.filter((x) => x !== p.id))} className="inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-white" aria-label={`${p.name}-г хасах`}>
                <Icon name="close" size={14} strokeWidth={2.4} />
              </button>
            </li>
          ))}
          {chips.length > 30 && <li className="inline-flex min-h-9 items-center px-2 text-sm text-muted-foreground">+{chips.length - 30}</li>}
        </ul>
      )}
      {hint && <p className="mt-1.5 text-sm text-muted-foreground">{hint}</p>}

      {open && desktop && (
        <div className="absolute left-0 right-0 z-50 mt-2 flex h-[440px] min-w-[340px] flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-white shadow-xl" role="dialog" aria-label={label}>
          {panel}
        </div>
      )}
      <dialog ref={dialogRef} className="drawer" aria-label={label} onClose={close} onCancel={close}>
        {open && !desktop && (
          <div className="flex h-full flex-col pt-safe">
            <div className="flex min-h-14 items-center justify-between border-b border-border px-4">
              <h2 className="text-lg font-bold">{label}</h2>
              <button type="button" onClick={close} className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-muted" aria-label="Хаах">
                <Icon name="close" />
              </button>
            </div>
            {panel}
          </div>
        )}
      </dialog>
    </div>
  );
}
