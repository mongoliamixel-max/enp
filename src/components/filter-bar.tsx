import { Sheet } from "@/components/ui/sheet";
import { Button, LinkButton } from "@/components/ui/button";
import { Icon } from "@/components/icons";

export type FilterField =
  | { type: "search"; name: string; label: string; value: string; placeholder?: string }
  | { type: "select"; name: string; label: string; value: string; options: { value: string; label: string }[] }
  | { type: "date"; name: string; label: string; value: string };

const control = "min-h-11 md:min-h-9 min-w-0 w-full rounded-[var(--radius-md)] border border-input bg-white px-2 text-base md:text-[13px] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

function Fields({ fields, idPrefix }: { fields: FilterField[]; idPrefix: string }) {
  return (
    <>
      {fields.map((f) => (
        <label key={f.name} className="block min-w-0" htmlFor={`${idPrefix}-${f.name}`}>
          <span className="mb-1 block text-xs font-semibold text-muted-foreground">{f.label}</span>
          {f.type === "select" ? (
            <select id={`${idPrefix}-${f.name}`} name={f.name} defaultValue={f.value} className={control}>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : (
            <input id={`${idPrefix}-${f.name}`} name={f.name} type={f.type} defaultValue={f.value} placeholder={f.type === "search" ? f.placeholder : undefined} className={control} />
          )}
        </label>
      ))}
    </>
  );
}

function Hidden({ values }: { values?: Record<string, string> }) {
  return (
    <>
      {Object.entries(values ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
    </>
  );
}

/**
 * GET filter form (works without JavaScript, results are bookmarkable).
 * Desktop: one inline row (`advanced` fields fold into "Нэмэлт шүүлтүүр").
 * Phone: a "Шүүлтүүр" button opening a bottom sheet. `hidden` keeps extra
 * query parameters (e.g. the active tab); `clearHref` is the reset link.
 */
export function FilterBar({
  action,
  fields,
  active,
  hidden,
  advanced,
  clearHref,
}: {
  action: string;
  fields: FilterField[];
  active: number;
  hidden?: Record<string, string>;
  advanced?: FilterField[];
  clearHref?: string;
}) {
  const clear = clearHref ?? action;
  const advActive = (advanced ?? []).filter((f) => f.value).length;
  return (
    <>
      <form action={action} method="get" className="mb-2.5 hidden rounded-[var(--radius-lg)] border border-border bg-white p-2.5 md:block" role="search">
        <Hidden values={hidden} />
        <div className="flex items-end gap-2">
        <div className="grid min-w-0 flex-1 gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(fields.length, 5)}, minmax(0, 1fr))` }}>
          <Fields fields={fields} idPrefix="d" />
        </div>
        <Button type="submit" variant="default" size="sm">
          Шүүх
        </Button>
        {active > 0 && (
          <LinkButton href={clear} variant="ghost" size="sm">
            Цэвэрлэх
          </LinkButton>
        )}
        </div>
        {advanced && advanced.length > 0 && (
          <details className="mt-1.5" open={advActive > 0}>
            <summary className="inline-flex min-h-7 cursor-pointer items-center text-[13px] font-semibold text-primary">Нэмэлт шүүлтүүр{advActive ? ` (${advActive})` : ""}</summary>
            <div className="mt-2 grid gap-2" style={{ gridTemplateColumns: "repeat(5, minmax(0, 1fr))" }}>
              <Fields fields={advanced} idPrefix="da" />
            </div>
          </details>
        )}
      </form>
      <div className="mb-2 flex gap-2 md:hidden">
        <Sheet
          trigger={
            <>
              <Icon name="search" size={18} /> Хайх, шүүх{active > 0 ? ` (${active})` : ""}
            </>
          }
          triggerClassName="flex-1"
          title="Хайх, шүүх"
        >
          <form action={action} method="get" className="space-y-3" role="search">
            <Hidden values={hidden} />
            <Fields fields={fields} idPrefix="m" />
            {advanced && <Fields fields={advanced} idPrefix="ma" />}
            <Button type="submit" className="w-full">
              Харуулах
            </Button>
          </form>
        </Sheet>
        {active > 0 && (
          <LinkButton href={clear} variant="outline">
            Цэвэрлэх
          </LinkButton>
        )}
      </div>
    </>
  );
}
