/** The machines linked to this one in T3 Code: which there are, how loaded each is, and what repos it has. */
import { type CallTool, callTool } from "./mcp";

export type Machine = { id: string; label: string };

type Links = { links: { environmentId: string; label: string; status: string; access: string; expiresAt: string }[] };
type Pressure = "none" | "elevated" | "severe" | "unknown";
type Environment = { machine?: { pressure: Record<"memory" | "cpu" | "io" | "disk", Pressure> } };
type Projects = {
  projects: { id: string; repositoryIdentity?: { canonicalKey: string } | null }[];
  nextCursor: number | null;
};

export type LinkedMachine = Machine & { access: string; reachable: boolean; expiresAt: number };

export async function linkedMachines(call: CallTool = callTool): Promise<LinkedMachine[]> {
  const { links } = (await call("t3_environment_links", {})) as Links;
  return links.map((l) => ({
    id: l.environmentId,
    label: l.label,
    access: l.access,
    reachable: l.status === "reachable",
    expiresAt: Date.parse(l.expiresAt),
  }));
}

/** The machine the config calls `name`: its name in T3, or its environment id. */
export const machineNamed = <M extends Machine>(machines: M[], name: string) =>
  machines.find((m) => m.id === name || m.label.toLowerCase() === name.toLowerCase());

/**
 * What a machine is short of, by its own account. T3 reports `elevated` once work there slows down and `severe` once it
 * stalls; high use alone is neither, so there is no threshold of Remy's here. One that doesn't say counts as free.
 */
export async function shortOf(id: string, call: CallTool = callTool): Promise<string[]> {
  const { machine } = (await call("t3_environment_read", { environmentId: id })) as Environment;
  return Object.entries(machine?.pressure ?? {})
    .filter(([, level]) => level === "elevated" || level === "severe")
    .map(([what]) => what);
}

/** The T3 project on the machine `id` for the GitHub repo `repo` (owner/name). */
export async function projectFor(id: string, repo: string, call: CallTool = callTool): Promise<string | undefined> {
  const key = `github.com/${repo}`.toLowerCase();
  for (let cursor: number | null = 0; cursor !== null; ) {
    const page = (await call("t3_project_list", { environmentId: id, cursor, limit: 100 })) as Projects;
    const hit = page.projects.find((p) => p.repositoryIdentity?.canonicalKey.toLowerCase() === key);
    if (hit) return hit.id;
    cursor = page.nextCursor;
  }
  return undefined;
}
