// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../../", import.meta.url));

it("documents staying in sync and fine-grained token scopes in FORK.md", () => {
	const forkDoc = readFileSync(resolve(root, "FORK.md"), "utf8");
	expect(forkDoc).toContain("## Staying in sync");
	expect(forkDoc).toContain("FORK_SYNC_TOKEN");
	expect(forkDoc).toContain("**Contents**: Read and write");
	expect(forkDoc).toContain("**Workflows**: Read and write");
	expect(forkDoc).toContain("**Pull requests**: Read and write");
	expect(forkDoc).toContain("**Issues**: Read and write");
});

it("names Builder HQ and credits upstream Agent Orchestrator under Apache-2.0 at the top of README.md and FORK.md", () => {
	for (const file of ["README.md", "FORK.md"]) {
		const top = readFileSync(resolve(root, file), "utf8").split(/\r?\n/).slice(0, 10).join("\n");
		expect(top, file).toContain("Builder HQ");
		expect(top, file).toContain("OrchestratorInc/agent-orchestrator");
		expect(top, file).toMatch(/Apache/i);
	}
});

it("points fork screens to DESIGN-BUILDER-HQ.md from AGENTS.md and CLAUDE.md", () => {
	for (const file of ["AGENTS.md", "CLAUDE.md"]) {
		const content = readFileSync(resolve(root, file), "utf8");
		expect(content, file).toContain("DESIGN-BUILDER-HQ.md");
	}
});
