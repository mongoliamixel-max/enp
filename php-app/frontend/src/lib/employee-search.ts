export type SearchPerson = {
  id: string;
  name: string;
  department: string | null;
  departmentId: string | null;
  position: string | null;
  phone?: string | null;
};

const norm = (s: string) => s.toLocaleLowerCase("mn").normalize("NFC");

export function searchPeople(people: SearchPerson[], query: string, departmentId = "") {
  const text = norm(query.trim());
  const digits = /^\+?[\d\s()-]+$/.test(text) ? text.replace(/\D/g, "") : "";
  const phone = digits.startsWith("976") && digits.length > 8 ? digits.slice(3) : digits;
  return people.filter(p => {
    if (departmentId && p.departmentId !== departmentId) return false;
    if (!text) return true;
    if (digits && p.phone) {
      const number = p.phone.replace(/\D/g, "").slice(-8);
      if (phone.length >= 8 || text.startsWith("+")) return number === phone;
      if (number.includes(phone)) return true;
    }
    return norm([p.name, p.department, p.position].join(" ")).includes(text);
  });
}
