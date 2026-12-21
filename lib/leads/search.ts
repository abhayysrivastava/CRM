import type { Prisma } from "@prisma/client";

export type Facet = {
  field: "institution" | "contact" | "phone" | "city" | "name" | "email";
  value: string;
};

export type FilterKey =
  | "my"
  | "unassigned"
  | "overdue"
  | "meetingThisWeek"
  | "notCalled7"
  | "won"
  | "lost"
  | "archived";

export type GroupByKey = "stage" | "salesperson" | "institutionType" | "city" | "tag" | "createdMonth";

export type ChecklistFilter = "complete" | "incomplete" | "none";

export type SearchState = {
  facets: Facet[];
  filters: FilterKey[];
  salespersonId?: string;
  checklist?: ChecklistFilter;
  groupBy?: GroupByKey;
  sort?: { field: string; dir: "asc" | "desc" };
};

const FACET_FIELD_MAP: Record<Facet["field"], string> = {
  institution: "institutionName",
  contact: "contactName",
  phone: "phone",
  city: "city",
  name: "name",
  email: "email",
};

export function parseSearchParams(sp: Record<string, string | string[] | undefined>): SearchState {
  const get = (k: string) => {
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v;
  };
  let facets: Facet[] = [];
  try {
    const raw = get("facets");
    if (raw) facets = JSON.parse(raw);
  } catch {
    facets = [];
  }
  const filters = (get("filters") || "")
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean) as FilterKey[];
  const groupBy = (get("groupBy") || undefined) as GroupByKey | undefined;
  const salespersonId = get("salespersonId") || undefined;
  const rawChecklist = get("checklist");
  const checklist: ChecklistFilter | undefined =
    rawChecklist === "complete" || rawChecklist === "incomplete" || rawChecklist === "none"
      ? rawChecklist
      : undefined;
  const sortField = get("sort");
  const sortDir = (get("dir") || "desc") as "asc" | "desc";
  return {
    facets,
    filters,
    salespersonId,
    checklist,
    groupBy,
    sort: sortField ? { field: sortField, dir: sortDir } : undefined,
  };
}

export function buildWhere(
  state: SearchState,
  currentUserId: string,
  scopeWhere?: Prisma.LeadWhereInput
): Prisma.LeadWhereInput {
  const and: Prisma.LeadWhereInput[] = [];

  // Role-based visibility scope (team / own). Undefined = sees everything.
  if (scopeWhere) and.push(scopeWhere);

  // facets (AND across different fields, contains match)
  for (const f of state.facets) {
    const field = FACET_FIELD_MAP[f.field];
    and.push({ [field]: { contains: f.value, mode: "insensitive" } } as Prisma.LeadWhereInput);
  }

  const filters = new Set(state.filters);

  // active/archived handling
  if (filters.has("archived")) {
    and.push({ active: false });
  } else if (filters.has("lost")) {
    and.push({ lostAt: { not: null } });
  } else {
    and.push({ active: true });
  }

  if (filters.has("my")) and.push({ salespersonId: currentUserId });
  if (filters.has("unassigned")) and.push({ salespersonId: null });
  if (filters.has("won")) and.push({ wonAt: { not: null } });

  if (filters.has("overdue")) {
    and.push({
      activities: { some: { doneAt: null, dueDate: { lt: startOfTodayUtc() } } },
    });
  }
  if (filters.has("meetingThisWeek")) {
    const now = new Date();
    const in7 = new Date(now.getTime() + 7 * 86400000);
    and.push({ meetingOn: { gte: now, lte: in7 } });
  }
  if (filters.has("notCalled7")) {
    const d = new Date(Date.now() - 7 * 86400000);
    and.push({ OR: [{ calledOn: null }, { calledOn: { lt: d } }] });
  }

  if (state.salespersonId) {
    and.push(
      state.salespersonId === "__unassigned__"
        ? { salespersonId: null }
        : { salespersonId: state.salespersonId }
    );
  }

  if (state.checklist === "complete") {
    and.push({
      checklistItems: { some: {} },
      NOT: { checklistItems: { some: { completed: false } } },
    });
  } else if (state.checklist === "incomplete") {
    and.push({ checklistItems: { some: { completed: false } } });
  } else if (state.checklist === "none") {
    and.push({ checklistItems: { none: {} } });
  }

  return and.length ? { AND: and } : {};
}

function startOfTodayUtc() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

export function serialize(state: SearchState): string {
  const params = new URLSearchParams();
  if (state.facets.length) params.set("facets", JSON.stringify(state.facets));
  if (state.filters.length) params.set("filters", state.filters.join(","));
  if (state.salespersonId) params.set("salespersonId", state.salespersonId);
  if (state.checklist) params.set("checklist", state.checklist);
  if (state.groupBy) params.set("groupBy", state.groupBy);
  if (state.sort) {
    params.set("sort", state.sort.field);
    params.set("dir", state.sort.dir);
  }
  return params.toString();
}

export const FILTER_LABELS: Record<FilterKey, string> = {
  my: "My Pipeline",
  unassigned: "Unassigned",
  overdue: "Overdue Activities",
  meetingThisWeek: "Meeting This Week",
  notCalled7: "Not Called in 7 Days",
  won: "Won",
  lost: "Lost",
  archived: "Archived",
};

export const GROUPBY_LABELS: Record<GroupByKey, string> = {
  stage: "Stage",
  salesperson: "Salesperson",
  institutionType: "Institution Type",
  city: "City",
  tag: "Tag",
  createdMonth: "Created Month",
};
